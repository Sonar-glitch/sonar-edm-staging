import { getServerSession } from 'next-auth/next';
import { authOptions } from '../auth/[...nextauth]';
import { isAdmin } from '../../../lib/admin';
import { connectToDatabase as sharedConnect } from '../../../lib/mongodb';
import { ObjectId } from 'mongodb';

const DB_NAME = process.env.MONGODB_DB || 'sonar';

function toKey(s) { return String(s || '').trim().toLowerCase(); }

// Lightweight text-based genre derivation for EDM subgenres
function deriveGenresHeuristic(ev) {
  try {
    const name = toKey(ev?.name);
    const desc = toKey(ev?.description);
    const text = `${name} ${desc}`;
    const out = new Set();
    const addIf = (re, label) => { if (re.test(text)) out.add(label); };
    // Prefer canonical forms that our pipeline regex recognizes
    addIf(/tech\s*house|tech-house/, 'tech house');
    addIf(/deep\s*house|deep-house/, 'deep house');
    addIf(/house(?! of)/, 'house');
    addIf(/techno/, 'techno');
    addIf(/trance/, 'trance');
    addIf(/psy\s*trance|psytrance/, 'psytrance');
    addIf(/hardstyle/, 'hardstyle');
    addIf(/dub\s*step|dubstep/, 'dubstep');
    addIf(/drum\s*&?\s*bass|dnb\b/, (text.includes('dnb') ? 'dnb' : 'drum & bass'));
    addIf(/bass\s*music|bass\b/, 'bass');
    addIf(/electro(?!nic)/, 'electro');
    addIf(/progressive(\s*house)?/, (text.includes('progressive house') ? 'progressive house' : 'progressive'));
    // Promoter/brand keywords (very light-touch)
    addIf(/\bgray\s*area\b|grayarea/, 'house');
    addIf(/\bteksupport\b/, 'techno');
    addIf(/desert\s*hearts\b/, 'house');
    addIf(/afterlife\b/, 'techno');
    addIf(/elrow\b/, 'tech house');
    return Array.from(out);
  } catch { return []; }
}

function deriveGenresFromUrls(urls) {
  try {
    const out = new Set();
    if (!Array.isArray(urls)) return [];
    for (const u of urls) {
      const s = String(u || '').toLowerCase();
      if (/grayarea|gray\.area/.test(s)) { out.add('house'); out.add('tech house'); }
      if (/teksupport/.test(s)) { out.add('techno'); out.add('house'); }
      if (/deserthearts|desert-hearts/.test(s)) { out.add('house'); out.add('techno'); }
      if (/afterlife\.|afterlife\b/.test(s)) { out.add('techno'); }
      if (/elrow\./.test(s)) { out.add('tech house'); }
    }
    return Array.from(out);
  } catch { return []; }
}

