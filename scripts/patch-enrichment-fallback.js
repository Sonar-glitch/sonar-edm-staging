#!/usr/bin/env node
/*
  Patch script: Ensure fallback normalized genre assignment for events with generic/unknown genre or failed artist lookup.
  Usage: node patch-enrichment-fallback.js
*/

const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });
const { MongoClient } = require('mongodb');

const MONGODB_URI = process.env.MONGODB_URI;
const DB_NAME = process.env.MONGODB_DB || 'sonar';
const EVENTS_COLLECTION = 'events_unified';

const FALLBACK_GENRE = 'electronic dance';
const GENERIC_GENRES = ['dance/electronic', 'unknown', 'electronic', 'edm'];

(async () => {
  const client = new MongoClient(MONGODB_URI, { useNewUrlParser: true, useUnifiedTopology: true });
  try {
    await client.connect();
    const db = client.db(DB_NAME);
    const col = db.collection(EVENTS_COLLECTION);
    // Find events with generic/unknown genre and missing normalizedGenres
    const query = {
      $and: [
        { $or: [
          { genres: { $in: GENERIC_GENRES } },
          { genre: { $in: GENERIC_GENRES } }
        ] },
        { $or: [
          { normalizedGenres: { $exists: false } },
          { normalizedGenres: { $size: 0 } }
        ] }
      ]
    };
    const events = await col.find(query).toArray();
    if (!events.length) {
      console.log('No events found needing fallback enrichment.');
      return;
    }
    console.log(`Found ${events.length} events needing fallback enrichment.`);
    for (const event of events) {
      await col.updateOne(
        { _id: event._id },
        { $set: { normalizedGenres: [FALLBACK_GENRE], enrichmentNote: 'fallback applied: generic/unknown genre or artist lookup failed' } }
      );
      console.log(`Patched event: ${event.name} (${event._id})`);
    }
  } catch (e) {
    console.error('ERROR:', e.message || e);
    process.exitCode = 1;
  } finally {
    try { await client.close(); } catch {}
  }
})();
