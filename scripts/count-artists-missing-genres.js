#!/usr/bin/env node
/*
  Counts artist documents in `artistGenres` that have no genres.
  A document is considered missing genres when BOTH `genres` and `normalizedGenres`
  are empty or not present.
*/

const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });
const { MongoClient } = require('mongodb');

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
    const col = db.collection('artistGenres');

    const total = await col.estimatedDocumentCount().catch(() => col.countDocuments());

    const missingQuery = {
      $expr: {
        $and: [
          { $lte: [ { $size: { $ifNull: ['$genres', []] } }, 0 ] },
          { $lte: [ { $size: { $ifNull: ['$normalizedGenres', []] } }, 0 ] }
        ]
      }
    };

    const missing = await col.countDocuments(missingQuery);

    const withGenres = total - missing;
    const pctMissing = total ? Math.round((missing / total) * 100) : 0;

    console.log(JSON.stringify({ ok: true, total, missingNoGenres: missing, withGenres, pctMissing }, null, 2));
  } catch (e) {
    console.error('ERROR:', e.message || e);
    process.exitCode = 1;
  } finally {
    try { await client.close(); } catch {}
  }
})();
