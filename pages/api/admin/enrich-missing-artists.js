import { getServerSession } from 'next-auth/next';
import { authOptions } from '../auth/[...nextauth]';
import { connectToDatabase as sharedConnect } from '../../../lib/mongodb';
import { isAdmin } from '../../../lib/admin';

const DB_NAME = process.env.MONGODB_DB || 'sonar';

function norm(s){ return (s||'').toString().trim().toLowerCase(); }

export default async function handler(req, res) {
  try {
    const envKey = process.env.ADMIN_API_KEY && String(process.env.ADMIN_API_KEY);
    const hdrAuth = req.headers['authorization'];
    const hdrKey = req.headers['x-admin-api-key'] || req.headers['x-admin-apikey'] || req.headers['x-api-key'];
    const token = hdrKey || (hdrAuth && hdrAuth.startsWith('Bearer ') ? hdrAuth.slice(7) : null);
    let authorized = false;
    if (envKey && token && token === envKey) {
      authorized = true;
    } else {
      const session = await getServerSession(req, res, authOptions);
      authorized = await isAdmin(session);
    }
    if (!authorized) return res.status(403).json({ ok: false, error: 'Forbidden' });

    const { client } = await sharedConnect();
    const db = client.db(DB_NAME);
    const eventsCol = db.collection('events_unified');
    const agCol = db.collection('artistGenres');

    // Collect missing lineup names from upcoming events
    const now = new Date();
    const upcomingMatch = { $or: [ { startUtc: { $gte: now } }, { date: { $gte: now } }, { startLocal: { $gte: now } } ] };
    const cursor = eventsCol.find(
      { ...upcomingMatch },
      { projection: { artistList: 1, artists: 1 } }
    );

    const needed = new Map();
    while (await cursor.hasNext()) {
      const ev = await cursor.next();
      const names = Array.isArray(ev.artists)
        ? ev.artists.map(a => (typeof a === 'string' ? a : a?.name)).filter(Boolean)
        : Array.isArray(ev.artistList) ? ev.artistList : [];
      for (const n of names) {
        const k = norm(n);
        if (!k) continue;
        needed.set(k, n);
      }
    }

    // Find which names are already covered
    const keys = Array.from(needed.keys());
    const existing = await agCol.find({ $or: [ { nameNormalized: { $in: keys } }, { name: { $in: keys } } ] }).project({ nameNormalized: 1, name: 1 }).toArray();
    const covered = new Set();
    for (const d of existing) { covered.add(norm(d.nameNormalized || d.name)); }

    const missing = keys.filter(k => !covered.has(k));
    if (missing.length === 0) return res.json({ ok: true, queued: 0, message: 'No missing lineup artists' });

    // Seed placeholders for missing artists to be enriched by separate processes (e.g., spotify-enrichment.js)
    const bulk = missing.slice(0, 5000).map(k => ({
      updateOne: {
        filter: { nameNormalized: k },
        update: {
          $setOnInsert: {
            nameNormalized: k,
            name: needed.get(k) || k,
            originalName: needed.get(k) || k,
            artistName: needed.get(k) || k,
            normalizedGenres: [],
            genres: [],
            needsSpotifyEnrichment: true,
            createdAt: new Date(),
            source: 'events_lineup_seed'
          }
        },
        upsert: true
      }
    }));

    if (bulk.length) {
      const r = await agCol.bulkWrite(bulk, { ordered: false });
      return res.json({ ok: true, queued: r.upsertedCount || 0, missing: missing.length });
    }
    return res.json({ ok: true, queued: 0, missing: missing.length });
  } catch (e) {
    return res.status(500).json({ ok: false, error: e.message });
  }
}
