#!/usr/bin/env node
/*
  Breakdown of artists with no genres by event source (upcoming events only).
  For each source in `events_unified`, collects unique artist names and
  checks `artistGenres` for missing genres (both `genres` and `normalizedGenres` empty).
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

(async () => {
  const client = new MongoClient(MONGODB_URI, { useNewUrlParser: true, useUnifiedTopology: true });
  try {
    await client.connect();
    const db = client.db(DB_NAME);
    const eventsCol = db.collection('events_unified');

    const now = new Date();

    const pipeline = [
      { $match: upcomingMatchExpr(now) },
      { $project: {
          source: { $ifNull: ['$source', 'unknown'] },
          artists: { $ifNull: ['$artists', []] },
          artistList: { $ifNull: ['$artistList', []] }
        }
      },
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
      { $project: {
          source: 1,
          name: { $toString: '$names' }
        }
      },
      { $project: {
          source: 1,
          name: { $trim: { input: '$name' } },
          key: { $toLower: { $trim: { input: '$name' } } }
        }
      },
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
      { $group: {
          _id: '$_id.source',
          uniqueArtists: { $sum: 1 },
          missingNoGenres: { $sum: { $cond: ['$missing', 1, 0] } }
        }
      },
      { $project: {
          _id: 0,
          source: '$_id',
          uniqueArtists: 1,
          missingNoGenres: 1,
          pctMissing: {
            $cond: [
              { $gt: ['$uniqueArtists', 0] },
              { $round: [ { $multiply: [ { $divide: ['$missingNoGenres', '$uniqueArtists'] }, 100 ] }, 0 ] },
              0
            ]
          }
        }
      },
      { $sort: { missingNoGenres: -1 } }
    ];

    const results = await eventsCol.aggregate(pipeline, { allowDiskUse: true }).toArray();

    const totals = results.reduce((a, r) => {
      a.uniqueArtists += r.uniqueArtists;
      a.missingNoGenres += r.missingNoGenres;
      return a;
    }, { uniqueArtists: 0, missingNoGenres: 0 });

    const out = {
      ok: true,
      scope: 'upcoming-events',
      summary: {
        uniqueArtists: totals.uniqueArtists,
        missingNoGenres: totals.missingNoGenres,
        pctMissing: totals.uniqueArtists ? Math.round((totals.missingNoGenres / totals.uniqueArtists) * 100) : 0
      },
      bySource: results
    };

    console.log(JSON.stringify(out, null, 2));
  } catch (e) {
    console.error('ERROR:', e.message || e);
    process.exitCode = 1;
  } finally {
    try { await client.close(); } catch {}
  }
})();
