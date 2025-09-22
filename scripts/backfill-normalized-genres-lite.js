#!/usr/bin/env node
/*
  Backfill events.normalizedGenres from artistGenres for upcoming events.
  - Scope: upcoming events only (startUtc/date/startLocal >= today)
  - Source filter: --source=ticketmaster|edmtrain|all (default: all)
  - Limit: --limit=N events to process (default: 500)
  - Fallback: --fallback=1 applies ['electronic dance'] for Ticketmaster when no genres found
  - Dry-run: --dry=1 to preview without writing
*/

const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });
const { MongoClient } = require('mongodb');

const args = process.argv.slice(2);
const getArg = (k, d) => {
  const p = args.find(a => a.startsWith(`--${k}=`));
  if (!p) return d;
  const v = p.split('=')[1];
  return v === undefined ? d : v;
};

const sourceFilter = (getArg('source', 'all') || 'all').toLowerCase();
const limit = Math.max(1, Math.min(5000, Number(getArg('limit', '500'))));
const dryRun = ['1', 'true', 'yes'].includes(String(getArg('dry', '0')).toLowerCase());
const applyFallback = ['1', 'true', 'yes'].includes(String(getArg('fallback', '0')).toLowerCase());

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

const toKey = (s) => String(s || '').trim().toLowerCase();

async function main() {
  const client = new MongoClient(MONGODB_URI, { useNewUrlParser: true, useUnifiedTopology: true });
  let processed = 0, updated = 0, skippedNoArtists = 0, skippedNoGenres = 0, fallbackApplied = 0;
  try {
    await client.connect();
    const db = client.db(DB_NAME);
    const eventsCol = db.collection('events_unified');
    const artistGenresCol = db.collection('artistGenres');

    const now = new Date();
    const pipeline = [
      { $match: upcomingMatchExpr(now) },
      ...(sourceFilter === 'all' ? [] : [{ $match: { source: new RegExp(`^${sourceFilter}$`, 'i') } }]),
      { $project: {
          source: 1,
          artists: { $ifNull: ['$artists', []] },
          artistList: { $ifNull: ['$artistList', []] },
          normalizedGenres: { $ifNull: ['$normalizedGenres', []] }
        }
      },
      { $addFields: { ngCount: { $size: '$normalizedGenres' } } },
      { $match: { ngCount: { $lte: 0 } } },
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
      { $group: { _id: { source: '$source', /* event key removed since we need events; fetch later */ }, names: { $addToSet: '$name' } } },
      { $limit: limit }
    ];

    // The above grouping loses event IDs; instead fetch events directly (limit applied) and process one by one
    const cursor = eventsCol.find({
      ...upcomingMatchExpr(now),
      ...(sourceFilter === 'all' ? {} : { source: new RegExp(`^${sourceFilter}$`, 'i') }),
      $expr: { $lte: [ { $size: { $ifNull: ['$normalizedGenres', []] } }, 0 ] }
    }).project({ source: 1, artists: 1, artistList: 1 }).limit(limit);

    while (await cursor.hasNext()) {
      const ev = await cursor.next();
      processed++;
      const names = Array.isArray(ev?.artists) && ev.artists.length > 0
        ? ev.artists.map(a => a?.name).filter(Boolean)
        : (Array.isArray(ev?.artistList) ? ev.artistList : []);
      const uniqueNames = Array.from(new Set((names || []).map(s => String(s).trim()).filter(Boolean)));
      if (uniqueNames.length === 0) { skippedNoArtists++; continue; }

      const ors = uniqueNames.map(n => ({ $or: [
        { name: new RegExp(`^${n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i') },
        { artistName: new RegExp(`^${n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i') },
        { originalName: new RegExp(`^${n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i') }
      ] }));

      const agDocs = await artistGenresCol.find({ $or: ors }).project({ genres: 1, normalizedGenres: 1 }).toArray();
      const collected = [];
      for (const d of agDocs) {
        const g1 = Array.isArray(d.genres) ? d.genres : [];
        const g2 = Array.isArray(d.normalizedGenres) ? d.normalizedGenres : [];
        for (const g of [...g1, ...g2]) {
          const k = toKey(g);
          if (k) collected.push(k);
        }
      }
      let finalGenres = Array.from(new Set(collected));
      let usedFallback = false;
      if (finalGenres.length === 0 && applyFallback && /ticketmaster/i.test(String(ev.source || ''))) {
        finalGenres = ['electronic dance'];
        usedFallback = true;
      }
      if (finalGenres.length === 0) { skippedNoGenres++; continue; }

      if (!dryRun) {
        await eventsCol.updateOne({ _id: ev._id }, {
          $set: { normalizedGenres: finalGenres, 'meta.lastBackfillNormalizedGenresAt': new Date() }
        });
      }
      if (usedFallback) fallbackApplied++;
      updated++;
    }

    console.log(JSON.stringify({ ok: true, processed, updated, skippedNoArtists, skippedNoGenres, fallbackApplied, dryRun }, null, 2));
  } catch (e) {
    console.error('ERROR:', e && e.stack ? e.stack : (e?.message || e));
    process.exitCode = 1;
  } finally {
    try { await client.close(); } catch {}
  }
}

main();
