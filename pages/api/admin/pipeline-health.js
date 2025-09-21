import { getServerSession } from 'next-auth/next';
import { authOptions } from '../auth/[...nextauth]';
import { isAdmin } from '../../../lib/admin';
import { connectToDatabase as sharedConnect } from '../../../lib/mongodb';

const DB_NAME = process.env.MONGODB_DB || 'sonar';

function musicApiConfigSummary() {
  return {
    spotify: {
      configured: !!(process.env.SPOTIFY_CLIENT_ID && process.env.SPOTIFY_CLIENT_SECRET)
    },
    appleMusic: {
      configured: !!process.env.APPLE_MUSIC_API_KEY
    },
    essentia: {
      configured: !!process.env.ESSENTIA_SERVICE_URL
    },
    soundcloud: {
      oauthOnly: true,
      enabled: process.env.SOUNDCLOUD_PREVIEW_ENABLED === 'true',
      configured: false,
      note: 'Server-side fetch disabled; requires per-user OAuth for likes/playlists'
    }
  };
}

// Map a provider name (from logs/errors) or source key to a canonical source id
function normalizeSourceName(name) {
  const s = String(name || '').toLowerCase();
  if (/ticket\s*master|tm\b/.test(s)) return 'ticketmaster';
  if (/edm\s*train/.test(s)) return 'edmtrain';
  if (/resident\s*advisor|\bra\b/.test(s)) return 'resident-advisor';
  if (/bands\s*in\s*town/.test(s)) return 'bandsintown';
  if (/songkick/.test(s)) return 'songkick';
  if (/eventbrite/.test(s)) return 'eventbrite';
  if (/get\s*-?in/.test(s)) return 'get-in';
  return s || 'unknown';
}

// Helper expressions reused in aggregations
// Treat `date` as a day-based field: include all events on the same calendar day
// so we don't exclude "today" events that lack a start time.
const upcomingMatchExpr = (now) => {
  const startOfTodayUtc = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  return {
    $or: [
      { startUtc: { $gte: now } },
      { date: { $gte: startOfTodayUtc } },
      { startLocal: { $gte: now } }
    ]
  };
};

