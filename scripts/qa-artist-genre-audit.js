#!/usr/bin/env node
/*
  QA script: Audit artist genre collection for missing/misnamed entries.
  Usage: node qa-artist-genre-audit.js [artistName]
*/

const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });
const { MongoClient } = require('mongodb');

const MONGODB_URI = process.env.MONGODB_URI;
const DB_NAME = process.env.MONGODB_DB || 'sonar';
const COLLECTION_CANDIDATES = ['artist_genres', 'artistGenres'];

const artistName = process.argv[2] ? String(process.argv[2]).trim() : null;
if (!artistName) {
  console.error('Usage: node qa-artist-genre-audit.js [artistName]');
  process.exit(1);
}

(async () => {
  const client = new MongoClient(MONGODB_URI, { useNewUrlParser: true, useUnifiedTopology: true });
  try {
    await client.connect();
    const db = client.db(DB_NAME);
    let found = false;
    for (const coll of COLLECTION_CANDIDATES) {
      const col = db.collection(coll);
      const doc = await col.findOne({ $or: [
        { name: artistName },
        { name: { $regex: new RegExp('^' + artistName + '$', 'i') } },
        { artistName: artistName },
        { artistName: { $regex: new RegExp('^' + artistName + '$', 'i') } }
      ] });
      if (doc) {
        found = true;
        console.log(`Collection: ${coll}`);
        console.log(`Artist '${artistName}' found.`);
        console.log('Document ID:', doc._id);
        console.log('Source:', doc.source || 'n/a');
        console.log('Genres:', doc.genres || doc.normalizedGenres || doc.genre || []);
      }
    }
    if (!found) {
      console.log(`Artist '${artistName}' NOT FOUND in ${COLLECTION_CANDIDATES.join(' or ')}.`);
    }
  } catch (e) {
    console.error('ERROR:', e.message || e);
    process.exitCode = 1;
  } finally {
    try { await client.close(); } catch {}
  }
})();
