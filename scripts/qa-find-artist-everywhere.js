#!/usr/bin/env node
/*
  Search all collections for references to an artist by name.
  Usage: node qa-find-artist-everywhere.js "Artist Name"
*/

const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });
const { MongoClient } = require('mongodb');

const MONGODB_URI = process.env.MONGODB_URI;
const DB_NAME = process.env.MONGODB_DB || 'sonar';

const NAME = process.argv[2];
if (!NAME) {
  console.error('Usage: node qa-find-artist-everywhere.js "Artist Name"');
  process.exit(1);
}

const rx = new RegExp(NAME.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');

(async () => {
  const client = new MongoClient(MONGODB_URI, { useNewUrlParser: true, useUnifiedTopology: true });
  try {
    await client.connect();
    const db = client.db(DB_NAME);
    const cols = await db.listCollections().toArray();
    const results = [];

    const patterns = [
      { field: 'name', query: { name: { $regex: rx } } },
      { field: 'artist', query: { artist: { $regex: rx } } },
      { field: 'artistName', query: { artistName: { $regex: rx } } },
      { field: 'artists[]', query: { artists: { $elemMatch: { $regex: rx } } } },
      { field: 'artists.name', query: { 'artists.name': { $regex: rx } } },
      { field: 'artistList[]', query: { artistList: { $elemMatch: { $regex: rx } } } },
      { field: 'artistList.name', query: { 'artistList.name': { $regex: rx } } },
      { field: 'venue.name', query: { 'venue.name': { $regex: rx } } },
      { field: 'musicApiData.artist', query: { 'musicApiData.artist': { $regex: rx } } }
    ];

    for (const c of cols) {
      const col = db.collection(c.name);
      let hit = 0;
      for (const p of patterns) {
        try {
          const n = await col.countDocuments(p.query);
          if (n > 0) {
            hit += n;
          }
        } catch {}
      }
      if (hit > 0) {
        const sample = await col.find({ $or: patterns.map(p => p.query) }).project({ _id: 1, name: 1, artists: 1, artistList: 1, artist: 1, artistName: 1, source: 1, type: 1 }).limit(5).toArray();
        results.push({ collection: c.name, hits: hit, sample });
      }
    }

    console.log(JSON.stringify({ artist: NAME, results }, null, 2));
  } catch (e) {
    console.error('ERROR:', e.message || e);
    process.exitCode = 1;
  } finally {
    try { await client.close(); } catch {}
  }
})();