export default async function handler(req, res) {
  try {
    // Authorize: allow admin session OR admin key header/query (mirrors other admin endpoints)
    let authorized = false;
    try {
      const session = await getServerSession(req, res, authOptions);
      authorized = await isAdmin(session);
    } catch {}
    if (!authorized) {
      const hdrKey = req.headers['x-admin-api-key'] || req.headers['x-admin-apikey'] || req.headers['x-admin-key'] || req.headers['x-api-key'] || req.query?.key;
      const envKey = process.env.ADMIN_API_KEY || process.env.ADMIN_DASHBOARD_API_KEY || process.env.NEXT_PUBLIC_ADMIN_API_KEY || process.env.ADMIN_API_TOKEN || process.env.API_KEY || process.env.X_API_KEY;
      if (envKey && hdrKey && String(hdrKey) === String(envKey)) authorized = true;
    }
    if (!authorized) return res.status(403).json({ ok: false, error: 'Forbidden' });

    const { client } = await sharedConnect();
    const db = client.db(DB_NAME);
    const eventsCol = db.collection('events_unified');
    const cityReqCol = db.collection('cityRequests');
    const controlCol = db.collection('pipeline_control');
  const userProfilesCol = db.collection('userProfiles');
  const soundProfilesCol = db.collection('user_sound_profiles');
  const tasteProgressCol = db.collection('tasteCollectionProgress');
  const profileReqCol = db.collection('profile_rebuild_requests');
  const artistGenresCol = db.collection('artistGenres');

    const now = new Date();
    const since24h = new Date(Date.now() - 24*60*60*1000);

    // Aggregate upcoming KPIs by dynamic source, including EDM share
    const edmRegexList = [
      'edm','house','techno','trance','dubstep','drum','dnb','bass','electro','progressive','hardstyle','psytrance','tech house','deep house'
    ];
    const upcomingKpis = await eventsCol.aggregate([
      { $match: upcomingMatchExpr(now) },
      { $project: {
          source: { $ifNull: ['$source','unknown'] },
          contributors: { $ifNull: ['$contributors', []] },
          // Treat only specific genres as completion; generic catch-alls don't count
          normalizedGenresRaw: { $ifNull: ['$normalizedGenres', []] },
          hasNG: {
            $gt: [
              { $size: {
                $filter: {
                  input: { $ifNull: ['$normalizedGenres', []] },
                  as: 'g',
                  cond: { $not: { $in: [ { $toLower: '$$g' }, ['edm','electronic dance','dance/electronic','electronic'] ] } }
                }
              } },
              0
            ]
          },
          hasAP: {
            $or: [
              { $gt: [ { $size: { $objectToArray: { $ifNull: ['$musicApiData.audioProfile', {}] } } }, 0 ] },
              { $gt: [ { $size: { $objectToArray: { $ifNull: ['$soundProfile', {}] } } }, 0 ] }
            ]
          },
          artistCount: {
            $cond: [
              { $gt: [ { $size: { $ifNull: ['$artists', []] } }, 0 ] },
              { $size: { $ifNull: ['$artists', []] } },
              { $size: { $ifNull: ['$artistList', []] } }
            ]
          },
          // EDM classification policy:
          // 1) Primary signal: artistGenres-enriched normalizedGenres contains EDM terms
          // 2) Fallback (Ticketmaster only): provider genres include "Dance/Electronic" or "Electronic"
          providerEDM_TM: {
            $and: [
              { $regexMatch: { input: { $toString: '$source' }, regex: /ticket\s*master|^tm$/i } },
              // Only allow generic TM EDM fallback when no artists are inferred
              { $eq: [ { $add: [ { $size: { $ifNull: ['$artists', []] } }, { $size: { $ifNull: ['$artistList', []] } } ] }, 0 ] },
              { $or: [
                { $anyElementTrue: { $map: { input: { $ifNull: ['$genres', []] }, as: 'g', in: { $regexMatch: { input: { $toString: '$$g' }, regex: /(dance\s*\/\s*electronic|dance\s*\/\s*electronica|electronica|electronic|club\s*dance|edm)/i } } } } },
                { $regexMatch: { input: { $toString: '$classification' }, regex: /(dance\s*\/\s*electronic|dance\s*\/\s*electronica|electronica|electronic|club\s*dance|edm)/i } }
              ] }
            ]
          },
          enrichedEDM: { $anyElementTrue: { $map: { input: {
            $filter: { input: { $ifNull: ['$normalizedGenres', []] }, as: 'g', cond: { $not: { $in: [ { $toLower: '$$g' }, ['edm','electronic dance','dance/electronic','electronic'] ] } } }
          }, as: 'g', in: { $regexMatch: { input: { $toString: '$$g' }, regex: new RegExp(edmRegexList.join('|'), 'i') } } } } },
          isEDM: {
            $or: [
              { $anyElementTrue: { $map: { input: {
                $filter: { input: { $ifNull: ['$normalizedGenres', []] }, as: 'g', cond: { $not: { $in: [ { $toLower: '$$g' }, ['edm','electronic dance','dance/electronic','electronic'] ] } } }
              }, as: 'g', in: { $regexMatch: { input: { $toString: '$$g' }, regex: new RegExp(edmRegexList.join('|'), 'i') } } } } },
              { $and: [
                { $regexMatch: { input: { $toString: '$source' }, regex: /ticket\s*master|^tm$/i } },
                // Only apply TM EDM fallback when there are no artists
                { $eq: [ { $add: [ { $size: { $ifNull: ['$artists', []] } }, { $size: { $ifNull: ['$artistList', []] } } ] }, 0 ] },
                { $or: [
                  { $anyElementTrue: { $map: { input: { $ifNull: ['$genres', []] }, as: 'g', in: { $regexMatch: { input: { $toString: '$$g' }, regex: /(dance\s*\/\s*electronic|dance\s*\/\s*electronica|electronica|electronic|club\s*dance|edm)/i } } } } },
                  { $regexMatch: { input: { $toString: '$classification' }, regex: /(dance\s*\/\s*electronic|dance\s*\/\s*electronica|electronica|electronic|club\s*dance|edm)/i } }
                ] }
              ] }
            ]
          },
          lastUpdatedAt: { $ifNull: ['$updatedAt', { $ifNull: ['$meta.lastUpsert', { $ifNull: ['$createdAt', null] }] } ] },
          lastEventDate: { $ifNull: ['$startUtc', { $ifNull: ['$date', null] }] }
        }
      },
      { $group: {
          _id: '$source',
          totalUpcoming: { $sum: 1 },
          contributedUpcoming: { $sum: { $cond: [ { $gt: [ { $size: { $ifNull: ['$contributors', []] } }, 0 ] }, 1, 0 ] } },
          withNormalizedGenres: { $sum: { $cond: ['$hasNG', 1, 0] } },
          withAudioProfile: { $sum: { $cond: ['$hasAP', 1, 0] } },
          withArtists: { $sum: { $cond: [ { $gt: ['$artistCount', 0] }, 1, 0 ] } },
          withVibeReady: { $sum: { $cond: [ { $or: ['$hasNG', '$hasAP'] }, 1, 0 ] } },
          withVibeBest: { $sum: { $cond: [ { $and: ['$hasNG', '$hasAP'] }, 1, 0 ] } },
          edmUpcoming: { $sum: { $cond: ['$isEDM', 1, 0] } },
          edmByProviderTM: { $sum: { $cond: ['$providerEDM_TM', 1, 0] } },
          vibeReadyAmongEDM: { $sum: { $cond: [ { $and: [ '$isEDM', { $or: ['$hasNG', '$hasAP'] } ] }, 1, 0 ] } },
          vibeBestAmongEDM: { $sum: { $cond: [ { $and: [ '$isEDM', '$hasNG', '$hasAP' ] }, 1, 0 ] } },
          added24h: { $sum: { $cond: [ { $gte: ['$lastUpdatedAt', since24h] }, 1, 0 ] } }
        }}
    ]).toArray();
    const sourcesBase = (upcomingKpis || []).map(r => ({
      source: normalizeSourceName(r._id),
      totalUpcoming: r.totalUpcoming || 0,
      contributedUpcoming: r.contributedUpcoming || 0,
      withNormalizedGenres: r.withNormalizedGenres || 0,
      withAudioProfile: r.withAudioProfile || 0,
      withArtists: r.withArtists || 0,
      withVibeReady: r.withVibeReady || 0,
      withVibeBest: r.withVibeBest || 0,
      edmUpcoming: r.edmUpcoming || 0,
      edmByProviderTM: r.edmByProviderTM || 0,
      vibeReadyAmongEDM: r.vibeReadyAmongEDM || 0,
      vibeBestAmongEDM: r.vibeBestAmongEDM || 0,
      added24h: r.added24h || 0,
    })).sort((a,b)=> b.totalUpcoming - a.totalUpcoming);

    // Compute readiness gaps per source (no_artists, artists_no_ids, ids_no_genres, has_ng_no_ap)
    let gapsBySource = {};
    try {
      const gapAgg = await eventsCol.aggregate([
        { $match: upcomingMatchExpr(now) },
        { $project: {
            source: { $ifNull: ['$source','unknown'] },
            artists: 1,
            artistList: 1,
            normalizedGenres: { $ifNull: ['$normalizedGenres', []] },
            musicApiData: 1,
            soundProfile: 1,
          }
        },
        { $addFields: {
            artistObjs: {
              $cond: [
                { $gt: [ { $size: { $ifNull: ['$artists', []] } }, 0 ] },
                { $ifNull: ['$artists', []] },
                { $map: { input: { $ifNull: ['$artistList', []] }, as: 'n', in: { name: '$$n' } } }
              ]
            },
            // Specifics-only completion
            hasNG: { $gt: [ { $size: { $filter: { input: '$normalizedGenres', as: 'g', cond: { $not: { $in: [ { $toLower: '$$g' }, ['edm','electronic dance','dance/electronic','electronic'] ] } } } } }, 0 ] },
            hasAP: {
              $or: [
                { $gt: [ { $size: { $objectToArray: { $ifNull: ['$musicApiData.audioProfile', {}] } } }, 0 ] },
                { $gt: [ { $size: { $objectToArray: { $ifNull: ['$soundProfile', {}] } } }, 0 ] }
              ]
            }
          }
        },
        { $addFields: {
            hasArtists: { $gt: [ { $size: '$artistObjs' }, 0 ] },
            hasStructuredIds: {
              $gt: [
                { $size: {
                    $filter: {
                      input: '$artistObjs',
                      as: 'a',
                      cond: { $or: [ { $ne: ['$$a.spotifyId', null] }, { $ne: ['$$a.soundcloudUrl', null] } ] }
                    }
                  }
                },
                0
              ]
            },
            hasNGNoAP: { $and: [ '$hasNG', { $not: ['$hasAP'] } ] }
          }
        },
        { $group: {
            _id: '$source',
            total: { $sum: 1 },
            withArtists: { $sum: { $cond: [ '$hasArtists', 1, 0 ] } },
            withIds: { $sum: { $cond: [ '$hasStructuredIds', 1, 0 ] } },
            withNG: { $sum: { $cond: [ '$hasNG', 1, 0 ] } },
            withAP: { $sum: { $cond: [ '$hasAP', 1, 0 ] } },
            hasNGNoAP: { $sum: { $cond: [ '$hasNGNoAP', 1, 0 ] } }
          }
        }
      ]).toArray();
      gapsBySource = (gapAgg || []).reduce((acc, r) => {
        const key = normalizeSourceName(r._id);
        const no_artists = Math.max(0, (r.total || 0) - (r.withArtists || 0));
        const artists_no_ids = Math.max(0, (r.withArtists || 0) - (r.withIds || 0));
        const ids_no_genres = Math.max(0, (r.withIds || 0) - (r.withNG || 0));
        const has_ng_no_ap = Math.max(0, r.hasNGNoAP || 0);
        acc[key] = {
          totals: { total: r.total || 0, withArtists: r.withArtists || 0, withIds: r.withIds || 0, withNG: r.withNG || 0, withAP: r.withAP || 0 },
          gaps: { no_artists, artists_no_ids, ids_no_genres, has_ng_no_ap }
        };
        return acc;
      }, {});
    } catch {}

    // Diagnose no_artists causes per source
    let noArtistsCausesBySource = {};
    try {
      const causeAgg = await eventsCol.aggregate([
        { $match: upcomingMatchExpr(now) },
        { $project: {
            source: { $ifNull: ['$source','unknown'] },
            contributors: { $ifNull: ['$contributors', []] },
            artists: 1,
            artistList: 1,
            name: 1,
            venueName: '$venue.name',
            city: '$venue.city',
            cause: '$meta.artistGapCause'
          }
        },
        { $addFields: {
            artistObjs: {
              $cond: [
                { $gt: [ { $size: { $ifNull: ['$artists', []] } }, 0 ] },
                { $ifNull: ['$artists', []] },
                { $map: { input: { $ifNull: ['$artistList', []] }, as: 'n', in: { name: '$$n' } } }
              ]
            },
            hasArtists: { $gt: [ { $size: { $ifNull: ['$artists', []] } }, 0 ] }
          }
        },
        { $addFields: { hasArtists: { $gt: [ { $size: '$artistObjs' }, 0 ] } } },
        { $match: { hasArtists: false } },
        { $group: {
            _id: '$source',
            totalNoArtists: { $sum: 1 },
            // Prefer stamped cause; fallback to heuristics on name/venue
            stampedFestival: { $sum: { $cond: [ { $eq: ['$cause','festival_like'] }, 1, 0 ] } },
            stampedTba: { $sum: { $cond: [ { $eq: ['$cause','tba_residency'] }, 1, 0 ] } },
            festivalHeuristic: { $sum: { $cond: [ { $or: [
              { $regexMatch: { input: { $ifNull: ['$name',''] }, regex: /(festival|block\s*party|weekender|weekend\s*festival|music\s*festival)/i } },
              { $regexMatch: { input: { $ifNull: ['$venueName',''] }, regex: /(park|fairgrounds|festival|plaza|island|beach|speedway|grounds|field|site)/i } }
            ] }, 1, 0 ] } },
            tbaHeuristic: { $sum: { $cond: [ { $regexMatch: { input: { $ifNull: ['$name',''] }, regex: /(\bTBA\b|Residents|All\s*Night|Special\s*Guest|Open\s*Decks|Weekly)/i } }, 1, 0 ] } },
            cityBlank: { $sum: { $cond: [ { $or: [ { $eq: ['$city', null] }, { $eq: [ { $trim: { input: { $toString: '$city' } } }, '' ] } ] }, 1, 0 ] } }
          }
        }
      ]).toArray();
      noArtistsCausesBySource = (causeAgg || []).reduce((acc, r) => {
        const key = normalizeSourceName(r._id);
        const festivalLike = (r.stampedFestival || 0) + Math.max(0, (r.festivalHeuristic || 0) - (r.stampedFestival || 0));
        const tbaResidency = (r.stampedTba || 0) + Math.max(0, (r.tbaHeuristic || 0) - (r.stampedTba || 0));
        const total = r.totalNoArtists || 0;
        const unknown = Math.max(0, total - festivalLike - tbaResidency);
        acc[key] = { totalNoArtists: total, festival_like: festivalLike, tba_residency: tbaResidency, unknown, cityBlank: r.cityBlank || 0 };
        return acc;
      }, {});
    } catch {}

    const sources = sourcesBase.map(s => ({
      ...s,
      vibeGaps: gapsBySource[s.source]?.gaps || null,
      readinessPresence: gapsBySource[s.source]?.totals || null,
      noArtistsCauses: noArtistsCausesBySource[s.source] || null,
    }));

    let contributionsOverallMap = {};
    let contributionsBySourceCity = {};
    try {
      const contribOverall = await eventsCol.aggregate([
        { $match: upcomingMatchExpr(now) },
        { $project: { contributors: { $ifNull: ['$contributors', []] } } },
        { $unwind: '$contributors' },
        { $group: { _id: '$contributors', count: { $sum: 1 } } },
        { $project: { _id: 0, contributor: '$_id', count: 1 } }
      ]).toArray();
      contributionsOverallMap = (contribOverall || []).reduce((acc, r) => {
        const k = normalizeSourceName(r.contributor);
        acc[k] = (acc[k] || 0) + (r.count || 0);
        return acc;
      }, {});

      const contribByCity = await eventsCol.aggregate([
        { $match: upcomingMatchExpr(now) },
        { $project: { contributors: { $ifNull: ['$contributors', []] }, city: '$venue.city' } },
        { $unwind: '$contributors' },
        { $group: { _id: { contributor: '$contributors', city: '$city' }, count: { $sum: 1 } } },
        { $project: { _id: 0, contributor: '$_id.contributor', city: '$_id.city', count: 1 } }
      ]).toArray();
      contributionsBySourceCity = (contribByCity || []).reduce((acc, r) => {
        const src = normalizeSourceName(r.contributor);
        if (!acc[src]) acc[src] = {};
        const city = r.city || null;
        if (city) acc[src][city] = (acc[src][city] || 0) + (r.count || 0);
        return acc;
      }, {});
    } catch {}

    // Queue stats and recent errors
    let queue = { countsByStatus: {}, recentErrors: [] };
    try {
      const counts = await cityReqCol.aggregate([
        { $group: { _id: { $ifNull: ['$status','unknown'] }, count: { $sum: 1 } } },
        { $project: { status: '$_id', _id: 0, count: 1 } }
      ]).toArray();
      const countsByStatus = counts.reduce((acc, c) => { acc[c.status] = c.count; return acc; }, {});
      const recentErrors = await cityReqCol
        .find({ status: 'error' })
        .project({ city: 1, country: 1, errorMessage: 1, updatedAt: 1, attemptedAt: 1, priority: 1 })
        .sort({ updatedAt: -1 })
        .limit(10)
        .toArray();
      queue = { countsByStatus, recentErrors };
    } catch {}

    // Per-city snapshot for monitoring summary
    let citySummary = { totalTracked: 0, ok: 0, pending: 0, processing: 0, completed: 0, error: 0, stalled: 0, backlog: 0, unknown: 0, topErrorReasons: [] };
  let errorInsights = { totalErrorCities: 0, categories: [], transientCount: 0, permanentCount: 0, canAutoResolve: false };
  let rateLimit = { observed: false, windowMinutes: 60, recentRateLimitedCount60m: 0, recentRateLimitedCount15m: 0, providers: [], lastRateLimitedAt: null, backoffFactors: [2,4], cooldownMinutes: 15, throttleRequest: null, estimate: null };
  let sourceMonitoring = [];
  let perSourceCityData = [];
  let mergedAwayBySource = {};
  let heartbeatBySource = {};
    try {
      const now = new Date();
      const eventsAgg = await eventsCol.aggregate([
        { $match: upcomingMatchExpr(now) },
        { $group: { _id: { city: '$venue.city' }, count: { $sum: 1 } } },
        { $project: { _id: 0, city: '$_id.city', count: 1 } },
        { $match: { city: { $ne: null } } }
      ]).toArray();
      const names = eventsAgg.map(x => String(x.city)).filter(Boolean);
      const qrecs = await cityReqCol.find({ city: { $in: names.map(n => n.toLowerCase()) } })
        .project({ city: 1, status: 1, requestedAt: 1, lastRequestedAt: 1, processingStartedAt: 1, completedAt: 1, errorMessage: 1, errorSource: 1 })
        .toArray();
      const byCity = new Map(qrecs.map(q => [String(q.city || '').toLowerCase(), q]));
      let errors = [];
      for (const n of names) {
        const q = byCity.get(n.toLowerCase());
        if (!q) { citySummary.unknown++; continue; }
        citySummary.totalTracked++;
        const status = q.status || 'unknown';
        citySummary[status] = (citySummary[status] || 0) + 1;
        // derive stalled/backlog based on age
        const last = q.lastRequestedAt || q.requestedAt;
        const hrs = last ? Math.round((Date.now() - new Date(last).getTime()) / (1000*60*60)) : null;
        if (status === 'pending' && typeof hrs === 'number') {
          if (hrs > 6) citySummary.stalled++;
          else if (hrs > 1) citySummary.backlog++;
        }
        if (q.errorMessage) {
          errors.push(q.errorMessage);
          if (!citySummary.byCity) citySummary.byCity = {};
          if (!citySummary.byCity[n]) citySummary.byCity[n] = { city: n, errors: [] };
          citySummary.byCity[n].errors.push({ message: q.errorMessage, source: normalizeSourceName(q.errorSource || 'unknown') });
        }
      }
      // summarize top error messages
      const freq = errors.reduce((m, e) => { const k = String(e); m[k] = (m[k]||0)+1; return m; }, {});
      citySummary.topErrorReasons = Object.entries(freq).sort((a,b)=>b[1]-a[1]).slice(0,5).map(([reason,count])=>({ reason, count }));

      // error classification to determine auto-resolve candidates
      const classify = (msg) => {
        const s = String(msg || '');
        if (/429|rate limit|Too Many Requests/i.test(s)) return { category: 'rate_limited', transient: true };
        if (/5\d{2}\b|ECONNRESET|ETIMEDOUT|timeout|network|ENOTFOUND|ECONNREFUSED|fetch failed/i.test(s)) return { category: 'network_or_5xx', transient: true };
        if (/403|401|unauthorized|forbidden|captcha|blocked|access denied/i.test(s)) return { category: 'auth_or_blocked', transient: false };
        if (/404|not found|no events/i.test(s)) return { category: 'not_found', transient: false };
        return { category: 'unknown', transient: false };
      };

      // classify ALL records that currently have an error message (even if status wasn't flipped to 'error')
      const errorRecs = qrecs.filter(q => q.errorMessage);
      const catFreq = {};
      let transientCount = 0, permanentCount = 0;
      for (const r of errorRecs) {
        const c = classify(r.errorMessage);
        catFreq[c.category] = (catFreq[c.category] || 0) + 1;
        if (c.transient) transientCount++; else permanentCount++;
      }
      errorInsights = {
        totalErrorCities: errorRecs.length,
        categories: Object.entries(catFreq).sort((a,b)=>b[1]-a[1]).map(([category,count])=>({ category, count })),
        transientCount,
        permanentCount,
        canAutoResolve: transientCount > 0,
      };

      // Rate limit diagnostics over time windows
      const rateRegex = /429|rate limit|Too Many Requests/i;
      const since60 = new Date(Date.now() - 60*60*1000);
      const since15 = new Date(Date.now() - 15*60*1000);
      const [errs60, errs15] = await Promise.all([
        cityReqCol.find({ errorMessage: { $regex: rateRegex }, updatedAt: { $gte: since60 } }).project({ errorMessage: 1, updatedAt: 1 }).toArray(),
        cityReqCol.find({ errorMessage: { $regex: rateRegex }, updatedAt: { $gte: since15 } }).project({ errorMessage: 1, updatedAt: 1 }).toArray(),
      ]);
      const provPatterns = [
        { name: 'Ticketmaster', re: /ticketmaster/i, key: 'ticketmaster' },
        { name: 'EDMtrain', re: /edm ?train/i, key: 'edmtrain' },
        { name: 'Resident Advisor', re: /resident\s*advisor|\bra\b/i, key: 'resident-advisor' },
        { name: 'Bandsintown', re: /bands\s*in\s*town|bandsintown/i, key: 'bandsintown' },
        { name: 'Songkick', re: /songkick/i, key: 'songkick' },
        { name: 'Eventbrite', re: /eventbrite/i, key: 'eventbrite' },
      ];
      const provCounts = provPatterns.map(p => ({ name: p.name, key: p.key, count60: 0, count15: 0 }));
      for (const e of errs60) {
        for (const pc of provCounts) { if (provPatterns.find(pp => pp.name === pc.name).re.test(String(e.errorMessage||''))) pc.count60++; }
      }
      for (const e of errs15) {
        for (const pc of provCounts) { if (provPatterns.find(pp => pp.name === pc.name).re.test(String(e.errorMessage||''))) pc.count15++; }
      }
      const lastAt = [...errs60].sort((a,b)=>new Date(b.updatedAt)-new Date(a.updatedAt))[0]?.updatedAt || null;
      rateLimit = {
        observed: (errs60.length > 0) || (errorInsights.categories || []).some(c=>c.category==='rate_limited'),
        windowMinutes: 60,
        recentRateLimitedCount60m: errs60.length,
        recentRateLimitedCount15m: errs15.length,
        providers: provCounts.filter(p=>p.count60>0 || p.count15>0),
        lastRateLimitedAt: lastAt,
        backoffFactors: [2,4],
        cooldownMinutes: 15,
        throttleRequest: null,
        estimate: null,
      };

      // Surface any pending throttle request from control collection
      try {
        const reqDoc = await controlCol.findOne({ _id: 'workerThrottle' });
        if (reqDoc) {
          rateLimit.throttleRequest = {
            desiredLoopSleepMs: reqDoc.desiredLoopSleepMs || null,
            desiredRpm: reqDoc.desiredRpm || null,
            factor: reqDoc.factor || null,
            reason: reqDoc.reason || null,
            requestedAt: reqDoc.requestedAt || null,
            requestedBy: reqDoc.requestedBy || null,
          };
        }
      } catch {}

      // Read worker heartbeat to estimate current RPM and propose adjustments
      try {
        // Prefer worker_heartbeat collection (ticketmaster worker), fallback to control
        let hb = null;
        try {
          hb = await db.collection('worker_heartbeat').findOne({ _id: 'ticketmaster_worker' });
        } catch {}
        if (!hb) hb = await controlCol.findOne({ _id: 'workerHeartbeat' });
        // Approximate current RPM based on loop sleep and avg request duration
        const avgReqMs = Number(hb?.avgRequestMs || hb?.lastLoopDurationMs || 1000);
        const loopSleepMs = Number(hb?.loopSleepMs || hb?.currentLoopSleepMs || 0);
        const cycleMs = Math.max(1, loopSleepMs + avgReqMs);
        const currentRpm = Math.round((60000 / cycleMs) * 10) / 10; // 1 decimal

        // Cooldown ETA from last rate-limited time
        let etaMinutesUntilClear = 0;
        let cooldownEndsAt = null;
        if (rateLimit.lastRateLimitedAt) {
          const lastTs = new Date(rateLimit.lastRateLimitedAt).getTime();
          const elapsedMin = (Date.now() - lastTs) / 60000;
          const remain = Math.max(0, (rateLimit.cooldownMinutes || 15) - elapsedMin);
          etaMinutesUntilClear = Math.ceil(remain);
          if (etaMinutesUntilClear > 0) {
            cooldownEndsAt = new Date(Date.now() + etaMinutesUntilClear * 60000).toISOString();
          }
        }

        // Suggest a safer RPM depending on recent 429 density
        const rl15 = rateLimit.recentRateLimitedCount15m || 0;
        const rl60 = rateLimit.recentRateLimitedCount60m || 0;
        let suggestedFactor = null;
        if (rl15 > 0) suggestedFactor = 2; // halve the rate quickly
        else if (rl60 > 0) suggestedFactor = 1.25; // slight reduction if only older incidents

        let suggestedRpm = null, suggestedLoopSleepMs = null;
        if (suggestedFactor && currentRpm) {
          suggestedRpm = Math.max(1, Math.floor(currentRpm / suggestedFactor));
          const desiredCycleMs = Math.ceil(60000 / suggestedRpm);
          suggestedLoopSleepMs = Math.max(0, desiredCycleMs - avgReqMs);
        }

        rateLimit.estimate = {
          currentRpm,
          avgRequestMs: avgReqMs,
          loopSleepMs,
          etaMinutesUntilClear,
          cooldownEndsAt,
          suggestedFactor,
          suggestedRpm,
          suggestedLoopSleepMs,
        };
      } catch {}

      // Collect all worker heartbeats and map to canonical sources for per-source display
      try {
  const hbDocs = await db.collection('worker_heartbeat').find({}).project({ _id: 1, updatedAt: 1, lastLoopDurationMs: 1, loopSleepMs: 1, lastCity: 1, lastCitySuccess: 1, lastCityFinishedAt: 1, crashed: 1, crashMessage: 1, lastLoopError: 1, version: 1 }).toArray();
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
        heartbeatBySource = {};
        for (const d of hbDocs) {
          const src = toSource(d._id);
          if (!src) continue;
          heartbeatBySource[src] = {
            updatedAt: d.updatedAt || null,
            freshness: freshness(d.updatedAt),
            lastCity: d.lastCity || null,
            lastCitySuccess: !!d.lastCitySuccess,
            lastCityFinishedAt: d.lastCityFinishedAt || null,
            loopSleepMs: typeof d.loopSleepMs === 'number' ? d.loopSleepMs : null,
            lastLoopDurationMs: typeof d.lastLoopDurationMs === 'number' ? d.lastLoopDurationMs : null,
            crashed: !!d.crashed,
            lastLoopError: d.lastLoopError || d.crashMessage || null,
            version: d.version || null,
          };
        }
      } catch {}

      // Build per-source and per-city coverage + allocation suggestions
      try {
  const perSourceCity = await eventsCol.aggregate([
          { $match: upcomingMatchExpr(now) },
          { $project: {
            source: { $ifNull: ['$source','unknown'] },
            contributors: { $ifNull: ['$contributors', []] },
            city: { $ifNull: ['$venue.city', { $ifNull: ['$city', null] }] },
            hasNG: { $gt: [ { $size: { $ifNull: ['$normalizedGenres', []] } }, 0 ] },
            hasAP: {
              $or: [
                { $gt: [ { $size: { $objectToArray: { $ifNull: ['$musicApiData.audioProfile', {}] } } }, 0 ] },
                { $gt: [ { $size: { $objectToArray: { $ifNull: ['$soundProfile', {}] } } }, 0 ] }
              ]
            },
            // More permissive EDM detection: normalizedGenres OR raw genres OR EDMtrain provenance
            isEDM: {
              $or: [
                {
                  $anyElementTrue: {
                    $map: {
                      input: { $ifNull: ['$normalizedGenres', []] },
                      as: 'g',
                      in: { $regexMatch: { input: { $toString: '$$g' }, regex: new RegExp('edm|house|techno|trance|dubstep|drum|dnb|bass|electro|progressive|hardstyle|psytrance|tech house|deep house', 'i') } }
                    }
                  }
                },
                {
                  $anyElementTrue: {
                    $map: {
                      input: { $ifNull: ['$genres', []] },
                      as: 'g',
                      in: { $regexMatch: { input: { $toString: '$$g' }, regex: new RegExp('edm|house|techno|trance|dubstep|drum|dnb|bass|electro|progressive|hardstyle|psytrance|tech house|deep house', 'i') } }
                    }
                  }
                },
                { $regexMatch: { input: { $toString: '$source' }, regex: /edm\s*train/i } },
                {
                  $anyElementTrue: {
                    $map: {
                      input: { $ifNull: ['$contributors', []] },
                      as: 'c',
                      in: { $regexMatch: { input: { $toString: '$$c' }, regex: /edm\s*train/i } }
                    }
                  }
                }
              ]
            }
          }},
          { $group: {
            _id: { source: '$source', city: '$city' },
            totalUpcoming: { $sum: 1 },
            contributedUpcoming: { $sum: { $cond: [ { $gt: [ { $size: { $ifNull: ['$contributors', []] } }, 0 ] }, 1, 0 ] } },
            edmUpcoming: { $sum: { $cond: ['$isEDM', 1, 0] } },
            withNG: { $sum: { $cond: ['$hasNG', 1, 0] } },
            withAP: { $sum: { $cond: ['$hasAP', 1, 0] } },
            vibeReady: { $sum: { $cond: [ { $or: ['$hasNG', '$hasAP'] }, 1, 0 ] } },
            vibeBest: { $sum: { $cond: [ { $and: ['$hasNG', '$hasAP'] }, 1, 0 ] } },
          }},
          { $project: { _id: 0, source: '$_id.source', city: '$_id.city', totalUpcoming: 1, contributedUpcoming: 1, edmUpcoming: 1, withNG: 1, withAP: 1, vibeReady: 1, vibeBest: 1 } }
  ]).toArray();
  // Filter out records without a usable city name (null/empty)
  perSourceCityData = perSourceCity.filter(r => {
    const s = String(r.city || '').trim();
    return s && s !== 'null' && s !== 'undefined';
  });

        // Rate-limit counts per source
        const rlBySource = {};
        for (const pc of provCounts) {
          const key = pc.key;
          rlBySource[key] = { recentRateLimitedCount60m: pc.count60, recentRateLimitedCount15m: pc.count15 };
        }

        // Throttle requests per source
        let throttleDocs = [];
        try {
          throttleDocs = await controlCol.find({ _id: { $regex: /^workerThrottle:/ } }).toArray();
        } catch {}
        const throttleBySource = {};
        for (const d of throttleDocs) {
          const src = String(d._id).split(':')[1];
          throttleBySource[src] = {
            desiredLoopSleepMs: d.desiredLoopSleepMs || null,
            desiredRpm: d.desiredRpm || null,
            factor: d.factor || null,
            reason: d.reason || null,
            requestedAt: d.requestedAt || null,
            requestedBy: d.requestedBy || null,
          };
        }

        const normalizeCityName = (name) => {
          const s = String(name || '').trim();
          const l = s.toLowerCase();
          const alias = {
            'nyc': 'New York',
            'new york city': 'New York',
            'new york, ny': 'New York',
            'new york, new york': 'New York',
            'toronto, on': 'Toronto',
            'toronto, ontario': 'Toronto',
            'montreal, qc': 'Montreal',
            'montreal, quebec': 'Montreal',
            'montréal': 'Montreal',
            'montréal, qc': 'Montreal',
            'montréal, québec': 'Montreal',
            'la': 'Los Angeles',
            'los angeles, ca': 'Los Angeles',
          };
          if (alias[l]) return alias[l];
          const base = s.split(',')[0].trim();
          return base.replace(/\b\w/g, (c)=>c.toUpperCase());
        };

        const bySource = {};
        for (const r of perSourceCity) {
          const src = normalizeSourceName(r.source);
          if (!bySource[src]) bySource[src] = { source: src, totals: { totalUpcoming: 0, contributedUpcoming: 0, edmUpcoming: 0, withNG: 0, withAP: 0, vibeReady: 0, vibeBest: 0 }, cityMap: new Map() };
          bySource[src].totals.totalUpcoming += r.totalUpcoming;
          bySource[src].totals.contributedUpcoming += r.contributedUpcoming || 0;
          bySource[src].totals.edmUpcoming += r.edmUpcoming;
          bySource[src].totals.withNG += r.withNG;
          bySource[src].totals.withAP += r.withAP;
          bySource[src].totals.vibeReady += r.vibeReady;
          bySource[src].totals.vibeBest += r.vibeBest;

          const cityKey = normalizeCityName(r.city);
          if (!bySource[src].cityMap.has(cityKey)) {
            bySource[src].cityMap.set(cityKey, { city: cityKey, sums: { totalUpcoming: 0, contributedUpcoming: 0, edmUpcoming: 0, withNG: 0, withAP: 0, vibeReady: 0, vibeBest: 0 } });
          }
          const entry = bySource[src].cityMap.get(cityKey);
          entry.sums.totalUpcoming += r.totalUpcoming;
          entry.sums.contributedUpcoming += r.contributedUpcoming || 0;
          entry.sums.edmUpcoming += r.edmUpcoming;
          entry.sums.withNG += r.withNG;
          entry.sums.withAP += r.withAP;
          entry.sums.vibeReady += r.vibeReady;
          entry.sums.vibeBest += r.vibeBest;
        }

  sourceMonitoring = Object.values(bySource).map(s => {
          const t = s.totals;
          const coverage = {
            normalizedGenresPct: t.totalUpcoming ? Math.round((t.withNG / t.totalUpcoming) * 100) : 0,
            audioProfilePct: t.totalUpcoming ? Math.round((t.withAP / t.totalUpcoming) * 100) : 0,
            vibeReadyPct: t.totalUpcoming ? Math.round((t.vibeReady / t.totalUpcoming) * 100) : 0,
            vibeBestPct: t.totalUpcoming ? Math.round((t.vibeBest / t.totalUpcoming) * 100) : 0,
          };
          const notReady = {
            missingNormalizedGenres: Math.max(0, (t.totalUpcoming || 0) - (t.withNG || 0)),
            missingAudioProfile: Math.max(0, (t.totalUpcoming || 0) - (t.withAP || 0)),
            notReadyCount: Math.max(0, (t.totalUpcoming || 0) - (t.vibeReady || 0))
          };

          const cityRows = Array.from(s.cityMap.values()).map(({ city, sums }) => {
            const cov = {
              normalizedGenresPct: sums.totalUpcoming ? Math.round((sums.withNG / sums.totalUpcoming) * 100) : 0,
              audioProfilePct: sums.totalUpcoming ? Math.round((sums.withAP / sums.totalUpcoming) * 100) : 0,
              vibeReadyPct: sums.totalUpcoming ? Math.round((sums.vibeReady / sums.totalUpcoming) * 100) : 0,
              vibeBestPct: sums.totalUpcoming ? Math.round((sums.vibeBest / sums.totalUpcoming) * 100) : 0,
            };
            return {
              city,
              counts: { totalUpcoming: sums.totalUpcoming, contributedUpcoming: sums.contributedUpcoming || 0, edmUpcoming: sums.edmUpcoming, vibeReady: sums.vibeReady, vibeBest: sums.vibeBest },
              coverage: cov,
              readinessGapPct: 100 - cov.vibeReadyPct,
            };
          });

          const totalWeight = cityRows.reduce((acc, c) => acc + (c.counts.edmUpcoming || c.counts.totalUpcoming || 0), 0) || 0;
          const allocationPlan = {
            policy: 'proportional-by-edm',
            totalWeight,
            cities: cityRows.map(c => ({ city: c.city, weight: (c.counts.edmUpcoming || c.counts.totalUpcoming || 0) || 0 })).sort((a,b)=>b.weight-a.weight)
          };
          const key = normalizeSourceName(s.source);
          const rl = rlBySource[key] || { recentRateLimitedCount60m: 0, recentRateLimitedCount15m: 0 };
          const thr = throttleBySource[key] || null;
          const contributedTotal = contributionsOverallMap[key] || t.contributedUpcoming || 0;
          const cityContribMap = contributionsBySourceCity[key] || {};
          // Compute a recommended action hint per source
          let recommended = null;
          const catTop = (errorInsights.categories || [])[0]?.category;
          if (rl.recentRateLimitedCount15m > 0 || catTop === 'rate_limited') {
            recommended = { key: 'backoff_x2', label: 'Adjust rate ×2', reason: 'recent 429s detected' };
          } else if ((notReady.missingNormalizedGenres || 0) > (notReady.missingAudioProfile || 0)) {
            recommended = { key: 'backfill_genres', label: 'Backfill genres', reason: 'most events lack genres' };
          } else if ((notReady.missingAudioProfile || 0) > 0) {
            recommended = { key: 'recompute_audio', label: 'Recompute audio', reason: 'most events lack audio' };
          }
          return {
            source: key,
            totals: { totalUpcoming: t.totalUpcoming, contributedUpcoming: contributedTotal, edmUpcoming: t.edmUpcoming },
            presence: { primaryUpcoming: t.totalUpcoming, contributedUpcoming: contributedTotal, combinedUpcoming: (t.totalUpcoming || 0) + (contributedTotal || 0) },
            coverage,
            notReady,
            readinessGapPct: 100 - coverage.vibeReadyPct,
            vibeGaps: gapsBySource[key]?.gaps || null,
            readinessPresence: gapsBySource[key]?.totals || null,
            rateLimit: { ...rl, throttleRequest: thr },
            recommendedAction: recommended,
            allocationPlan,
            worker: heartbeatBySource[key] || null,
            cities: cityRows.map(c => ({
              ...c,
              counts: { ...c.counts, contributedUpcoming: cityContribMap[c.city] || c.counts.contributedUpcoming || 0 }
            })).sort((a,b)=> (b.counts.totalUpcoming - a.counts.totalUpcoming))
          };
        }).sort((a,b)=> b.totals.totalUpcoming - a.totals.totalUpcoming);

        // Add placeholder entries for sources that have an active heartbeat but currently no upcoming events
        try {
          const present = new Set(sourceMonitoring.map(x => x.source));
          for (const src of Object.keys(heartbeatBySource || {})) {
            const key = normalizeSourceName(src);
            if (present.has(key)) continue;
            const rl = { recentRateLimitedCount60m: 0, recentRateLimitedCount15m: 0 };
            const thr = null;
            sourceMonitoring.push({
              source: key,
              totals: { totalUpcoming: 0, contributedUpcoming: contributionsOverallMap[key] || 0, edmUpcoming: 0 },
              coverage: { normalizedGenresPct: 0, audioProfilePct: 0, vibeReadyPct: 0, vibeBestPct: 0 },
              readinessGapPct: 0,
              rateLimit: { ...rl, throttleRequest: thr },
              allocationPlan: { policy: 'proportional-by-edm', totalWeight: 0, cities: [] },
              worker: heartbeatBySource[key] || null,
              cities: []
            });
          }
          // Add contributors that don't have primary-source events or heartbeat, so they still appear
          for (const src of Object.keys(contributionsOverallMap || {})) {
            const key = normalizeSourceName(src);
            if (present.has(key)) continue;
            present.add(key);
            sourceMonitoring.push({
              source: key,
              totals: { totalUpcoming: 0, contributedUpcoming: contributionsOverallMap[key] || 0, edmUpcoming: 0 },
              coverage: { normalizedGenresPct: 0, audioProfilePct: 0, vibeReadyPct: 0, vibeBestPct: 0 },
              readinessGapPct: 0,
              rateLimit: { recentRateLimitedCount60m: 0, recentRateLimitedCount15m: 0, throttleRequest: null },
              allocationPlan: { policy: 'proportional-by-edm', totalWeight: 0, cities: [] },
              worker: heartbeatBySource[key] || null,
              cities: []
            });
          }
          // Keep deterministic ordering: by totalUpcoming desc, then source name
          sourceMonitoring.sort((a,b)=> {
            if (b.totals.totalUpcoming !== a.totals.totalUpcoming) return b.totals.totalUpcoming - a.totals.totalUpcoming;
            return String(a.source||'').localeCompare(String(b.source||''));
          });
        } catch {}

      } catch {}
    } catch {}

    // Compute overall health label derived from counts
    const health = (() => {
      const green = '#22c55e', orange = '#f59e0b', red = '#ef4444';
      const { error = 0, stalled = 0, backlog = 0, pending = 0, totalTracked = 0 } = citySummary || {};
      const rateLimitedCount = (errorInsights?.categories || []).find(c=>c.category==='rate_limited')?.count || 0;
      const hasPermanent = (errorInsights?.permanentCount || 0) > 0;
      const hasTransient = (errorInsights?.transientCount || 0) > 0;

      if ((error > 0) || (stalled > 0) || hasPermanent) {
        const reason = [
          error > 0 ? `${error} error${error!==1?'s':''}` : null,
          stalled > 0 ? `${stalled} stalled` : null,
          hasPermanent ? `${errorInsights.permanentCount} permanent error${errorInsights.permanentCount!==1?'s':''}` : null,
          rateLimitedCount ? `${rateLimitedCount} rate-limited` : null,
        ].filter(Boolean).join(' • ');
        return { status: 'Critical', color: red, reason };
      }
      if ((backlog > 5) || (pending > Math.max(2, Math.ceil(totalTracked * 0.2))) || hasTransient) {
        const reason = [
          backlog > 5 ? `${backlog} backlog` : null,
          pending > 0 ? `${pending} pending` : null,
          hasTransient ? `${errorInsights.transientCount} transient error${errorInsights.transientCount!==1?'s':''}` : null,
          rateLimitedCount ? `${rateLimitedCount} rate-limited` : null,
        ].filter(Boolean).join(' • ');
        return { status: 'Degraded', color: orange, reason };
      }
      return { status: 'Healthy', color: green, reason: 'All good' };
    })();

    // Global totals (active sources are those with events); also track integrated sources (from sourceMonitoring)
    const totals = sources.reduce((acc, s) => {
      acc.totalUpcoming += s.totalUpcoming;
      acc.added24h += s.added24h;
      return acc;
    }, { totalUpcoming: 0, added24h: 0, sources: sources.length });
    try {
      if (Array.isArray(sourceMonitoring)) {
        totals.integratedSources = sourceMonitoring.length;
      }
    } catch {}

    // Readiness gap KPIs (overall, bySource, perSourceCities)
  const overallVibeReady = sources.reduce((acc, s) => acc + (s.withVibeReady || 0), 0);
  const overallVibeBest = sources.reduce((acc, s) => acc + (s.withVibeBest || 0), 0);
    const gapCount = Math.max(0, totals.totalUpcoming - overallVibeReady);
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
    const perSourceCitiesGap = (perSourceCityData || []).map(r => ({
      source: normalizeSourceName(r.source),
      city: r.city,
      totalUpcoming: r.totalUpcoming,
      edmUpcoming: r.edmUpcoming,
      enriched: { withNG: r.withNG, withAP: r.withAP, vibeReady: r.vibeReady, vibeBest: r.vibeBest },
      gapCount: Math.max(0, r.totalUpcoming - (r.vibeReady || 0)),
      gapPct: r.totalUpcoming ? Math.round(((r.totalUpcoming - (r.vibeReady || 0)) / r.totalUpcoming) * 100) : 0,
    }));
    const gapKpis = {
      overall: { totalUpcoming: totals.totalUpcoming, vibeReady: overallVibeReady, vibeBest: overallVibeBest, gapCount, gapPct },
      bySource: bySourceGap,
      perSourceCities: perSourceCitiesGap,
    };

    // Collections KPIs (combined across all sources) for Overview
    const withNormalizedGenresSum = sources.reduce((a,s)=> a + (s.withNormalizedGenres || 0), 0);
    const withAudioProfileSum = sources.reduce((a,s)=> a + (s.withAudioProfile || 0), 0);
    const withArtistsSum = sources.reduce((a,s)=> a + (s.withArtists || 0), 0);
    const edmUpcomingSum = sources.reduce((a,s)=> a + (s.edmUpcoming || 0), 0);
    const collectionsCombined = {
      totals: {
        totalUpcoming: totals.totalUpcoming,
        edmUpcoming: edmUpcomingSum,
        withNormalizedGenres: withNormalizedGenresSum,
        withAudioProfile: withAudioProfileSum,
        withArtists: withArtistsSum,
        withVibeReady: overallVibeReady,
        withVibeBest: overallVibeBest,
      },
      coverage: {
        normalizedGenresPct: totals.totalUpcoming ? Math.round((withNormalizedGenresSum / totals.totalUpcoming) * 100) : 0,
        audioProfilePct: totals.totalUpcoming ? Math.round((withAudioProfileSum / totals.totalUpcoming) * 100) : 0,
        artistsPct: totals.totalUpcoming ? Math.round((withArtistsSum / totals.totalUpcoming) * 100) : 0,
        vibeReadyPct: totals.totalUpcoming ? Math.round((overallVibeReady / totals.totalUpcoming) * 100) : 0,
        vibeBestPct: totals.totalUpcoming ? Math.round((overallVibeBest / totals.totalUpcoming) * 100) : 0,
      },
      edmSharePct: totals.totalUpcoming ? Math.round((edmUpcomingSum / totals.totalUpcoming) * 100) : 0,
    };

    // Fair quota plan: distribute safe RPM across sources and cities by EDM/total weights
    let quotaPlan = null;
    try {
      const safeRpm = Math.max(1, Math.floor((rateLimit?.estimate?.suggestedRpm || rateLimit?.estimate?.currentRpm || 60)));
      const weightsBySource = sourceMonitoring.map(s => ({
        source: s.source,
        weight: (s.totals?.edmUpcoming || s.totals?.totalUpcoming || 0) || 0,
      })).filter(w => w.weight > 0);
      const sumW = weightsBySource.reduce((a,b)=>a+b.weight,0) || 1;
      const bySource = sourceMonitoring.map(s => {
        const w = (s.totals?.edmUpcoming || s.totals?.totalUpcoming || 0) || 0;
        const srcRpm = Math.max(0, Math.floor((w / sumW) * safeRpm));
        const totalCityWeight = s.cities.reduce((acc,c)=> acc + (c.counts.edmUpcoming || c.counts.totalUpcoming || 0), 0) || 1;
        const cities = s.cities.map(c => {
          const cw = (c.counts.edmUpcoming || c.counts.totalUpcoming || 0) || 0;
          const cityRpm = Math.max(0, Math.floor((cw / totalCityWeight) * srcRpm));
          return { city: c.city, rpm: cityRpm };
        }).sort((a,b)=> b.rpm - a.rpm);
        return { source: s.source, rpm: srcRpm, cities };
      }).sort((a,b)=> b.rpm - a.rpm);
      quotaPlan = { safeRpm, bySource };
    } catch {}

    // User profile metrics (potential personalization/enrichment blockers)
    let profiles = {
      userProfilesCount: 0,
      soundProfilesTotal: 0,
      soundProfilesWithBaseline: 0,
      soundBaselineCoveragePct: 0,
      tasteProgressCounts: {},
      profileRequests24h: 0,
    };
    try {
      const [userProfilesCount, soundProfilesTotal, soundProfilesWithBaseline, tasteAgg, req24h] = await Promise.all([
        userProfilesCol.countDocuments({}),
        soundProfilesCol.countDocuments({}),
        soundProfilesCol.countDocuments({ $or: [ { soundPreferences: { $exists: true } }, { soundCharacteristicsSummary: { $exists: true } }, { soundCharacteristics: { $exists: true } } ] }),
        tasteProgressCol.aggregate([
          { $group: { _id: { $ifNull: ['$status','unknown'] }, count: { $sum: 1 } } },
          { $project: { _id: 0, status: '$_id', count: 1 } }
        ]).toArray(),
        profileReqCol.countDocuments({ requestedAt: { $gte: since24h } })
      ]);
      const tasteProgressCounts = (tasteAgg || []).reduce((acc, r) => { acc[r.status] = r.count; return acc; }, {});
  // Prefer denominator = userProfilesCount when available; else fall back to soundProfilesTotal
  const denom = userProfilesCount || soundProfilesTotal || 0;
  const soundBaselineCoveragePct = denom ? Math.round((soundProfilesWithBaseline / denom) * 100) : 0;
      profiles = {
        userProfilesCount,
        soundProfilesTotal,
        soundProfilesWithBaseline,
        soundBaselineCoveragePct,
        tasteProgressCounts,
        profileRequests24h: req24h,
      };
    } catch {}

    // Artist coverage for upcoming events: unique artist names present vs covered in artistGenres
    let artistCoverage = { totalDistinct: 0, coveredDistinct: 0, missingDistinct: 0, coveragePct: 0 };
    try {
      const cursor = eventsCol.find(upcomingMatchExpr(now), { projection: { artists: 1 } });
      const namesSet = new Set();
      const limitScan = 20000; // safety cap
      let scanned = 0;
      while (await cursor.hasNext()) {
        const doc = await cursor.next();
        scanned++;
        if (scanned > limitScan) break;
        const arr = Array.isArray(doc?.artists) ? doc.artists : [];
        for (const a of arr) {
          const s = String(typeof a === 'object' ? (a?.name || a) : a).trim();
          if (s) namesSet.add(s);
        }
      }
      const names = Array.from(namesSet).slice(0, 5000); // cap for $in
      let coveredSet = new Set();
      if (names.length) {
        const matches = await artistGenresCol.find({
          $or: [
            { name: { $in: names } },
            { artist: { $in: names } },
            { artistName: { $in: names } }
          ]
        }).project({ name: 1, artist: 1, artistName: 1 }).toArray();
        const namesLookup = new Set(names);
        for (const m of matches) {
          for (const f of ['name','artist','artistName']) {
            const v = m?.[f];
            if (typeof v === 'string' && namesLookup.has(v)) coveredSet.add(v);
          }
        }
      }
      const totalDistinct = namesSet.size;
      const coveredDistinct = coveredSet.size;
      const missingDistinct = Math.max(0, totalDistinct - coveredDistinct);
      const coveragePct = totalDistinct ? Math.round((coveredDistinct / totalDistinct) * 100) : 0;
      artistCoverage = { totalDistinct, coveredDistinct, missingDistinct, coveragePct };
    } catch {}

    return res.status(200).json({
      ok: true,
      schemaVersion: 2,
      signature: 'pipeline-health:v2',
      generatedAt: new Date().toISOString(),
      totals,
      sources,
  queue,
  citySummary,
      health,
      errorInsights,
      rateLimit,
      sourceMonitoring,
      gapKpis,
      collectionsCombined,
      quotaPlan,
      profiles,
      artistCoverage,
      mergedAwayBySource,
      musicApis: musicApiConfigSummary(),
    });
  } catch (e) {
    return res.status(500).json({ ok: false, error: e.message });
  }
}
 