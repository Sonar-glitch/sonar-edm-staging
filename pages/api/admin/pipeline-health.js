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
    }
  };
}

// Helper expressions reused in aggregations
const upcomingMatchExpr = (now) => ({
  $or: [
    { startUtc: { $gte: now } },
    { date: { $gte: now } },
    { startLocal: { $gte: now } }
  ]
});

export default async function handler(req, res) {
  try {
    const session = await getServerSession(req, res, authOptions);
    if (!(await isAdmin(session))) return res.status(403).json({ error: 'Forbidden' });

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
      'house','techno','trance','dubstep','drum','dnb','bass','electro','progressive','hardstyle','psytrance','tech house','deep house'
    ];
    const upcomingKpis = await eventsCol.aggregate([
      { $match: upcomingMatchExpr(now) },
      { $project: {
          source: { $ifNull: ['$source','unknown'] },
          hasNG: { $gt: [ { $size: { $ifNull: ['$normalizedGenres', []] } }, 0 ] },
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
          isEDM: {
            $anyElementTrue: {
              $map: {
                input: { $ifNull: ['$normalizedGenres', []] },
                as: 'g',
                in: {
                  $regexMatch: {
                    input: { $toString: '$$g' },
                    regex: new RegExp(edmRegexList.join('|'), 'i')
                  }
                }
              }
            }
          },
          lastUpdatedAt: { $ifNull: ['$updatedAt', { $ifNull: ['$meta.lastUpsert', { $ifNull: ['$createdAt', null] }] } ] },
          lastEventDate: { $ifNull: ['$startUtc', { $ifNull: ['$date', null] }] }
        }
      },
      { $group: {
          _id: '$source',
          totalUpcoming: { $sum: 1 },
          withNormalizedGenres: { $sum: { $cond: ['$hasNG', 1, 0] } },
          withAudioProfile: { $sum: { $cond: ['$hasAP', 1, 0] } },
          withArtists: { $sum: { $cond: [ { $gt: ['$artistCount', 0] }, 1, 0 ] } },
          withVibeReady: { $sum: { $cond: [ { $or: ['$hasNG', '$hasAP'] }, 1, 0 ] } },
          withVibeBest: { $sum: { $cond: [ { $and: ['$hasNG', '$hasAP'] }, 1, 0 ] } },
          edmUpcoming: { $sum: { $cond: ['$isEDM', 1, 0] } },
          lastUpdatedAt: { $max: '$lastUpdatedAt' },
          lastEventDate: { $max: '$lastEventDate' }
        }
      },
      { $project: {
          source: '$_id', _id: 0,
          totalUpcoming: 1,
          withNormalizedGenres: 1,
          withAudioProfile: 1,
          withArtists: 1,
          withVibeReady: 1,
          withVibeBest: 1,
          edmUpcoming: 1,
          lastUpdatedAt: 1,
          lastEventDate: 1
        }
      },
      { $sort: { source: 1 } }
    ]).toArray();

    // Recent adds in last 24h by source (coalesced timestamp in case createdAt wasn't set by older writers)
    const recentAdds = await eventsCol.aggregate([
      { $addFields: {
          coalescedTs: { $ifNull: [ '$createdAt', { $ifNull: [ '$updatedAt', { $ifNull: [ '$meta.lastUpsert', null ] } ] } ] }
        }
      },
      { $match: { coalescedTs: { $gte: since24h } } },
      { $group: { _id: { $ifNull: ['$source', 'unknown'] }, added24h: { $sum: 1 } } },
      { $project: { source: '$_id', _id: 0, added24h: 1 } }
    ]).toArray();
    const addsMap = new Map(recentAdds.map(r => [r.source, r.added24h]));

    // Merge adds into KPIs
    // Build 7d trend of added events per source
    const sevenDaysAgo = new Date(Date.now() - 7*24*60*60*1000);
    const trend7dAgg = await eventsCol.aggregate([
      { $addFields: {
          coalescedTs: { $ifNull: [ '$createdAt', { $ifNull: [ '$updatedAt', { $ifNull: [ '$meta.lastUpsert', null ] } ] } ] }
        }
      },
      { $match: { coalescedTs: { $gte: sevenDaysAgo } } },
      { $project: {
          source: { $ifNull: ['$source','unknown'] },
          day: { $dateToString: { format: '%Y-%m-%d', date: '$coalescedTs' } }
        }
      },
      { $group: { _id: { source: '$source', day: '$day' }, count: { $sum: 1 } } },
      { $project: { _id:0, source: '$_id.source', day: '$_id.day', count: 1 } },
      { $sort: { day: 1 } }
    ]).toArray();
    const trendMap = trend7dAgg.reduce((acc, r) => {
      if (!acc[r.source]) acc[r.source] = [];
      acc[r.source].push({ day: r.day, count: r.count });
      return acc;
    }, {});

    // Build 30d trend of added events per source
    const thirtyDaysAgo = new Date(Date.now() - 30*24*60*60*1000);
    const trend30dAgg = await eventsCol.aggregate([
      { $addFields: {
          coalescedTs: { $ifNull: [ '$createdAt', { $ifNull: [ '$updatedAt', { $ifNull: [ '$meta.lastUpsert', null ] } ] } ] }
        }
      },
      { $match: { coalescedTs: { $gte: thirtyDaysAgo } } },
      { $project: {
          source: { $ifNull: ['$source','unknown'] },
          day: { $dateToString: { format: '%Y-%m-%d', date: '$coalescedTs' } }
        }
      },
      { $group: { _id: { source: '$source', day: '$day' }, count: { $sum: 1 } } },
      { $project: { _id:0, source: '$_id.source', day: '$_id.day', count: 1 } },
      { $sort: { day: 1 } }
    ]).toArray();
    const trend30Map = trend30dAgg.reduce((acc, r) => {
      if (!acc[r.source]) acc[r.source] = [];
      acc[r.source].push({ day: r.day, count: r.count });
      return acc;
    }, {});

    const sources = upcomingKpis.map(s => ({
      ...s,
      added24h: addsMap.get(s.source) || 0,
      edmSharePct: s.totalUpcoming ? Math.round((s.edmUpcoming / s.totalUpcoming) * 100) : 0,
      edmShareWithinNGPct: s.withNormalizedGenres ? Math.round((s.edmUpcoming / s.withNormalizedGenres) * 100) : 0,
      trend7d: Array.isArray(trendMap[s.source]) ? trendMap[s.source] : [],
      trend30d: Array.isArray(trend30Map[s.source]) ? trend30Map[s.source] : [],
      coverage: {
        normalizedGenresPct: s.totalUpcoming ? Math.round((s.withNormalizedGenres / s.totalUpcoming) * 100) : 0,
        audioProfilePct: s.totalUpcoming ? Math.round((s.withAudioProfile / s.totalUpcoming) * 100) : 0,
        artistsPct: s.totalUpcoming ? Math.round((s.withArtists / s.totalUpcoming) * 100) : 0,
        vibeReadyPct: s.totalUpcoming ? Math.round((s.withVibeReady / s.totalUpcoming) * 100) : 0,
        vibeBestPct: s.totalUpcoming ? Math.round((s.withVibeBest / s.totalUpcoming) * 100) : 0
      }
    }));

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
    let rateLimit = { observed: false, windowMinutes: 60, recentRateLimitedCount60m: 0, recentRateLimitedCount15m: 0, providers: [], lastRateLimitedAt: null, backoffFactors: [2,4], cooldownMinutes: 15, throttleRequest: null };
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
        .project({ city: 1, status: 1, requestedAt: 1, lastRequestedAt: 1, processingStartedAt: 1, completedAt: 1, errorMessage: 1 })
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
        if (q.errorMessage) errors.push(q.errorMessage);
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
        { name: 'Ticketmaster', re: /ticketmaster/i },
        { name: 'EDMtrain', re: /edm ?train/i },
        { name: 'Resident Advisor', re: /resident\s*advisor|ra\b/i },
        { name: 'Bandsintown', re: /bands\s*in\s*town|bandsintown/i },
        { name: 'Songkick', re: /songkick/i },
        { name: 'Eventbrite', re: /eventbrite/i },
      ];
      const provCounts = provPatterns.map(p => ({ name: p.name, count60: 0, count15: 0 }));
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

    // Global totals
    const totals = sources.reduce((acc, s) => {
      acc.totalUpcoming += s.totalUpcoming;
      acc.added24h += s.added24h;
      return acc;
    }, { totalUpcoming: 0, added24h: 0, sources: sources.length });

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
      generatedAt: new Date().toISOString(),
      totals,
      sources,
  queue,
  citySummary,
      health,
      errorInsights,
      rateLimit,
      profiles,
      artistCoverage,
      musicApis: musicApiConfigSummary(),
    });
  } catch (e) {
    return res.status(500).json({ ok: false, error: e.message });
  }
}
