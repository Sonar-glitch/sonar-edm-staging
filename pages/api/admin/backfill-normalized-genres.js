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

    // Build sets of raw and normalized artist names to look up
    const allNamesRaw = new Set();
    const allNamesNorm = new Set();
    for (const ev of targets) {
      const names = Array.isArray(ev.artists)
        ? ev.artists.map(a => (typeof a === 'string' ? a : a?.name)).filter(Boolean)
        : Array.isArray(ev.artistList) ? ev.artistList : [];
      for (const n of names) {
        const raw = (n || '').toString().trim();
        if (!raw) continue;
        allNamesRaw.add(raw);
        allNamesNorm.add(normName(raw));
      }
    }

    // Fetch matching artistGenres docs using BOTH raw and normalized keys
    const nameListRaw = Array.from(allNamesRaw).filter(Boolean);
    const nameListNorm = Array.from(allNamesNorm).filter(Boolean);
    const agDocs = await agCol
      .find({ $or: [ { nameNormalized: { $in: nameListNorm } }, { name: { $in: nameListRaw } } ] })
      .project({ nameNormalized: 1, normalizedGenres: 1, genresNormalized: 1, genres: 1, name: 1 })
      .toArray();
    const agMap = new Map();
    const agRawSet = new Set();
    const agNormSet = new Set();
    for (const d of agDocs) {
      const keyNorm = d.nameNormalized || (d.name && normName(d.name));
      const keyRaw = d.name && d.name.toString().trim();
      if (keyNorm) { agMap.set(keyNorm, d); agNormSet.add(keyNorm); }
      if (keyRaw) { agMap.set(keyRaw, d); agRawSet.add(keyRaw); }
    }

  let processed = 0, updated = 0;
  let eventsWithMatch = 0, eventsNoMatch = 0;
  const distinctGenresAdded = new Set();
  const sampleNoMatchEvents = [];
    const bulk = [];

    for (const ev of targets) {
      processed++;
      const names = Array.isArray(ev.artists)
        ? ev.artists.map(a => (typeof a === 'string' ? a : a?.name)).filter(Boolean)
        : Array.isArray(ev.artistList) ? ev.artistList : [];
      const found = new Set();
      for (const n of names) {
        const keyNorm = normName(n);
        const keyRaw = (n || '').toString().trim();
        const doc = agMap.get(keyNorm) || agMap.get(keyRaw);
        if (!doc) continue;
        const genres = doc.normalizedGenres || doc.genresNormalized || doc.genres || [];
        for (const g of (genres || [])) {
          if (g) found.add(typeof g === 'string' ? g : String(g));
        }
      }
      const ng = Array.from(found);
      if (ng.length === 0) {
        eventsNoMatch++;
        if (sampleNoMatchEvents.length < 10) {
          sampleNoMatchEvents.push({ id: ev._id, artists: names.slice(0, 5) });
        }
        continue;
      }
      eventsWithMatch++;
      for (const g of ng) distinctGenresAdded.add(g);
      if (!dryRun) {
        bulk.push({ updateOne: { filter: { _id: ev._id }, update: { $set: { normalizedGenres: ng, 'meta.ngBackfillAt': new Date(), 'meta.ngBackfillSrc': 'artistGenres' } } } });
      }
    }

    if (!dryRun && bulk.length > 0) {
      const r = await eventsCol.bulkWrite(bulk, { ordered: false });
      updated = (r.modifiedCount || 0) + (r.upsertedCount || 0);
    }

    // Artist coverage stats
    const matchedRawCount = nameListRaw.filter(n => agRawSet.has((n || '').toString().trim())).length;
    const matchedNormCount = nameListNorm.filter(n => agNormSet.has(n)).length;
    const unmatchedRawSample = nameListRaw.filter(n => !agRawSet.has((n || '').toString().trim())).slice(0, 25);
    const unmatchedNormSample = nameListNorm.filter(n => !agNormSet.has(n)).slice(0, 25);

    return res.json({
      ok: true,
      dryRun: Boolean(dryRun),
      events: {
        candidates: targets.length,
        processed,
        updated,
        withMatch: eventsWithMatch,
        noMatch: eventsNoMatch,
        distinctGenresAdded: distinctGenresAdded.size,
        sampleNoMatchEvents,
      },
      artists: {
        uniqueRaw: nameListRaw.length,
        uniqueNormalized: nameListNorm.length,
        agDocs: agDocs.length,
        matchedByRaw: matchedRawCount,
        matchedByNormalized: matchedNormCount,
        coverageRawPct: nameListRaw.length ? Math.round((matchedRawCount / nameListRaw.length) * 1000) / 10 : 0,
        coverageNormalizedPct: nameListNorm.length ? Math.round((matchedNormCount / nameListNorm.length) * 1000) / 10 : 0,
        unmatchedSamples: { raw: unmatchedRawSample, normalized: unmatchedNormSample },
      },
    });
  } catch (e) {
    return res.status(500).json({ ok: false, error: e.message });
  }
}
