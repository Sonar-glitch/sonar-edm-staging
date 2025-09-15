import { getServerSession } from 'next-auth/next';
import { authOptions } from '../auth/[...nextauth]';
import { isAdmin } from '../../../lib/admin';
import { connectToDatabase as sharedConnect } from '../../../lib/mongodb';

const DB_NAME = process.env.MONGODB_DB || 'sonar';

function normName(s) {
  try {
    return (s || '')
      .toString()
      .normalize('NFKD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, ' ')
      .trim()
      .replace(/\s+/g, ' ');
  } catch {
    return (s || '').toString().trim().toLowerCase();
  }
}

export default async function handler(req, res) {
  try {
    // Support either API key header or authenticated admin session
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

  const { limit = 0, dryRun = false } = (req.method === 'POST' ? req.body || {} : {});
    const now = new Date();

    const upcomingMatch = {
      $or: [
        { startUtc: { $gte: now } },
        { date: { $gte: now } },
        { startLocal: { $gte: now } }
      ]
    };

    // Find upcoming events missing normalizedGenres
    const cursor = eventsCol.find(
      { ...upcomingMatch, $or: [ { normalizedGenres: { $exists: false } }, { normalizedGenres: { $size: 0 } } ] },
      { projection: { _id: 1, artists: 1, artistList: 1 } }
    ).limit(Number(limit));

    const targets = await cursor.toArray();
    if (targets.length === 0) return res.json({ ok: true, processed: 0, updated: 0, message: 'Nothing to backfill' });

    // Build a set of artist names to look up
    const allNames = new Set();
    for (const ev of targets) {
      const names = Array.isArray(ev.artists)
        ? ev.artists.map(a => (typeof a === 'string' ? a : a?.name)).filter(Boolean)
        : Array.isArray(ev.artistList) ? ev.artistList : [];
      names.forEach(n => allNames.add(normName(n)));
    }

    // Fetch matching artistGenres docs
    const nameList = Array.from(allNames).filter(Boolean);
  const agDocs = await agCol.find({ $or: [ { nameNormalized: { $in: nameList } }, { name: { $in: nameList } } ] }).project({ nameNormalized: 1, normalizedGenres: 1, genresNormalized: 1, genres: 1, name: 1 }).toArray();
    const agMap = new Map();
    for (const d of agDocs) {
      const key1 = d.nameNormalized || normName(d.name);
      if (key1) agMap.set(key1, d);
      const key2 = d.name && normName(d.name);
      if (key2) agMap.set(key2, d);
    }

    let processed = 0, updated = 0;
    const bulk = [];

    for (const ev of targets) {
      processed++;
      const names = Array.isArray(ev.artists)
        ? ev.artists.map(a => (typeof a === 'string' ? a : a?.name)).filter(Boolean)
        : Array.isArray(ev.artistList) ? ev.artistList : [];
      const found = new Set();
      for (const n of names) {
        const key = normName(n);
        const doc = agMap.get(key);
        if (!doc) continue;
        const genres = doc.normalizedGenres || doc.genresNormalized || doc.genres || [];
        for (const g of (genres || [])) {
          if (g) found.add(typeof g === 'string' ? g : String(g));
        }
      }
      const ng = Array.from(found);
      if (ng.length === 0) continue;
      if (!dryRun) {
        bulk.push({ updateOne: { filter: { _id: ev._id }, update: { $set: { normalizedGenres: ng, 'meta.ngBackfillAt': new Date(), 'meta.ngBackfillSrc': 'artistGenres' } } } });
      }
    }

    if (!dryRun && bulk.length > 0) {
      const r = await eventsCol.bulkWrite(bulk, { ordered: false });
      updated = (r.modifiedCount || 0) + (r.upsertedCount || 0);
    }

    return res.json({ ok: true, processed, updated, lookedUpArtists: nameList.length });
  } catch (e) {
    return res.status(500).json({ ok: false, error: e.message });
  }
}
