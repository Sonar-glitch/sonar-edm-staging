import { getServerSession } from 'next-auth/next';
import { authOptions } from '../auth/[...nextauth]';
import { isAdmin } from '../../../lib/admin';
import { connectToDatabase as sharedConnect } from '../../../lib/mongodb';

const DB_NAME = process.env.MONGODB_DB || 'sonar';

// Simple genre -> audio baseline map. Values in [0,1].
const GENRE_AUDIO_BASELINES = [
  { re: /house|tech house|deep house/i, a: { energy: 0.65, danceability: 0.8, valence: 0.55 } },
  { re: /techno|hard techno/i, a: { energy: 0.85, danceability: 0.65, valence: 0.35 } },
  { re: /trance|psytrance/i, a: { energy: 0.8, danceability: 0.65, valence: 0.5 } },
  { re: /dubstep|bass|dnb|drum/i, a: { energy: 0.9, danceability: 0.6, valence: 0.3 } },
  { re: /progressive/i, a: { energy: 0.7, danceability: 0.7, valence: 0.6 } },
  { re: /electro/i, a: { energy: 0.8, danceability: 0.7, valence: 0.45 } },
  { re: /edm/i, a: { energy: 0.75, danceability: 0.75, valence: 0.55 } },
];

function mergeAudioFromGenres(genres) {
  const gs = Array.isArray(genres) ? genres.map(g => String(g).toLowerCase()) : [];
  if (!gs.length) return null;
  const hits = GENRE_AUDIO_BASELINES.filter(m => gs.some(g => m.re.test(g)));
  if (!hits.length) return { energy: 0.7, danceability: 0.7, valence: 0.5 };
  const sum = hits.reduce((acc, m) => ({
    energy: acc.energy + m.a.energy,
    danceability: acc.danceability + m.a.danceability,
    valence: acc.valence + m.a.valence,
  }), { energy: 0, danceability: 0, valence: 0 });
  const n = hits.length;
  return { energy: +(sum.energy/n).toFixed(2), danceability: +(sum.danceability/n).toFixed(2), valence: +(sum.valence/n).toFixed(2) };
}

function upcomingMatchExpr(now) {
  const startOfTodayUtc = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  return { $or: [ { startUtc: { $gte: now } }, { date: { $gte: startOfTodayUtc } }, { startLocal: { $gte: now } } ] };
}

export default async function handler(req, res) {
  try {
    const session = await getServerSession(req, res, authOptions);
    if (!(await isAdmin(session))) return res.status(403).json({ ok: false, error: 'Forbidden' });

    const { client } = await sharedConnect();
    const db = client.db(DB_NAME);
    const eventsCol = db.collection('events_unified');

    const q = req.method === 'GET' ? (req.query || {}) : (req.body || {});
    const source = q.source ? String(q.source).toLowerCase() : null;
    const limit = Math.max(0, parseInt(q.limit ?? '1000', 10) || 1000);
    const overwrite = String(q.overwrite) === 'true';

    const now = new Date();
    const match = { ...upcomingMatchExpr(now) };
    if (source) match.source = source;
    match.normalizedGenres = { $exists: true, $ne: [] };
    if (!overwrite) {
      match['$or'] = [
        { 'musicApiData.audioProfile': { $exists: false } },
        { 'musicApiData.audioProfile': { $eq: {} } },
      ];
    }

    const cur = eventsCol.find(match).project({ _id:1, normalizedGenres:1 });
    if (limit) cur.limit(limit);

    let scanned = 0, updated = 0;
    const ops = [];
    while (await cur.hasNext()) {
      const d = await cur.next();
      scanned++;
      const ap = mergeAudioFromGenres(d.normalizedGenres);
      if (!ap) continue;
      ops.push({ updateOne: { filter: { _id: d._id }, update: { $set: { 'musicApiData.audioProfile': ap, 'musicApiData.audioProfileProvenance': 'baseline_from_genres', updatedAt: new Date() } } } });
    }

    if (ops.length) {
      const r = await eventsCol.bulkWrite(ops, { ordered: false });
      updated = r.modifiedCount + r.upsertedCount;
    }

    return res.status(200).json({ ok: true, scanned, updated, source, limit, overwrite });
  } catch (e) {
    return res.status(500).json({ ok: false, error: String(e?.message || e) });
  }
}
