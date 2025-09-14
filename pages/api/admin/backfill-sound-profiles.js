import { getServerSession } from 'next-auth/next';
import { authOptions } from '../auth/[...nextauth]';
import { isAdmin } from '../../../lib/admin';
const { MongoClient } = require('mongodb');

const MONGODB_URI = process.env.MONGODB_URI;
const DB_NAME = process.env.MONGODB_DB || 'sonar';

function normalizeGenres(tasteGenres, limit = 25) {
  const arr = Array.isArray(tasteGenres) ? tasteGenres : [];
  const mapped = arr
    .map(g => (g && typeof g === 'object' ? g : { genre: g }))
    .map(g => ({ genre: String(g.genre || g.name || '').toLowerCase(), count: g.count || 1 }))
    .filter(g => !!g.genre);
  // collapse duplicates by genre label
  const by = new Map();
  for (const g of mapped) by.set(g.genre, (by.get(g.genre) || 0) + (g.count || 1));
  return Array.from(by.entries()).map(([genre, count]) => ({ genre, count })).slice(0, limit);
}

function deriveTopGenres(profile, limit = 25) {
  const tasteGenres = Array.isArray(profile?.tasteProfile?.genres)
    ? profile.tasteProfile.genres
    : (Array.isArray(profile?.topGenres) ? profile.topGenres : []);
  return normalizeGenres(tasteGenres, limit);
}

function deriveAudio(profile) {
  const audio = profile?.tasteProfile?.audioProfile || profile?.audioFeatures || null;
  if (!audio) return {};
  return {
    energy: typeof audio.energy === 'number' ? audio.energy : 0,
    danceability: typeof audio.danceability === 'number' ? audio.danceability : 0,
    valence: typeof audio.valence === 'number' ? audio.valence : 0,
    acousticness: typeof audio.acousticness === 'number' ? audio.acousticness : 0,
    lastFetch: new Date()
  };
}

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

  const session = await getServerSession(req, res, authOptions);
  if (!(await isAdmin(session))) return res.status(403).json({ error: 'Forbidden' });

  if (!MONGODB_URI) return res.status(500).json({ error: 'MONGODB_URI missing' });

  const { limit = 0, dryRun = false } = req.body || {};
  const limitNum = Math.max(0, parseInt(limit || 0));

  const client = new MongoClient(MONGODB_URI);
  await client.connect();
  const db = client.db(DB_NAME);

  try {
    const cursor = db.collection('userProfiles')
      .find({}, { projection: { email:1, tasteProfile:1, spotifyData:1, topGenres:1 } });

    let n = 0, updated = 0;
    while (await cursor.hasNext()) {
      const p = await cursor.next();
      const email = (p?.email || '').toLowerCase();
      if (!email) continue;

      const topGenres = deriveTopGenres(p);
      const soundCharacteristics = deriveAudio(p);
      const approxTracks = (
        p?.spotifyData?.topTracksCount || p?.tracksAnalyzed || p?.trackCount || (topGenres?.length || 0)
      );

      const doc = {
        userId: email,
        email,
        profileBuiltAt: new Date(),
        expiresAt: new Date(Date.now() + 6 * 60 * 60 * 1000),
        sourceType: 'admin_backfill',
        tracksAnalyzed: approxTracks,
        trackCount: approxTracks,
        topGenres,
        soundCharacteristics,
        confidence: p?.tasteProfile?.confidence?.score ? (p.tasteProfile.confidence.score / 100) : 0.6
      };

      if (!dryRun) {
        const resu = await db.collection('user_sound_profiles').updateOne(
          { $or: [ { userId: email }, { email } ] },
          { $set: { ...doc }, $setOnInsert: { createdAt: new Date() } },
          { upsert: true }
        );
        if (resu.upsertedCount || resu.modifiedCount) updated++;
      }

      n++;
      if (limitNum && n >= limitNum) break;
    }

    return res.status(200).json({ ok: true, processed: n, updated, dryRun: !!dryRun });
  } catch (e) {
    console.error('backfill-sound-profiles error:', e);
    return res.status(500).json({ ok: false, error: e.message });
  } finally {
    await client.close();
  }
}
