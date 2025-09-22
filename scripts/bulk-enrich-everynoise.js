#!/usr/bin/env node
/*
  Bulk EveryNoise enrichment for artists missing genres.
  - Scope: upcoming events only (to maximize immediate impact)
  - Sources: filter via --source=ticketmaster|edmtrain|all (default: ticketmaster)
  - Limit: --limit=N artists to process (default: 200)
  - Rate limit: sleep between requests to be gentle on EveryNoise
*/

const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });
const { MongoClient } = require('mongodb');

const fetch = global.fetch ? global.fetch.bind(global) : (...args) => import('node-fetch').then(({ default: f }) => f(...args));

const args = process.argv.slice(2);
const getArg = (k, d) => {
  const p = args.find(a => a.startsWith(`--${k}=`));
  if (!p) return d;
  const v = p.split('=')[1];
  return v === undefined ? d : v;
};

const sourceFilter = (getArg('source', 'ticketmaster') || 'ticketmaster').toLowerCase();
const limit = Math.max(1, Math.min(2000, Number(getArg('limit', '200'))));
const sleepMs = Math.max(100, Math.min(5000, Number(getArg('sleep', '300'))));

const MONGODB_URI = process.env.MONGODB_URI;
const DB_NAME = process.env.MONGODB_DB || 'sonar';

if (!MONGODB_URI) {
  console.error('Missing MONGODB_URI in environment.');
  process.exit(1);
}

function upcomingMatchExpr(now) {
  const startOfTodayUtc = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  return {
    $or: [
      { startUtc: { $gte: now } },
      { date: { $gte: startOfTodayUtc } },
      { startLocal: { $gte: now } }
    ]
  };
}

function toKey(s) { return String(s || '').trim().toLowerCase(); }

async function fetchEveryNoiseProfile(artistName) {
  const url = `https://everynoise.com/artistprofile.cgi?who=${encodeURIComponent(artistName)}`;
  const headers = { 'User-Agent': 'sonar-bulk-enrich/1.0 (+https://sonar)' };
  const res = await fetch(url, { headers });
  if (!res.ok) throw new Error(`EN ${res.status}`);
  const html = await res.text();
  const genreLinkRe = /<a[^>]+href=["'](?:https?:\/\/)?(?:www\.)?everynoise\.com\/genre\/["']?([^"'>]+)["'][^>]*>([^<]+)<\/a>/gi;
  const genres = new Set();
  let m;
  while ((m = genreLinkRe.exec(html))) {
    const g = toKey(m[2]);
    if (g) genres.add(g);
  }
  let spotifyId = null;
  const spRe = /https?:\/\/open\.spotify\.com\/artist\/([A-Za-z0-9]+)\b/;
  const sm = html.match(spRe);
  if (sm && sm[1]) spotifyId = sm[1];
  return { genres: Array.from(genres), spotifyId };
}

async function fetchEveryNoiseLookup(artistName) {
  const url = `https://everynoise.com/lookup.cgi?who=${encodeURIComponent(artistName)}`;
  const headers = { 'User-Agent': 'sonar-bulk-enrich/1.0 (+https://sonar)' };
  const res = await fetch(url, { headers });
  if (!res.ok) throw new Error(`EN-lookup ${res.status}`);
  const html = await res.text();
  const bodyText = html.replace(/<[^>]+>/g,' ');
  const idx = bodyText.indexOf('Related artists in:');
  let genres = [];
  if (idx !== -1) {
    const after = bodyText.substring(idx + 'Related artists in:'.length);
    const cut = after.split('ⓘ')[0] || after;
    const parts = cut.split(',').map(s => toKey(s.replace(/\[.*?\]/g,'').replace(/https?:\S+/g,'').replace(/\s+/g,' ').trim())).filter(Boolean);
    genres = parts.map(p => p.replace(/^and\s+/, '').trim());
  }
  // try to extract id in info link
  let spotifyId = null;
  const m = html.match(/artistprofile\.cgi\?id=([A-Za-z0-9]+)/);
  if (m) spotifyId = m[1];
  return { genres: Array.from(new Set(genres)), spotifyId };
}

async function getSpotifyToken() {
  const cid = process.env.SPOTIFY_CLIENT_ID;
  const sec = process.env.SPOTIFY_CLIENT_SECRET;
  if (!cid || !sec) return null;
  const params = new URLSearchParams();
  params.append('grant_type','client_credentials');
  const res = await fetch('https://accounts.spotify.com/api/token', {
    method: 'POST',
    headers: {
      'Authorization': 'Basic ' + Buffer.from(`${cid}:${sec}`).toString('base64'),
      'Content-Type': 'application/x-www-form-urlencoded'
    },
    body: params
  });
  if (!res.ok) return null;
  const j = await res.json().catch(()=>null);
  return j?.access_token || null;
}

async function fetchSpotifyGenresByName(name, token) {
  if (!token) return { genres: [], spotifyId: null };
  const q = encodeURIComponent(name);
  const sres = await fetch(`https://api.spotify.com/v1/search?type=artist&limit=1&q=${q}`, { headers: { Authorization: `Bearer ${token}` } });
  if (!sres.ok) return { genres: [], spotifyId: null };
  const sj = await sres.json().catch(()=>null);
  const item = sj?.artists?.items?.[0];
  if (!item) return { genres: [], spotifyId: null };
  const ares = await fetch(`https://api.spotify.com/v1/artists/${item.id}`, { headers: { Authorization: `Bearer ${token}` } });
  if (!ares.ok) return { genres: [], spotifyId: item.id };
  const aj = await ares.json().catch(()=>null);
  const genres = Array.isArray(aj?.genres) ? aj.genres.map(toKey) : [];
  return { genres: Array.from(new Set(genres)), spotifyId: item.id };
}

