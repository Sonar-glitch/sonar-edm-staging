#!/usr/bin/env node
/*
  Inspect a single event by URL, sourceId, or title + city.
  Prints artists, artistList, normalizedGenres, and key metadata.

  Usage examples:
    node scripts/inspect-event.js --url "https://www.ticketweb.ca/event/mathame-dprtmnt-tickets/13891774"
    node scripts/inspect-event.js --id 13891774 --source ticketweb
    node scripts/inspect-event.js --title "Mathame" --city "Toronto"
*/

const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });
const { MongoClient } = require('mongodb');

// Tiny argv parser to avoid external deps
const args = (() => {
  const out = {};
  const a = process.argv.slice(2);
  for (let i = 0; i < a.length; i++) {
    const t = a[i];
    if (t.startsWith('--')) {
      const key = t.replace(/^--/, '');
      const next = a[i + 1];
      if (!next || next.startsWith('--')) out[key] = true; else { out[key] = next; i++; }
    }
  }
  return out;
})();

const MONGODB_URI = process.env.MONGODB_URI;
const DB_NAME = process.env.MONGODB_DB || 'sonar';

if (!MONGODB_URI) {
  console.error('Missing MONGODB_URI in environment.');
  process.exit(1);
}

function namesFrom(e){
  if (Array.isArray(e.artists) && e.artists.length) return e.artists.map(a => a && a.name).filter(Boolean);
  if (Array.isArray(e.artistList) && e.artistList.length) return e.artistList.filter(Boolean);
  return [];
}

(async () => {
  const client = new MongoClient(MONGODB_URI, { useNewUrlParser: true, useUnifiedTopology: true });
  try {
    await client.connect();
    const db = client.db(DB_NAME);
    const events = db.collection('events_unified');

    const q = [];
    if (args.url) q.push({ url: String(args.url) });
    if (args.id) q.push({ sourceId: String(args.id) });
    if (args.id) q.push({ 'externalIds.ticketweb': String(args.id) }, { 'externalIds.ticketmaster': String(args.id) });
    if (args.title && args.city) q.push({ title: new RegExp(args.title, 'i'), 'venue.city': new RegExp(args.city, 'i') });

    let doc = null;
    for (const cond of q) {
      doc = await events.findOne(cond, { projection: {
        title: 1, source: 1, url: 1, sourceId: 1, externalIds: 1,
        venue: 1, city: 1, startUtc: 1, startLocal: 1,
        artists: 1, artistList: 1, normalizedGenres: 1,
        contributors: 1, musicApiData: 1, soundProfile: 1,
        createdAt: 1, updatedAt: 1
      }});
      if (doc) break;
    }

    if (!doc) {
      console.log('Event not found with provided arguments. Trying fuzzy search...');
      const fuzzy = await events.find({ title: new RegExp(args.title || '', 'i'), 'venue.city': new RegExp(args.city || '', 'i') })
        .project({ title: 1, source: 1, url: 1, sourceId: 1, externalIds: 1, venue: 1, normalizedGenres: 1, artists: 1, artistList: 1 })
        .limit(5)
        .toArray();
      console.log(JSON.stringify({ candidates: fuzzy }, null, 2));
      return;
    }

    const names = namesFrom(doc);
    const ap = (doc.musicApiData && doc.musicApiData.audioProfile) || {};
    const sp = doc.soundProfile || {};

    console.log(JSON.stringify({
      _id: String(doc._id),
      title: doc.title,
      source: doc.source,
      url: doc.url,
      sourceId: doc.sourceId,
      externalIds: doc.externalIds || {},
      city: (doc.venue && doc.venue.city) || doc.city || null,
      venue: doc.venue || null,
      names,
      artistObjs: Array.isArray(doc.artists) ? doc.artists : [],
      artistList: Array.isArray(doc.artistList) ? doc.artistList : [],
      normalizedGenres: Array.isArray(doc.normalizedGenres) ? doc.normalizedGenres : [],
      contributors: Array.isArray(doc.contributors) ? doc.contributors : [],
      hasAudioProfile: !!(Object.keys(ap).length || Object.keys(sp).length),
      createdAt: doc.createdAt || null,
      updatedAt: doc.updatedAt || null
    }, null, 2));
  } catch (e) {
    console.error('ERROR:', e.message || e);
    process.exitCode = 1;
  } finally {
    try { await client.close(); } catch {}
  }
})();
