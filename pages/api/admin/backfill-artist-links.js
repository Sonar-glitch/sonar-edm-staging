import { getServerSession } from 'next-auth/next';
import { authOptions } from '../auth/[...nextauth]';
import { isAdmin } from '../../../lib/admin';
import { connectToDatabase as sharedConnect } from '../../../lib/mongodb';

const DB_NAME = process.env.MONGODB_DB || 'sonar';

function toKey(s) { return String(s || '').trim().toLowerCase(); }

function upcomingMatchExpr(now) {
  const startOfTodayUtc = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  return {
    $or: [
      { startUtc: { $gte: now } },
      { date: { $gte: startOfTodayUtc } },
      { startLocal: { $gte: now } }
    ]
  };
}

export default async function handler(req, res) {
  try {
    // Authorize via session or ADMIN_API_KEY
    let authorized = false;
    try {
      const session = await getServerSession(req, res, authOptions);
      authorized = await isAdmin(session);
    } catch {}
    if (!authorized) {
      const k = req.headers['x-admin-key'] || req.headers['x-api-key'] || req.query?.key;
      const envKey = process.env.ADMIN_API_KEY || process.env.ADMIN_DASHBOARD_API_KEY || process.env.NEXT_PUBLIC_ADMIN_API_KEY;
      if (envKey && k && String(k) === String(envKey)) authorized = true;
    }
    if (!authorized) return res.status(403).json({ ok:false, error:'Forbidden' });
    if (!['POST','GET'].includes(req.method)) return res.status(405).json({ ok:false, error:'Method not allowed' });

    const q = req.method === 'GET' ? (req.query || {}) : (req.body || {});
  const limit = Math.max(1, Math.min(5000, Number(q.limit || 1000)));
    const upcomingOnly = String(q.upcomingOnly ?? 'true').toLowerCase() !== 'false';
    const overwrite = String(q.overwrite || '').toLowerCase() === 'true';
  const source = String(q.source || '').trim(); // e.g., 'ticketmaster'
  const fillMissingArtists = String(q.fillMissingArtists ?? 'true').toLowerCase() !== 'false';

    const { client } = await sharedConnect();
    const db = client.db(DB_NAME);
    const events = db.collection('events_unified');
    const artistGenres = db.collection('artistGenres');

    const now = new Date();
    function sourceRegexFor(s) {
      const v = String(s || '').toLowerCase();
      const rx = (p)=> new RegExp(p, 'i');
      if (!v) return null;
      if (/ticket\s*master|^tm$|ticketweb/.test(v)) return rx('(ticket\\s*master|^tm$|ticketweb)');
      if (/edm\s*train/.test(v)) return rx('edm\\s*train');
      if (/resident\s*advisor|\bra\b/.test(v)) return rx('(resident\\s*advisor|\\bra\\b)');
      if (/bands\s*in\s*town/.test(v)) return rx('bands\\s*in\\s*town');
      if (/songkick/.test(v)) return rx('songkick');
      if (/eventbrite/.test(v)) return rx('eventbrite');
      return new RegExp(v.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
    }
    const match = {};
    if (upcomingOnly) Object.assign(match, upcomingMatchExpr(now));
    if (source) {
      const re = sourceRegexFor(source);
      if (re) Object.assign(match, { source: { $regex: re } });
    }
    if (!fillMissingArtists) {
      Object.assign(match, { $or: [ { artists: { $exists: true, $ne: [] } }, { artistList: { $exists: true, $ne: [] } } ] });
    }

    // Pull a focused set (nearest first)
    const cursor = events.find(match)
      .sort({ startUtc: 1, date: 1, startLocal: 1 })
      .limit(limit)
      .project({ _id:1, artists:1, artistList:1, normalizedGenres:1, name:1, source:1 });

    const batch = [];
    const nameSet = new Set();
    let scanned = 0;
    while (await cursor.hasNext()) {
      const d = await cursor.next();
      batch.push(d);
      const arr = Array.isArray(d?.artists) ? d.artists : [];
      for (const a of arr) {
        const n = typeof a === 'object' ? a?.name : a;
        if (n && typeof n === 'string') nameSet.add(toKey(n));
      }
      const al = d?.artistList;
      if (Array.isArray(al)) al.forEach(n => { if (n && typeof n === 'string') nameSet.add(toKey(n)); });
      else if (typeof al === 'string') al.split(/[,/]|\bb2b\b|\band\b/gi).forEach(n => { const s = toKey(n); if (s) nameSet.add(s); });
      // Derive from title for TM docs with no lineup
      if (fillMissingArtists && (!arr || arr.length === 0) && (!Array.isArray(al) || al.length === 0)) {
        const isTMdoc = /ticket\s*master|^tm$|ticketweb/i.test(String(d?.source || ''));
        const title = d?.name;
        if (isTMdoc && title) {
          try {
            let s = String(title).trim();
            s = s.replace(/\(.*?\)|\[.*?\]/g, ' ').replace(/\b(DJ\s*Set|Live)\b/ig, ' ');
            const parts = s.split(/(?:\bw\/\b|\bwith\b|@|\bat\b|\s[-–—]\s|\||:)/i);
            let primary = (parts[0] || '').trim();
            primary = primary.replace(/\b(presents|tour|edition|party|show|concert|night|world\s*tour|north\s*american\s*tour)\b/ig, ' ').trim();
            const names = primary.split(/\bb2b\b|\bx\b|&|\band\b|,|\//i).map(t => t.trim()).filter(Boolean);
            for (const nm of names) { const k = toKey(nm); if (k) nameSet.add(k); }
          } catch {}
        }
      }
      scanned++;
    }

    // Lookup artist metadata (spotifyId/soundcloudUrl)
    const byLower = new Map();
    const escapeRegExp = (s) => String(s || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    if (nameSet.size) {
      const orClauses = [];
      for (const n of nameSet) {
        const esc = escapeRegExp(n);
        orClauses.push({ artistName: { $regex: new RegExp(`^${esc}$`, 'i') } });
        orClauses.push({ originalName: { $regex: new RegExp(`^${esc}$`, 'i') } });
        orClauses.push({ name: { $regex: new RegExp(`^${esc}$`, 'i') } });
      }
      const cur = artistGenres.find({ $or: orClauses }).project({ artistName:1, originalName:1, name:1, spotifyId:1, soundcloudUrl:1, normalizedGenres:1, genres:1 });
      while (await cur.hasNext()) {
        const m = await cur.next();
        const keys = [m?.artistName, m?.originalName, m?.name].map(toKey).filter(Boolean);
        const info = {
          spotifyId: m?.spotifyId || null,
          soundcloudUrl: m?.soundcloudUrl || null,
          genres: Array.isArray(m?.normalizedGenres) ? m.normalizedGenres : (Array.isArray(m?.genres) ? m.genres.map(toKey) : []),
        };
        for (const k of keys) {
          if (!byLower.has(k)) byLower.set(k, info);
        }
      }
    }

    function extractArtistsFromTitle(title) {
      try {
        let s = String(title || '').trim();
        if (!s) return [];
        s = s.replace(/\(.*?\)|\[.*?\]/g, ' ').replace(/\b(DJ\s*Set|Live)\b/ig, ' ');
        const parts = s.split(/(?:\bw\/\b|\bwith\b|@|\bat\b|\s[-–—]\s|\||:)/i);
        let primary = (parts[0] || '').trim();
        if (!primary) return [];
        primary = primary.replace(/\b(presents|tour|edition|party|show|concert|night|world\s*tour|north\s*american\s*tour)\b/ig, ' ').trim();
        const names = primary.split(/\bb2b\b|\bx\b|&|\band\b|,|\//i).map(t => t.trim()).filter(Boolean);
        const uniq = Array.from(new Set(names.map(n => n.replace(/\s+/g, ' ').trim())));
        return uniq.filter(n => n && n.length > 1);
      } catch { return []; }
    }

    const bulk = events.initializeUnorderedBulkOp();
    let updated = 0, considered = batch.length, modifiedDocs = 0;
    const nowTs = new Date();
    for (const e of batch) {
      const srcArtists = Array.isArray(e?.artists) ? e.artists : [];
      const listNames = Array.isArray(e?.artistList) ? e.artistList : (typeof e?.artistList === 'string' ? e.artistList.split(/[,/]|\bb2b\b|\band\b/gi).map(s=>s.trim()).filter(Boolean) : []);
      // Build canonical name order: prefer event.artists order, fallback to artistList
      const nameOrder = [];
      srcArtists.forEach(a=>{ const n = typeof a === 'object' ? a?.name : a; if (n && !nameOrder.includes(n)) nameOrder.push(n); });
      listNames.forEach(n=>{ if (!nameOrder.includes(n)) nameOrder.push(n); });
      // Optional: derive from title when TM docs lack lineup
      if (nameOrder.length === 0 && fillMissingArtists) {
        const isTM = /ticket\s*master|^tm$/i.test(String(e?.source || ''));
        if (isTM && e?.name) {
          const derived = extractArtistsFromTitle(e.name);
          for (const n of derived) { if (!nameOrder.includes(n)) nameOrder.push(n); }
        }
      }
      if (nameOrder.length === 0) continue;

      let changed = false;
      const newArtists = nameOrder.map(n => {
        const key = toKey(n);
        const existingObj = srcArtists.find(a => (typeof a === 'object' ? toKey(a?.name) : toKey(a)) === key && typeof a === 'object');
        const base = existingObj ? { ...existingObj } : { name: n };
        const info = byLower.get(key);
        if (info) {
          // Only set Spotify here. Leave soundcloudUrl untouched to retain EDMtrain-provided links.
          if (overwrite || !base.spotifyId) { if (info.spotifyId) { base.spotifyId = info.spotifyId; changed = true; } }
        }
        return base;
      });

      // Optionally fill normalizedGenres if missing and artist-derived genres exist
      let setNG = null;
      if ((!Array.isArray(e?.normalizedGenres) || e.normalizedGenres.length === 0) && newArtists.some(a => a.spotifyId || a.soundcloudUrl)) {
        const genreSet = new Set(Array.isArray(e?.normalizedGenres) ? e.normalizedGenres.map(toKey) : []);
        for (const a of newArtists) {
          const info = byLower.get(toKey(a?.name));
          const gs = info?.genres || [];
          gs.forEach(g => { const s = toKey(g); if (s) genreSet.add(s); });
        }
        if (genreSet.size) setNG = Array.from(genreSet);
      }

      if (changed || setNG || (fillMissingArtists && srcArtists.length === 0 && nameOrder.length > 0)) {
        const $set = { artists: newArtists, updatedAt: nowTs };
        if (setNG) $set.normalizedGenres = setNG;
        bulk.find({ _id: e._id }).updateOne({ $set, $setOnInsert: {} });
        modifiedDocs++;
      }
    }

    if (modifiedDocs) {
      const r = await bulk.execute().catch(()=>null);
      if (r && r.nModified != null) updated = r.nModified; else updated = modifiedDocs;
    }

    return res.status(200).json({ ok:true, scanned, considered, updated, upcomingOnly, overwrite, source: source || null, fillMissingArtists });
  } catch (e) {
    return res.status(500).json({ ok:false, error: e.message });
  }
}
