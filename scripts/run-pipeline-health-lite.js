#!/usr/bin/env node
/*
  Lightweight runner to approximate /api/admin/pipeline-health
  without requiring Next.js server or OAuth. It connects to MongoDB
  using env from .env and prints a concise JSON summary.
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

function normalizeSourceName(name) {
  const s = String(name || '').toLowerCase();
  if (/ticket\s*master|\btm\b/.test(s)) return 'ticketmaster';
  if (/edm\s*train/.test(s)) return 'edmtrain';
  if (/resident\s*advisor|\bra\b/.test(s)) return 'resident-advisor';
  if (/bands\s*in\s*town/.test(s)) return 'bandsintown';
  if (/songkick/.test(s)) return 'songkick';
  if (/eventbrite/.test(s)) return 'eventbrite';
  if (/get\s*-?in/.test(s)) return 'get-in';
  return s || 'unknown';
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
    const cityReqCol = db.collection('cityRequests');

    const now = new Date();
    const since24h = new Date(Date.now() - 24 * 60 * 60 * 1000);

    const edmRegexList = [
      'edm','house','techno','trance','dubstep','drum','dnb','bass','electro','progressive','hardstyle','psytrance','tech house','deep house'
    ];

    // Per-source upcoming KPIs (trimmed)
    const upcomingKpis = await eventsCol.aggregate([
      { $match: upcomingMatchExpr(now) },
      { $project: {
          source: { $ifNull: ['$source','unknown'] },
          contributors: { $ifNull: ['$contributors', []] },
          hasNG: { $gt: [ { $size: { $ifNull: ['$normalizedGenres', []] } }, 0 ] },
          hasAP: {
            $or: [
              { $gt: [ { $size: { $objectToArray: { $ifNull: ['$musicApiData.audioProfile', {}] } } }, 0 ] },
              { $gt: [ { $size: { $objectToArray: { $ifNull: ['$soundProfile', {}] } } }, 0 ] }
            ]
          },
          hasArtists: {
            $gt: [
              { $add: [
                { $size: { $ifNull: ['$artists', []] } },
                { $size: { $ifNull: ['$artistList', []] } }
              ] },
              0
            ]
          },
          hasIds: {
            $gt: [
              { $size: {
                $filter: {
                  input: {
                    $cond: [
                      { $gt: [ { $size: { $ifNull: ['$artists', []] } }, 0 ] },
                      { $ifNull: ['$artists', []] },
                      { $map: { input: { $ifNull: ['$artistList', []] }, as: 'n', in: { name: '$$n' } } }
                    ]
                  },
                  as: 'a',
                  cond: { $or: [ { $ne: ['$$a.spotifyId', null] }, { $ne: ['$$a.soundcloudUrl', null] } ] }
                }
              } },
              0
            ]
          },
          vibeReady: { $or: [
            { $gt: [ { $size: { $ifNull: ['$normalizedGenres', []] } }, 0 ] },
            { $gt: [ { $size: { $objectToArray: { $ifNull: ['$musicApiData.audioProfile', {}] } } }, 0 ] },
            { $gt: [ { $size: { $objectToArray: { $ifNull: ['$soundProfile', {}] } } }, 0 ] }
          ] },
          vibeBest: { $and: [
            { $gt: [ { $size: { $ifNull: ['$normalizedGenres', []] } }, 0 ] },
            { $or: [
              { $gt: [ { $size: { $objectToArray: { $ifNull: ['$musicApiData.audioProfile', {}] } } }, 0 ] },
              { $gt: [ { $size: { $objectToArray: { $ifNull: ['$soundProfile', {}] } } }, 0 ] }
            ] }
          ] },
          isEDM: { $anyElementTrue: { $map: { input: { $ifNull: ['$normalizedGenres', []] }, as: 'g', in: { $regexMatch: { input: { $toString: '$$g' }, regex: new RegExp(edmRegexList.join('|'), 'i') } } } } },
          lastUpdatedAt: { $ifNull: ['$updatedAt', { $ifNull: ['$meta.lastUpsert', { $ifNull: ['$createdAt', null] }] } ] },
        }
      },
      { $group: {
          _id: '$source',
          totalUpcoming: { $sum: 1 },
          contributedUpcoming: { $sum: { $cond: [ { $gt: [ { $size: '$contributors' }, 0 ] }, 1, 0 ] } },
          withNormalizedGenres: { $sum: { $cond: ['$hasNG', 1, 0] } },
          withAudioProfile: { $sum: { $cond: ['$hasAP', 1, 0] } },
          withArtists: { $sum: { $cond: ['$hasArtists', 1, 0] } },
          withIds: { $sum: { $cond: ['$hasIds', 1, 0] } },
          withVibeReady: { $sum: { $cond: ['$vibeReady', 1, 0] } },
          withVibeBest: { $sum: { $cond: ['$vibeBest', 1, 0] } },
          edmUpcoming: { $sum: { $cond: ['$isEDM', 1, 0] } },
          added24h: { $sum: { $cond: [ { $gte: ['$lastUpdatedAt', since24h] }, 1, 0 ] } }
        }}
    ]).toArray();

    const sources = (upcomingKpis || []).map(r => ({
      source: normalizeSourceName(r._id),
      totalUpcoming: r.totalUpcoming || 0,
      contributedUpcoming: r.contributedUpcoming || 0,
      withNormalizedGenres: r.withNormalizedGenres || 0,
      withAudioProfile: r.withAudioProfile || 0,
      withArtists: r.withArtists || 0,
      withIds: r.withIds || 0,
      withVibeReady: r.withVibeReady || 0,
      withVibeBest: r.withVibeBest || 0,
      edmUpcoming: r.edmUpcoming || 0,
      added24h: r.added24h || 0,
    })).sort((a,b)=> b.totalUpcoming - a.totalUpcoming);

    // Readiness gaps per source
    const gapsBySource = (sources || []).reduce((acc, s) => {
      const no_artists = Math.max(0, (s.totalUpcoming || 0) - (s.withArtists || 0));
      const artists_no_ids = Math.max(0, (s.withArtists || 0) - (s.withIds || 0));
      const ids_no_genres = Math.max(0, (s.withIds || 0) - (s.withNormalizedGenres || 0));
      const has_ng_no_ap = Math.max(0, (s.withNormalizedGenres || 0) - (s.withVibeBest || 0));
      acc[s.source] = {
        totals: { total: s.totalUpcoming, withArtists: s.withArtists, withIds: s.withIds, withNG: s.withNormalizedGenres, withAP: s.withAudioProfile },
        gaps: { no_artists, artists_no_ids, ids_no_genres, has_ng_no_ap }
      };
      return acc;
    }, {});

    // Per-source city coverage
    const perSourceCity = await eventsCol.aggregate([
      { $match: upcomingMatchExpr(now) },
      { $project: {
        source: { $ifNull: ['$source','unknown'] },
        city: { $ifNull: ['$venue.city', { $ifNull: ['$city', null] }] },
        hasNG: { $gt: [ { $size: { $ifNull: ['$normalizedGenres', []] } }, 0 ] },
        hasAP: {
          $or: [
            { $gt: [ { $size: { $objectToArray: { $ifNull: ['$musicApiData.audioProfile', {}] } } }, 0 ] },
            { $gt: [ { $size: { $objectToArray: { $ifNull: ['$soundProfile', {}] } } }, 0 ] }
          ]
        },
        isEDM: { $anyElementTrue: { $map: { input: { $ifNull: ['$normalizedGenres', []] }, as: 'g', in: { $regexMatch: { input: { $toString: '$$g' }, regex: new RegExp(edmRegexList.join('|'), 'i') } } } } }
      }},
      { $group: {
        _id: { source: '$source', city: '$city' },
        totalUpcoming: { $sum: 1 },
        withNG: { $sum: { $cond: ['$hasNG', 1, 0] } },
        withAP: { $sum: { $cond: ['$hasAP', 1, 0] } },
        edmUpcoming: { $sum: { $cond: ['$isEDM', 1, 0] } },
        vibeReady: { $sum: { $cond: [ { $or: ['$hasNG', '$hasAP'] }, 1, 0 ] } },
        vibeBest: { $sum: { $cond: [ { $and: ['$hasNG', '$hasAP'] }, 1, 0 ] } }
      }},
      { $project: { _id: 0, source: '$_id.source', city: '$_id.city', totalUpcoming: 1, withNG: 1, withAP: 1, edmUpcoming: 1, vibeReady: 1, vibeBest: 1 } }
    ]).toArray();

    const perSourceCities = perSourceCity
      .filter(r => String(r.city || '').trim())
      .map(r => ({
        source: normalizeSourceName(r.source),
        city: r.city,
        totalUpcoming: r.totalUpcoming,
        edmUpcoming: r.edmUpcoming,
        enriched: { withNG: r.withNG, withAP: r.withAP, vibeReady: r.vibeReady, vibeBest: r.vibeBest },
        gapCount: Math.max(0, r.totalUpcoming - (r.vibeReady || 0)),
        gapPct: r.totalUpcoming ? Math.round(((r.totalUpcoming - (r.vibeReady || 0)) / r.totalUpcoming) * 100) : 0,
      }));

    // Artist-level genre coverage (upcoming): unique artist names per source and how many lack genres in artistGenres
    const artistCoveragePipeline = [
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
    const artistCoverageResults = await eventsCol.aggregate(artistCoveragePipeline).toArray();
    const artistTotals = artistCoverageResults.reduce((a, r) => {
      a.uniqueArtists += r.uniqueArtists;
      a.missingNoGenres += r.missingNoGenres;
      return a;
    }, { uniqueArtists: 0, missingNoGenres: 0 });
    const artistGenresCoverage = {
      scope: 'upcoming-events',
      summary: {
        uniqueArtists: artistTotals.uniqueArtists,
        missingNoGenres: artistTotals.missingNoGenres,
        pctMissing: artistTotals.uniqueArtists ? Math.round((artistTotals.missingNoGenres / artistTotals.uniqueArtists) * 100) : 0
      },
      bySource: artistCoverageResults.map(r => ({ ...r, source: normalizeSourceName(r.source) }))
    };

    // Rate-limit diagnostics from cityRequests
    const rateRegex = /429|rate limit|Too Many Requests/i;
    const since60 = new Date(Date.now() - 60*60*1000);
    const since15 = new Date(Date.now() - 15*60*1000);
    const [errs60, errs15] = await Promise.all([
      cityReqCol.find({ errorMessage: { $regex: rateRegex }, updatedAt: { $gte: since60 } }).project({ errorMessage: 1, updatedAt: 1 }).toArray(),
      cityReqCol.find({ errorMessage: { $regex: rateRegex }, updatedAt: { $gte: since15 } }).project({ errorMessage: 1, updatedAt: 1 }).toArray(),
    ]);
    const lastRateLimitedAt = errs60.sort((a,b)=>new Date(b.updatedAt)-new Date(a.updatedAt))[0]?.updatedAt || null;
    const rateLimit = {
      observed: errs60.length > 0,
      recentRateLimitedCount60m: errs60.length,
      recentRateLimitedCount15m: errs15.length,
      lastRateLimitedAt
    };

    // Worker heartbeat snapshot (optional)
    let sourceWorkers = [];
    try {
      const hbDocs = await db.collection('worker_heartbeat').find({}).project({ _id: 1, updatedAt: 1, loopSleepMs: 1, lastLoopDurationMs: 1, lastCity: 1, lastCitySuccess: 1, version: 1 }).toArray();
      const toSource = (id) => {
        const s = String(id || '').toLowerCase();
        if (/ticketmaster/.test(s)) return 'ticketmaster';
        if (/edmtrain/.test(s)) return 'edmtrain';
        if (/resident|\bra\b/.test(s)) return 'resident-advisor';
        if (/eventbrite/.test(s)) return 'eventbrite';
        if (/bands.*in.*town/.test(s)) return 'bandsintown';
        if (/get-?in/.test(s)) return 'get-in';
        return null;
      };
      const freshness = (u) => {
        const ts = u ? new Date(u).getTime() : 0;
        const mins = ts ? (Date.now() - ts) / 60000 : Infinity;
        if (mins <= 2) return 'fresh';
        if (mins <= 10) return 'stale';
        return 'dead';
      };
      sourceWorkers = hbDocs.map(d => ({
        source: toSource(d._id) || d._id,
        updatedAt: d.updatedAt || null,
        freshness: freshness(d.updatedAt),
        loopSleepMs: d.loopSleepMs || null,
        lastLoopDurationMs: d.lastLoopDurationMs || null,
        lastCity: d.lastCity || null,
        lastCitySuccess: !!d.lastCitySuccess,
        version: d.version || null,
      }));
    } catch {}
    const namesAgg = await eventsCol.aggregate([
      { $match: upcomingMatchExpr(now) },
      { $group: { _id: { city: '$venue.city' }, count: { $sum: 1 } } },
      { $project: { _id: 0, city: '$_id.city', count: 1 } },
      { $match: { city: { $ne: null } } }
    ]).toArray();
    const names = namesAgg.map(x => String(x.city)).filter(Boolean);
    const qrecs = await cityReqCol.find({ city: { $in: names.map(n => n.toLowerCase()) } })
      .project({ city: 1, status: 1, errorMessage: 1, updatedAt: 1, lastRequestedAt: 1, requestedAt: 1 })
      .toArray();

    const citySummary = { totalTracked: 0, ok: 0, pending: 0, processing: 0, completed: 0, error: 0, stalled: 0, backlog: 0, unknown: 0 };
    const byCity = new Map(qrecs.map(q => [String(q.city || '').toLowerCase(), q]));
    for (const n of names) {
      const q = byCity.get(n.toLowerCase());
      if (!q) { citySummary.unknown++; continue; }
      citySummary.totalTracked++;
      const status = q.status || 'unknown';
      citySummary[status] = (citySummary[status] || 0) + 1;
      const last = q.lastRequestedAt || q.requestedAt;
      const hrs = last ? Math.round((Date.now() - new Date(last).getTime()) / (1000*60*60)) : null;
      if (status === 'pending' && typeof hrs === 'number') {
        if (hrs > 6) citySummary.stalled++;
        else if (hrs > 1) citySummary.backlog++;
      }
    }

    const totals = sources.reduce((acc, s) => {
      acc.totalUpcoming += s.totalUpcoming;
      acc.added24h += s.added24h;
      return acc;
    }, { totalUpcoming: 0, added24h: 0, sources: sources.length });

    const withNGSum = sources.reduce((a,s)=> a + (s.withNormalizedGenres || 0), 0);
    const withAPSum = sources.reduce((a,s)=> a + (s.withAudioProfile || 0), 0);
    const withVR = sources.reduce((a,s)=> a + (s.withVibeReady || 0), 0);
    const withVB = sources.reduce((a,s)=> a + (s.withVibeBest || 0), 0);
    const edmUpcomingSum = sources.reduce((a,s)=> a + (s.edmUpcoming || 0), 0);
    const collectionsCombined = {
      totals: {
        totalUpcoming: totals.totalUpcoming,
        edmUpcoming: edmUpcomingSum,
        withNormalizedGenres: withNGSum,
        withAudioProfile: withAPSum,
        withVibeReady: withVR,
        withVibeBest: withVB,
      },
      coverage: {
        normalizedGenresPct: totals.totalUpcoming ? Math.round((withNGSum / totals.totalUpcoming) * 100) : 0,
        audioProfilePct: totals.totalUpcoming ? Math.round((withAPSum / totals.totalUpcoming) * 100) : 0,
        vibeReadyPct: totals.totalUpcoming ? Math.round((withVR / totals.totalUpcoming) * 100) : 0,
        vibeBestPct: totals.totalUpcoming ? Math.round((withVB / totals.totalUpcoming) * 100) : 0,
      },
      edmSharePct: totals.totalUpcoming ? Math.round((edmUpcomingSum / totals.totalUpcoming) * 100) : 0,
    };

    // Readiness gap KPIs
    const gapCount = Math.max(0, totals.totalUpcoming - withVR);
    const gapPct = totals.totalUpcoming ? Math.round((gapCount / totals.totalUpcoming) * 100) : 0;
    const bySourceGap = sources.map(s => ({
      source: s.source,
      totalUpcoming: s.totalUpcoming,
      edmUpcoming: s.edmUpcoming,
      vibeReady: s.withVibeReady || 0,
      vibeBest: s.withVibeBest || 0,
      gapCount: Math.max(0, s.totalUpcoming - (s.withVibeReady || 0)),
      gapPct: s.totalUpcoming ? Math.round(((s.totalUpcoming - (s.withVibeReady || 0)) / s.totalUpcoming) * 100) : 0,
    })).sort((a,b)=> b.totalUpcoming - a.totalUpcoming);
    const gapKpis = { overall: { totalUpcoming: totals.totalUpcoming, vibeReady: withVR, vibeBest: withVB, gapCount, gapPct }, bySource: bySourceGap, perSourceCities: perSourceCities };

    const out = {
      ok: true,
      signature: 'pipeline-health:lite',
      generatedAt: new Date().toISOString(),
      totals,
      collectionsCombined,
      sources,
      gaps: gapsBySource,
      perSourceCities,
      rateLimit,
      workers: sourceWorkers,
      citySummary,
      gapKpis,
      artistGenresCoverage
    };

    console.log(JSON.stringify(out, null, 2));
  } catch (e) {
    console.error('ERROR:', e.message || e);
    process.exitCode = 1;
  } finally {
    try { await client.close(); } catch {}
  }
})();
