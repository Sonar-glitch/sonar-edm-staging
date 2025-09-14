#!/usr/bin/env node
/**
 * Backfill user_sound_profiles from userProfiles.
 * - Creates/updates cache for each user with tasteProfile
 * - Sets createdAt only if missing; updates profileBuiltAt/expiresAt
 */
const { MongoClient } = require('mongodb');

const MONGODB_URI = process.env.MONGODB_URI;
const DB_NAME = process.env.MONGODB_DB || 'sonar';

function deriveTopGenres(profile, limit = 25) {
  const tasteGenres = Array.isArray(profile?.tasteProfile?.genres)
    ? profile.tasteProfile.genres
    : (Array.isArray(profile?.topGenres) ? profile.topGenres : []);
  const topGenres = Array.isArray(tasteGenres)
    ? tasteGenres.map(g => (g.genre ? g : ({ genre: g.name || g.genre, count: g.count || 1 }))).filter(g => !!g.genre)
    : [];
  return topGenres.slice(0, limit);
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

(async () => {
  if (!MONGODB_URI) {
    console.error('MONGODB_URI missing');
    process.exit(1);
  }
  const client = new MongoClient(MONGODB_URI);
  await client.connect();
  const db = client.db(DB_NAME);
  const cursor = db.collection('userProfiles').find({}, { projection: { email:1, tasteProfile:1, spotifyData:1, topGenres:1 } });
  let n = 0;
  while (await cursor.hasNext()) {
    const p = await cursor.next();
    const email = (p?.email || '').toLowerCase();
    if (!email) continue;
    const doc = {
      userId: email,
      email,
      profileBuiltAt: new Date(),
      expiresAt: new Date(Date.now() + 6 * 60 * 60 * 1000),
      sourceType: 'backfill_from_userProfiles',
      topGenres: deriveTopGenres(p),
      soundCharacteristics: deriveAudio(p),
      confidence: p?.tasteProfile?.confidence?.score ? (p.tasteProfile.confidence.score / 100) : 0.6
    };
    await db.collection('user_sound_profiles').updateOne(
      { $or: [ { userId: email }, { email } ] },
      { $set: { ...doc }, $setOnInsert: { createdAt: new Date() } },
      { upsert: true }
    );
    n++;
    if (n % 100 === 0) console.log(`Backfilled ${n} profiles...`);
  }
  console.log(`Done. Backfilled ${n} profiles.`);
  await client.close();
})().catch(e => { console.error(e); process.exit(1); });