async function main() {
  const client = new MongoClient(MONGODB_URI, { useNewUrlParser: true, useUnifiedTopology: true });
  let processed = 0, updated = 0, created = 0, skipped = 0, errors = 0;
  try {
    await client.connect();
    const db = client.db(DB_NAME);
    const eventsCol = db.collection('events_unified');
    const artistGenresCol = db.collection('artistGenres');

    const now = new Date();
    const pipeline = [
      { $match: upcomingMatchExpr(now) },
      ...(sourceFilter === 'all' ? [] : [{ $match: { source: new RegExp(`^${sourceFilter}$`, 'i') } }]),
      { $project: { source: 1, artists: { $ifNull: ['$artists', []] }, artistList: { $ifNull: ['$artistList', []] } } },
      { $project: {
          source: 1,
          names: {
            $cond: [
              { $gt: [ { $size: '$artists' }, 0 ] },
              { $map: { input: '$artists', as: 'a', in: { $ifNull: ['$$a.name', ''] } } },
              '$artistList'
            ]
          }
        }
      },
      { $unwind: '$names' },
      { $project: { source: 1, name: { $toString: '$names' } } },
      { $project: { source: 1, name: { $trim: { input: '$name' } }, key: { $toLower: { $trim: { input: '$name' } } } } },
      { $match: { key: { $ne: '' } } },
      { $group: { _id: { source: '$source', key: '$key' }, name: { $first: '$name' } } },
      { $lookup: {
          from: 'artistGenres',
          let: { k: '$_id.key' },
          pipeline: [
            { $match: { $expr: { $or: [
              { $eq: [ { $toLower: { $ifNull: ['$name', '' ] } }, '$$k' ] },
              { $eq: [ { $toLower: { $ifNull: ['$originalName', '' ] } }, '$$k' ] },
              { $eq: [ { $toLower: { $ifNull: ['$artistName', '' ] } }, '$$k' ] }
            ] } } },
            { $project: { _id: 1, genres: 1, normalizedGenres: 1 } }
          ],
          as: 'ag'
        }
      },
      { $addFields: { agdoc: { $arrayElemAt: ['$ag', 0] } } },
      { $addFields: {
          missing: { $and: [
            { $lte: [ { $size: { $ifNull: ['$agdoc.genres', []] } }, 0 ] },
            { $lte: [ { $size: { $ifNull: ['$agdoc.normalizedGenres', []] } }, 0 ] }
          ] }
        }
      },
      { $match: { missing: true } },
      { $limit: limit }
    ];

  const candidates = await eventsCol.aggregate(pipeline).toArray();
    console.log(`Candidates: ${candidates.length} (source=${sourceFilter}, limit=${limit})`);

  const spotifyToken = await getSpotifyToken();

    for (const c of candidates) {
      if (processed >= limit) break;
      processed++;
      const name = c.name;
      try {
        let src = null;
        let genres = [];
        let spotifyId = null;
        // 1) EveryNoise profile page
        try {
          const r1 = await fetchEveryNoiseProfile(name);
          if (r1.genres?.length) { genres = r1.genres; spotifyId = r1.spotifyId || spotifyId; src = 'everynoise'; }
        } catch {}
        // 2) EveryNoise lookup if still empty
        if (genres.length === 0) {
          try {
            const r2 = await fetchEveryNoiseLookup(name);
            if (r2.genres?.length) { genres = r2.genres; spotifyId = r2.spotifyId || spotifyId; src = 'everynoise'; }
          } catch {}
        }
        // 3) Spotify fallback
        if (genres.length === 0 && spotifyToken) {
          try {
            const r3 = await fetchSpotifyGenresByName(name, spotifyToken);
            if (r3.genres?.length) { genres = r3.genres; spotifyId = r3.spotifyId || spotifyId; src = 'spotify'; }
          } catch {}
        }
        const unique = Array.from(new Set((genres || []).map(toKey))).filter(Boolean);
        if (unique.length === 0) { skipped++; await new Promise(r=>setTimeout(r, sleepMs)); continue; }
        const regex = new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i');
        const found = await artistGenresCol.findOne({ $or: [ { artistName: regex }, { name: regex }, { originalName: regex } ] });
        if (found) {
          const existing = Array.isArray(found.genres) ? found.genres.map(toKey) : [];
          const merged = Array.from(new Set([...existing, ...unique]));
          const set = { genres: merged, normalizedGenres: merged, updatedAt: new Date(), source: src || 'everynoise' };
          if (!found.spotifyId && spotifyId) set.spotifyId = spotifyId;
          await artistGenresCol.updateOne({ _id: found._id }, { $set: set });
          updated++;
        } else {
          await artistGenresCol.insertOne({ artistName: name, originalName: name, name, genres: unique, normalizedGenres: unique, spotifyId: spotifyId || null, source: src || 'everynoise', createdAt: new Date(), updatedAt: new Date() });
          created++;
        }
      } catch (e) {
        errors++;
      }
      await new Promise(r=>setTimeout(r, sleepMs));
    }

    console.log(JSON.stringify({ ok: true, processed, updated, created, skipped, errors }, null, 2));
  } catch (e) {
    console.error('ERROR:', e.message || e);
    process.exitCode = 1;
  } finally {
    // eslint-disable-next-line no-empty
    try { await client.close(); } catch {}
  }
}

main();
