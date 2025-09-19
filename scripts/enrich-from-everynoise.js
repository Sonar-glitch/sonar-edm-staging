#!/usr/bin/env node
/*
  Enrich artistGenres from EveryNoise.
  - Looks up an artist on EveryNoise
  - Extracts Spotify artist ID (if available) and genre tags from related/genre pages
  - Maps to normalizedGenres (lowercased, deduped)
  - Upserts into `artistGenres`
  Usage:
    node scripts/enrich-from-everynoise.js "Holy Priest" [--backfill-events]
*/

const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });
const { MongoClient, ObjectId } = require('mongodb');
// Use Node 18+/20+ global fetch if available, otherwise fallback to node-fetch dynamically
const fetch = global.fetch ? global.fetch.bind(global) : (...args) => import('node-fetch').then(({ default: f }) => f(...args));
const cheerio = require('cheerio');

const args = process.argv.slice(2);
if (!args.length) {
  console.error('Usage: node scripts/enrich-from-everynoise.js "<artist name>" [--backfill-events]');
  process.exit(1);
}
const artistName = args.find(a => !a.startsWith('--'));
const backfill = args.includes('--backfill-events');

const MONGODB_URI = process.env.MONGODB_URI;
const DB_NAME = process.env.MONGODB_DB || 'sonar';

if (!MONGODB_URI) {
  console.error('Missing MONGODB_URI in environment.');
  process.exit(1);
}

function toKey(s) { return String(s || '').trim().toLowerCase(); }

async function fetchEveryNoise(artist) {
  const q = encodeURIComponent(artist);
  const url = `https://everynoise.com/lookup.cgi?who=${q}`;
  const res = await fetch(url, { headers: { 'User-Agent': 'sonar-enrichment/1.0' } });
  if (!res.ok) throw new Error(`EveryNoise lookup failed: ${res.status}`);
  const html = await res.text();
  const $ = cheerio.load(html);
  // Basic parse: look for text after the artist name header
  // Example snippet: "Holy Priest Related artists in: classic hardstyle, euphoric hardstyle, ... [ⓘ]"
  const bodyText = $('body').text();
  let genres = [];
  const inIdx = bodyText.indexOf('Related artists in:');
  if (inIdx !== -1) {
    const after = bodyText.substring(inIdx + 'Related artists in:'.length);
    // split until the info icon or new line
    const cut = after.split('ⓘ')[0] || after;
    const parts = cut.split(',').map(s => toKey(s.replace(/\[.*?\]/g,'').replace(/https?:\S+/g,'').replace(/\s+/g,' ').trim())).filter(Boolean);
    genres = parts.map(p => p.replace(/^and\s+/,'').trim());
  }
  // Try to extract artist profile id link
  let spotifyId = null;
  const infoLink = $('a[href*="artistprofile.cgi?id="]').attr('href');
  if (infoLink) {
    const m = infoLink.match(/id=([a-zA-Z0-9]+)$/);
    if (m) spotifyId = m[1];
  }
  return { genres: Array.from(new Set(genres)), spotifyId };
}

(async () => {
  const client = new MongoClient(MONGODB_URI, { useNewUrlParser: true, useUnifiedTopology: true });
  try {
    const { genres, spotifyId } = await fetchEveryNoise(artistName);
    console.log('EveryNoise:', { genres, spotifyId });

    await client.connect();
    const db = client.db(DB_NAME);
    const artists = db.collection('artistGenres');
    const events = db.collection('events_unified');

    // Find or create artist doc
    const orClauses = [
      { name: new RegExp(`^${artistName}$`, 'i') },
      { originalName: new RegExp(`^${artistName}$`, 'i') },
      { artistName: new RegExp(`^${artistName}$`, 'i') },
    ];
    let doc = await artists.findOne({ $or: orClauses });

    const normalizedGenres = genres;
    const update = {
      $set: {
        name: doc?.name || artistName,
        originalName: doc?.originalName || artistName,
        normalizedGenres,
        ...(spotifyId ? { spotifyId } : {}),
        updatedAt: new Date(),
      }
    };
    if (!doc) {
      const ins = await artists.insertOne({ name: artistName, originalName: artistName, normalizedGenres, ...(spotifyId ? { spotifyId } : {}), createdAt: new Date(), updatedAt: new Date() });
      doc = { _id: ins.insertedId, name: artistName };
      console.log('Inserted artistGenres doc', String(doc._id));
    } else {
      await artists.updateOne({ _id: doc._id }, update);
      console.log('Updated artistGenres doc', String(doc._id));
    }

    if (backfill && normalizedGenres.length) {
          const cursor = events.find({
            $and: [
              {
                $or: [
                  { 'artists.name': new RegExp(artistName, 'i') },
                  { 'artistList': { $elemMatch: { $regex: new RegExp(artistName, 'i') } } }
                ]
              },
              {
                $or: [
                  { normalizedGenres: { $exists: false } },
                  { normalizedGenres: { $size: 0 } }
                ]
              }
            ]
          }, { projection: { _id: 1, name: 1, normalizedGenres: 1 } });
      let n=0;
      while (await cursor.hasNext()) {
        const e = await cursor.next();
        await events.updateOne({ _id: e._id }, { $set: { normalizedGenres } });
        n++;
      }
      console.log(`Backfilled ${n} events with normalizedGenres for ${artistName}`);
    }
  } catch (e) {
    console.error('ERROR:', e.message || e);
    process.exitCode = 1;
  } finally {
    try { await client.close(); } catch {}
  }
})();
