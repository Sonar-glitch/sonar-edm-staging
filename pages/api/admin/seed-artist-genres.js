import { getServerSession } from 'next-auth/next';
import { authOptions } from '../auth/[...nextauth]';
import { isAdmin } from '../../../lib/admin';
import { connectToDatabase as sharedConnect } from '../../../lib/mongodb';

const DB_NAME = process.env.MONGODB_DB || 'sonar';

function toKey(s) { return String(s || '').trim().toLowerCase(); }
function uniqueLower(items) {
  const out = new Set();
  (Array.isArray(items) ? items : []).forEach(g => { const k = toKey(g); if (k) out.add(k); });
  return Array.from(out);
}

export default async function handler(req, res) {
  try {
    // Admin/session or API key auth
    let authorized = false;
    try { const session = await getServerSession(req, res, authOptions); authorized = await isAdmin(session); } catch {}
    if (!authorized) {
      const token = req.headers['x-admin-api-key'] || req.headers['x-admin-key'] || req.headers['x-api-key'] || req.query?.key;
      const envKeys = [
        process.env.ADMIN_API_KEY,
        process.env.ADMIN_API_TOKEN,
        process.env.ADMIN_DASHBOARD_API_KEY,
        process.env.NEXT_PUBLIC_ADMIN_API_KEY,
        process.env.API_KEY,
      ].filter(Boolean).map(String);
      if (token && envKeys.includes(String(token))) authorized = true;
    }
    if (!authorized) return res.status(403).json({ ok: false, error: 'Forbidden' });
    if (!['POST','GET'].includes(req.method)) return res.status(405).json({ ok:false, error: 'Method not allowed' });

    const input = req.method === 'POST' ? (req.body || {}) : (req.query || {});
    const artist = String(input.artist || input.name || '').trim();
    const genresIn = Array.isArray(input.genres) ? input.genres : (typeof input.genres === 'string' ? input.genres.split(',') : []);
    const mode = String(input.mode || input.overwrite ? 'overwrite' : input.merge ? 'merge' : 'merge').toLowerCase();
    const overwrite = mode === 'overwrite';
    const spotifyId = input.spotifyId ? String(input.spotifyId) : null;
    const edmWeight = input.edmWeight != null ? Number(input.edmWeight) : null;
    const propagate = String(input.propagate ?? 'true').toLowerCase() !== 'false';
    const upcomingOnly = String(input.upcomingOnly ?? 'true').toLowerCase() !== 'false';

    if (!artist) return res.status(400).json({ ok:false, error: 'Missing artist' });
    const genres = uniqueLower(genresIn);
    if (!genres.length) return res.status(400).json({ ok:false, error: 'Missing genres[]' });

    const { client } = await sharedConnect();
    const db = client.db(DB_NAME);
    const artistGenresCol = db.collection('artistGenres');
    const eventsCol = db.collection('events_unified');

    // Upsert artistGenres
    const nameRegex = new RegExp(`^${artist.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i');
    const found = await artistGenresCol.findOne({ $or: [ { artistName: nameRegex }, { name: nameRegex }, { originalName: nameRegex } ] });
    let upserted = false, updated = false;
    if (found) {
      const existingGenres = Array.isArray(found.genres) ? found.genres.map(toKey) : [];
      const existingNG = Array.isArray(found.normalizedGenres) ? found.normalizedGenres.map(toKey) : [];
      const merged = overwrite ? genres : Array.from(new Set([...existingGenres, ...existingNG, ...genres]));
      const set = { genres: merged, normalizedGenres: merged, updatedAt: new Date(), source: found.source || 'manual' };
      if (!found.spotifyId && spotifyId) set.spotifyId = spotifyId;
      if (edmWeight != null && Number.isFinite(edmWeight)) set.edmWeight = edmWeight;
      await artistGenresCol.updateOne({ _id: found._id }, { $set: set });
      updated = true;
    } else {
      const doc = {
        artistName: artist,
        originalName: artist,
        name: artist,
        genres,
        normalizedGenres: genres,
        spotifyId: spotifyId || null,
        ...(edmWeight != null && Number.isFinite(edmWeight) ? { edmWeight } : {}),
        source: 'manual',
        createdAt: new Date(),
        updatedAt: new Date(),
      };
      await artistGenresCol.insertOne(doc);
      upserted = true;
    }

    // Optionally propagate to matching events
    let eventsScanned = 0, eventsUpdated = 0;
    if (propagate) {
      const now = new Date();
      const startOfTodayUtc = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
      const upcomingMatch = {
        $or: [
          { startUtc: { $gte: now } },
          { date: { $gte: startOfTodayUtc } },
          { startLocal: { $gte: now } }
        ]
      };
      const artistMatch = { $or: [
        { artists: { $elemMatch: { name: nameRegex } } },
        { artistList: nameRegex }
      ] };
      const match = upcomingOnly ? { $and: [ artistMatch, upcomingMatch ] } : artistMatch;

      const cursor = eventsCol.find(match).project({ normalizedGenres:1 });
      const bulk = eventsCol.initializeUnorderedBulkOp();
      while (await cursor.hasNext()) {
        const ev = await cursor.next();
        eventsScanned++;
        const current = Array.isArray(ev?.normalizedGenres) ? ev.normalizedGenres.map(toKey) : [];
        const merged = Array.from(new Set([...current, ...genres]));
        if (merged.length > current.length) {
          bulk.find({ _id: ev._id }).updateOne({ $set: { normalizedGenres: merged } });
          eventsUpdated++;
        }
      }
      if (eventsUpdated > 0) await bulk.execute().catch(()=>{});
    }

    return res.status(200).json({ ok:true, artist, genres, upserted, updated, propagated: propagate, eventsScanned, eventsUpdated });
  } catch (e) {
    return res.status(500).json({ ok:false, error: String(e?.message || e) });
  }
}
