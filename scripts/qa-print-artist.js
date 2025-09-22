#!/usr/bin/env node
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });
const { MongoClient } = require('mongodb');

const nameQuery = process.argv.slice(2).join(' ') || 'Holy Priest';
const MONGODB_URI = process.env.MONGODB_URI;
const DB_NAME = process.env.MONGODB_DB || 'sonar';

if (!MONGODB_URI) {
  console.error('Missing MONGODB_URI in environment.');
  process.exit(1);
}

(async () => {
  const client = new MongoClient(MONGODB_URI, { useNewUrlParser: true, useUnifiedTopology: true });
  try {
    await client.connect();
    const db = client.db(DB_NAME);
    const collNames = ['artistGenres', 'artist_genres'];
    for (const colName of collNames) {
      const col = db.collection(colName);
      const docs = await col.find({
        $or: [
          { name: { $regex: nameQuery, $options: 'i' } },
          { originalName: { $regex: nameQuery, $options: 'i' } },
          { artistName: { $regex: nameQuery, $options: 'i' } }
        ]
  }).project({ name:1, originalName:1, artistName:1, spotifyId:1, soundcloudUrl:1, normalizedGenres:1, genres:1, edmWeight:1, source:1, everynoiseUrl:1, createdAt:1, updatedAt:1 }).toArray();
      console.log(`\n=== ${colName}: ${docs.length} match(es) for "${nameQuery}" ===`);
      if (!docs.length) continue;
      for (const d of docs) {
        console.log({
          name: d.name || d.artistName || d.originalName,
          originalName: d.originalName || null,
          spotifyId: d.spotifyId || null,
          soundcloudUrl: d.soundcloudUrl || null,
          normalizedGenres: Array.isArray(d.normalizedGenres) ? d.normalizedGenres : [],
          genres: Array.isArray(d.genres) ? d.genres : [],
          edmWeight: typeof d.edmWeight === 'number' ? d.edmWeight : null,
          source: d.source || null,
          everynoiseUrl: d.everynoiseUrl || null,
          createdAt: d.createdAt || null,
          updatedAt: d.updatedAt || null
        });
      }
    }
  } catch (e) {
    console.error('ERROR:', e);
    process.exitCode = 1;
  } finally {
    try { await client.close(); } catch {}
  }
})();