export default async function handler(req, res) {
  try {
    // Support API key (multiple env var names) or admin session
    const envKeysRaw = [
      process.env.ADMIN_API_KEY,
      process.env.ADMIN_API_TOKEN,
      process.env.HEROKU_API_KEY,
      process.env.API_KEY,
      process.env.ADMIN_API,
      process.env.X_API_KEY
    ];
    const envKeys = envKeysRaw.filter(Boolean).map(String);
    const hdrAuth = req.headers['authorization'];
    const hdrKey = req.headers['x-admin-api-key'] || req.headers['x-admin-apikey'] || req.headers['x-api-key'];
    const qryKey = req.query?.key || req.query?.api_key || req.query?.apikey;
    const token = (hdrKey || qryKey || (hdrAuth && hdrAuth.startsWith('Bearer ') ? hdrAuth.slice(7) : null)) && String(hdrKey || qryKey || (hdrAuth && hdrAuth.startsWith('Bearer ') ? hdrAuth.slice(7) : ''));
    let authorized = false;
    if (token && envKeys.length && envKeys.includes(token)) {
      authorized = true;
    } else {
      const session = await getServerSession(req, res, authOptions);
      authorized = await isAdmin(session);
    }
    if (!authorized) return res.status(403).json({ ok:false, error: 'Forbidden' });
    if (req.method !== 'POST' && req.method !== 'GET') return res.status(405).json({ ok:false, error: 'Method not allowed' });

    const { client } = await sharedConnect();
    const db = client.db(DB_NAME);
    const col = db.collection('events_unified');
    const artistGenres = db.collection('artistGenres');

    // Allow larger runs (up to 5000) to support deeper backfills
  const max = Math.max(1, Math.min(5000, Number(req.body?.limit || req.query?.limit || 1000)));
    const batchSize = Math.max(10, Math.min(200, Number(req.body?.batchSize || req.query?.batchSize || 100)));
    const overwrite = String(req.body?.overwrite || req.query?.overwrite || '').toLowerCase() === 'true' || String(req.body?.mode || req.query?.mode || '') === 'overwrite';
    const upcomingOnly = String(req.body?.upcomingOnly || req.query?.upcomingOnly || 'true').toLowerCase() !== 'false';
  const maxDurationMs = Math.max(5000, Math.min(25000, Number(req.body?.maxDurationMs || req.query?.maxDurationMs || 25000)));
  const doCount = String(req.body?.doCount || req.query?.doCount || 'false').toLowerCase() === 'true';
  const afterIdRaw = req.body?.cursor || req.query?.cursor || null;
  const afterId = (()=>{ try { return afterIdRaw ? new ObjectId(String(afterIdRaw)) : null; } catch { return null; } })();

    const now = new Date();
    const startOfTodayUtc = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
    const upcomingMatch = {
      $or: [
        { startUtc: { $gte: now } },
        { date: { $gte: startOfTodayUtc } },
        { startLocal: { $gte: now } }
      ]
    };

    // Include events primarily from EDMtrain OR where EDMtrain is a contributor,
    // and only those missing normalized genres
    const edmtrainSelector = {
      $or: [
        { source: { $regex: /edmtrain/i } },
        { contributors: { $regex: /edmtrain/i } },
        { url: { $regex: /edmtrain\.com/i } },
        { urls: { $elemMatch: { $regex: /edmtrain\.com/i } } }
      ]
    };
    const missingNGSelector = { $or: [ { normalizedGenres: { $exists: false } }, { normalizedGenres: { $size: 0 } } ] };
    let query = overwrite
      ? (upcomingOnly ? { $and: [edmtrainSelector, upcomingMatch] } : edmtrainSelector)
      : { $and: [ edmtrainSelector, missingNGSelector, ...(upcomingOnly ? [upcomingMatch] : []) ] };
    if (afterId) {
      // Page forward by _id to keep requests under timeout
      query = { $and: [ query, { _id: { $gt: afterId } } ] };
    }

  // Avoid expensive count by default to keep each round fast and reliable
  const total = doCount ? await col.countDocuments(query).catch(()=>0) : null;
    let processed = 0, updated = 0, scanned = 0; let lastId = null;
    const endBy = Date.now() + maxDurationMs;

    // Prioritize by nearest event date/time first
    const cursor = col.find(query)
      .sort({ _id: 1 })
      .limit(max)
      .project({ _id:1, artists:1, artistList:1, genres:1, normalizedGenres:1, name:1, description:1, source:1, urls:1 });
    while (await cursor.hasNext()) {
      const batch = [];
      for (let i=0; i<batchSize && await cursor.hasNext(); i++) batch.push(await cursor.next());
      if (!batch.length) break;
      scanned += batch.length;
      lastId = batch[batch.length-1]?._id || lastId;

      // Collect artist names for this batch
      const names = new Set();
      const spotifyIds = new Set();
      for (const e of batch) {
        const arr = Array.isArray(e?.artists) ? e.artists : [];
        for (const a of arr) {
          const n = typeof a === 'object' ? a?.name : a;
          if (n && typeof n === 'string') names.add(toKey(n));
          const sid = (typeof a === 'object' && (a?.spotifyId || (a?.spotifyUrl && (a.spotifyUrl.match(/open\.spotify\.com\/artist\/([a-zA-Z0-9]+)/)?.[1] || a.spotifyUrl.match(/spotify:artist:([a-zA-Z0-9]+)/)?.[1])))) || null;
          if (sid) spotifyIds.add(String(sid));
        }
        const al = e?.artistList;
        if (Array.isArray(al)) {
          for (const n of al) { if (n && typeof n === 'string') names.add(toKey(n)); }
        } else if (typeof al === 'string') {
          for (const n of al.split(/[,/]|\bb2b\b|\band\b/gi)) { const s = toKey(n); if (s) names.add(s); }
        }
      }
      const nameArr = Array.from(names);
      const idArr = Array.from(spotifyIds);

      // Look up artist-derived genres only when we have names; otherwise proceed with empty map
      const byLower = new Map();
      const bySpotifyId = new Map();
      if (nameArr.length || idArr.length) {
        const escapeRegExp = (s) => String(s || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const orConds = [];
        for (const n of nameArr) {
          const esc = escapeRegExp(n);
          orConds.push({ artistName: { $regex: new RegExp(`^${esc}$`, 'i') } });
          orConds.push({ originalName: { $regex: new RegExp(`^${esc}$`, 'i') } });
          orConds.push({ name: { $regex: new RegExp(`^${esc}$`, 'i') } });
        }
        if (idArr.length) {
          orConds.push({ spotifyId: { $in: idArr } });
        }
        const cur = artistGenres.find({ $or: orConds }).project({ artistName:1, originalName:1, name:1, normalizedGenres:1, genres:1, spotifyId:1 });
        const pushArtist = (doc) => {
          const gs = Array.isArray(doc?.normalizedGenres) ? doc.normalizedGenres : (Array.isArray(doc?.genres) ? doc.genres : []);
          const keys = [doc?.artistName, doc?.originalName, doc?.name].map(toKey).filter(Boolean);
          for (const k of keys) {
            if (!byLower.has(k)) byLower.set(k, new Set());
            const set = byLower.get(k);
            for (const g of gs) { const s = toKey(g); if (s) set.add(s); }
          }
          if (doc?.spotifyId) {
            const k = String(doc.spotifyId);
            if (!bySpotifyId.has(k)) bySpotifyId.set(k, new Set());
            const set = bySpotifyId.get(k);
            for (const g of gs) { const s = toKey(g); if (s) set.add(s); }
          }
        };
        while (await cur.hasNext()) pushArtist(await cur.next());
      }

      // Build bulk updates
      const bulk = col.initializeUnorderedBulkOp();
      let ops = 0;
      for (const e of batch) {
        processed++;
        const currentNG = Array.isArray(e?.normalizedGenres) ? e.normalizedGenres.map(toKey) : [];
        const currentG = Array.isArray(e?.genres) ? e.genres.map(toKey) : [];
        const found = new Set(currentNG.concat(currentG));
        const arr = Array.isArray(e?.artists) ? e.artists : [];
        for (const a of arr) {
          const n = typeof a === 'object' ? a?.name : a;
          const set = byLower.get(toKey(n));
          if (set) { for (const gg of set) found.add(gg); }
          const sid = (typeof a === 'object' && (a?.spotifyId || (a?.spotifyUrl && (a.spotifyUrl.match(/open\.spotify\.com\/artist\/([a-zA-Z0-9]+)/)?.[1] || a.spotifyUrl.match(/spotify:artist:([a-zA-Z0-9]+)/)?.[1])))) || null;
          if (sid) {
            const sset = bySpotifyId.get(String(sid));
            if (sset) { for (const gg of sset) found.add(gg); }
          }
        }
        const al = e?.artistList;
        if (Array.isArray(al)) {
          for (const n of al) {
            const set = byLower.get(toKey(n));
            if (set) { for (const gg of set) found.add(gg); }
          }
        } else if (typeof al === 'string') {
          for (const n of al.split(/[,/]|\bb2b\b|\band\b/gi)) {
            const set = byLower.get(toKey(n));
            if (set) { for (const gg of set) found.add(gg); }
          }
        }
        let merged = Array.from(found);
        // If nothing found from current fields and artists, try text-based heuristics
        if (merged.length === 0) {
          const heur = deriveGenresHeuristic(e);
          if (heur.length) {
            heur.forEach(g => found.add(toKey(g)));
            merged = Array.from(found);
          }
        }
        // If still nothing, try URL-based promoter/domain hints
        if (merged.length === 0 && Array.isArray(e?.urls) && e.urls.length) {
          const urlHints = deriveGenresFromUrls(e.urls);
          if (urlHints.length) {
            urlHints.forEach(g => found.add(toKey(g)));
            merged = Array.from(found);
          }
        }
        // If still nothing, try URL correlation with other unified events sharing a link
        if (merged.length === 0 && Array.isArray(e?.urls) && e.urls.length) {
          try {
            const m = await col.findOne({
              _id: { $ne: e._id },
              urls: { $in: e.urls },
              $expr: { $gt: [ { $size: { $ifNull: ['$normalizedGenres', []] } }, 0 ] }
            }, { projection: { normalizedGenres: 1 } });
            if (m && Array.isArray(m.normalizedGenres) && m.normalizedGenres.length) {
              for (const g of m.normalizedGenres) { const s = toKey(g); if (s) found.add(s); }
              merged = Array.from(found);
            }
          } catch {}
        }
        // Final safety net: if overwrite and event is from EDMtrain but we still have nothing, assign 'edm'
        if (merged.length === 0 && overwrite) {
          const src = String(e?.source || '').toLowerCase();
          const isEdmtrain = /edmtrain/.test(src);
          if (isEdmtrain) {
            found.add('edm');
            merged = Array.from(found);
          }
        }
        if (overwrite) {
          if (merged.length > 0) {
            bulk.find({ _id: e._id }).updateOne({ $set: { normalizedGenres: merged, genres: Array.from(new Set(currentG.concat(merged))) } });
            ops++;
          }
        } else {
          if (merged.length > currentNG.length) {
            bulk.find({ _id: e._id }).updateOne({ $set: { normalizedGenres: merged, genres: Array.from(new Set(currentG.concat(merged))) } });
            ops++;
          }
        }
      }
      if (ops) {
        const resBulk = await bulk.execute().catch(()=>null);
        if (resBulk && resBulk.nModified != null) updated += resBulk.nModified; else updated += ops; // approx
      }
      if (Date.now() > endBy) break; // Respect time budget
    }

  // Derive hasMore without total: if we hit time budget or the per-round limit, assume more
  let hasMore;
  if (typeof total === 'number') hasMore = scanned < total;
  else hasMore = (Date.now() > endBy) || (scanned >= max);
  return res.status(200).json({ ok:true, totalCandidates: total, scanned, processed, updated, hasMore, nextCursor: lastId ? String(lastId) : null, overwrite, upcomingOnly });
  } catch (e) {
    return res.status(500).json({ ok:false, error: e.message });
  }
}
