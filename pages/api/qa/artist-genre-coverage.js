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

    const { days = 60, limit = 0 } = req.method === 'POST' ? (req.body || {}) : (req.query || {});
    const now = new Date();
    const horizon = new Date(now.getTime() + Number(days) * 24 * 60 * 60 * 1000);

    const cursor = eventsCol.find(
      {
        $or: [ { startUtc: { $gte: now, $lte: horizon } }, { date: { $gte: now, $lte: horizon } }, { startLocal: { $gte: now, $lte: horizon } } ],
      },
      { projection: { _id: 1, artists: 1, artistList: 1 } }
    ).limit(Number(limit));

    const events = await cursor.toArray();
    const allNamesRaw = new Set();
    const allNamesNorm = new Set();
    const sampleArtistsPerEvent = [];

    for (const ev of events) {
      const names = Array.isArray(ev.artists)
        ? ev.artists.map(a => (typeof a === 'string' ? a : a?.name)).filter(Boolean)
        : Array.isArray(ev.artistList) ? ev.artistList : [];
      const raw = names.map(n => (n || '').toString().trim()).filter(Boolean);
      const norm = raw.map(normName).filter(Boolean);
      raw.forEach(n => allNamesRaw.add(n));
      norm.forEach(n => allNamesNorm.add(n));
      if (sampleArtistsPerEvent.length < 10) sampleArtistsPerEvent.push({ id: ev._id, artists: raw.slice(0, 5) });
    }

    const nameListRaw = Array.from(allNamesRaw);
    const nameListNorm = Array.from(allNamesNorm);

    const agDocs = await agCol
      .find({ $or: [ { nameNormalized: { $in: nameListNorm } }, { name: { $in: nameListRaw } } ] })
      .project({ name: 1, nameNormalized: 1, normalizedGenres: 1, genres: 1, genresNormalized: 1 })
      .toArray();

    const agRawSet = new Set(agDocs.map(d => (d.name || '').toString().trim()).filter(Boolean));
    const agNormSet = new Set(agDocs.map(d => d.nameNormalized || normName(d.name)).filter(Boolean));
    const hasGenres = (d) => {
      const g = Array.isArray(d.normalizedGenres) ? d.normalizedGenres : (Array.isArray(d.genresNormalized) ? d.genresNormalized : (Array.isArray(d.genres) ? d.genres : []));
      return Array.isArray(g) && g.length > 0;
    };
    const agRawWithGenres = new Set(agDocs.filter(hasGenres).map(d => (d.name || '').toString().trim()).filter(Boolean));
    const agNormWithGenres = new Set(agDocs.filter(hasGenres).map(d => d.nameNormalized || normName(d.name)).filter(Boolean));

  const matchedRaw = nameListRaw.filter(n => agRawSet.has(n));
  const matchedNorm = nameListNorm.filter(n => agNormSet.has(n));
  const matchedRawWithGenres = nameListRaw.filter(n => agRawWithGenres.has(n));
  const matchedNormWithGenres = nameListNorm.filter(n => agNormWithGenres.has(n));
  const unmatchedRaw = nameListRaw.filter(n => !agRawSet.has(n));
  const unmatchedNorm = nameListNorm.filter(n => !agNormSet.has(n));

    return res.json({
      ok: true,
      windowDays: Number(days),
      totals: {
        events: events.length,
        uniqueArtistsRaw: nameListRaw.length,
        uniqueArtistsNormalized: nameListNorm.length,
        artistGenreDocs: agDocs.length,
        coverageRawPct: nameListRaw.length ? Math.round((matchedRaw.length / nameListRaw.length) * 1000) / 10 : 0,
        coverageNormalizedPct: nameListNorm.length ? Math.round((matchedNorm.length / nameListNorm.length) * 1000) / 10 : 0,
        genreReadyRawPct: nameListRaw.length ? Math.round((matchedRawWithGenres.length / nameListRaw.length) * 1000) / 10 : 0,
        genreReadyNormalizedPct: nameListNorm.length ? Math.round((matchedNormWithGenres.length / nameListNorm.length) * 1000) / 10 : 0,
      },
      samples: {
        events: sampleArtistsPerEvent,
        unmatchedRaw: unmatchedRaw.slice(0, 50),
        unmatchedNormalized: unmatchedNorm.slice(0, 50),
      },
    });
  } catch (e) {
    return res.status(500).json({ ok: false, error: e.message });
  }
}
