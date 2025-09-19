import { getServerSession } from 'next-auth/next';
import { authOptions } from '../auth/[...nextauth]';
import { isAdmin } from '../../../lib/admin';
import { connectToDatabase as sharedConnect } from '../../../lib/mongodb';

const DB_NAME = process.env.MONGODB_DB || 'sonar';

function toKey(s) { return String(s || '').trim().toLowerCase(); }

async function fetchEveryNoiseProfile(artistName) {
  const base = 'https://everynoise.com/artistprofile.cgi?who=';
  const url = base + encodeURIComponent(artistName);
  const headers = { 'User-Agent': 'sonar-edm-user/1.0 (+https://sonar)' };
  const res = await fetch(url, { headers });
  if (!res.ok) {
    throw new Error(`EveryNoise request failed ${res.status}`);
  }
  const html = await res.text();

  const genres = new Set();
  // Extract genres by looking for links to /genre/xxxx
  try {
    const genreLinkRe = /<a[^>]+href=["'](?:https?:\/\/)?(?:www\.)?everynoise\.com\/genre\/["']?([^"'>]+)["'][^>]*>([^<]+)<\/a>/gi;
    let m;
    while ((m = genreLinkRe.exec(html))) {
      const g = toKey(m[2]);
      if (g) genres.add(g);
    }
  } catch {}

  // Extract Spotify artist id if present in profile
  let spotifyId = null;
  try {
    const spRe = /https?:\/\/open\.spotify\.com\/artist\/([A-Za-z0-9]+)\b/;
    const m = html.match(spRe);
    if (m && m[1]) spotifyId = m[1];
  } catch {}

  return { genres: Array.from(genres), spotifyId, sourceUrl: url };
}

export default async function handler(req, res) {
  try {
    // Admin auth: allow session or ADMIN_API_KEY headers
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
    if (!authorized) return res.status(403).json({ ok:false, error: 'Forbidden' });

    const method = req.method || 'POST';
    if (!['POST','GET'].includes(method)) return res.status(405).json({ ok:false, error: 'Method not allowed' });

    const { client } = await sharedConnect();
    const db = client.db(DB_NAME);
    const eventsCol = db.collection('events_unified');
    const artistGenresCol = db.collection('artistGenres');

    const input = method === 'POST' ? (req.body || {}) : (req.query || {});
    const targetArtist = input.artist ? String(input.artist).trim() : null;
    const limit = Math.max(1, Math.min(1000, Number(input.limit || 300)));
    const overwrite = String(input.overwrite || '').toLowerCase() === 'true';
    const dryRun = String(input.dryRun || '').toLowerCase() === 'true';
    const upcomingOnly = String(input.upcomingOnly ?? 'true').toLowerCase() !== 'false';

    const now = new Date();
    const startOfTodayUtc = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
    const upcomingMatch = {
      $or: [
        { startUtc: { $gte: now } },
        { date: { $gte: startOfTodayUtc } },
        { startLocal: { $gte: now } }
      ]
    };

    const namesToCheck = new Set();
    if (targetArtist) {
      namesToCheck.add(targetArtist);
    } else {
      // Pull artist names from upcoming events
      const match = upcomingOnly ? upcomingMatch : {};
      const cursor = eventsCol.find(match).project({ artists:1, artistList:1 }).limit(5000);
      while (await cursor.hasNext()) {
        const d = await cursor.next();
        const artists = Array.isArray(d?.artists) ? d.artists : [];
        for (const a of artists) {
          const n = typeof a === 'object' ? a?.name : a;
          if (n) namesToCheck.add(String(n));
        }
        const al = d?.artistList;
        if (Array.isArray(al)) {
          for (const n of al) { if (n) namesToCheck.add(String(n)); }
        } else if (typeof al === 'string') {
          for (const n of al.split(/[,/]|\bb2b\b|\band\b/gi)) {
            const s = String(n || '').trim(); if (s) namesToCheck.add(s);
          }
        }
        if (namesToCheck.size >= 5000) break;
      }
    }

    // Filter to candidates missing genres (or missing doc entirely)
    const candidates = [];
    for (const name of namesToCheck) {
      if (candidates.length >= limit) break;
      const key = toKey(name);
      const regex = new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i');
      const doc = await artistGenresCol.findOne({ $or: [ { artistName: regex }, { name: regex }, { originalName: regex } ] }, { projection: { genres:1, artistName:1, name:1, originalName:1, spotifyId:1 } });
      const missing = !doc || !Array.isArray(doc.genres) || doc.genres.length === 0;
      if (missing || overwrite) {
        candidates.push({ name, existing: doc || null });
      }
    }

    let processed = 0, updated = 0, created = 0, skipped = 0;
    const errors = [];

    for (const c of candidates) {
      if (processed >= limit) break;
      processed++;
      try {
        const { genres, spotifyId, sourceUrl } = await fetchEveryNoiseProfile(c.name);
        const unique = Array.from(new Set((genres || []).map(toKey))).filter(Boolean);
        if (!overwrite && c.existing && unique.length === 0 && c.existing.spotifyId) {
          skipped++;
          continue;
        }
        if (dryRun) continue;

        // Upsert doc
        const regex = new RegExp(`^${c.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i');
        const found = await artistGenresCol.findOne({ $or: [ { artistName: regex }, { name: regex }, { originalName: regex } ] });
        if (found) {
          const existingGenres = Array.isArray(found.genres) ? found.genres.map(toKey) : [];
          const merged = overwrite ? unique : Array.from(new Set([...existingGenres, ...unique]));
          const update = { genres: merged, updatedAt: new Date(), source: 'everynoise' };
          if (!found.spotifyId && spotifyId) update.spotifyId = spotifyId;
          if (sourceUrl) update.everynoiseUrl = sourceUrl;
          await artistGenresCol.updateOne({ _id: found._id }, { $set: update });
          updated++;
        } else {
          const doc = {
            artistName: c.name,
            originalName: c.name,
            name: c.name,
            genres: unique,
            spotifyId: spotifyId || null,
            source: 'everynoise',
            everynoiseUrl: sourceUrl || null,
            createdAt: new Date(),
            updatedAt: new Date(),
          };
          await artistGenresCol.insertOne(doc);
          created++;
        }
      } catch (e) {
        errors.push({ name: c.name, error: String(e?.message || e) });
      }
    }

    return res.status(200).json({ ok:true, processed, created, updated, skipped, candidates: candidates.length, errors });
  } catch (e) {
    return res.status(500).json({ ok:false, error: String(e?.message || e) });
  }
}
