import { getServerSession } from 'next-auth/next';
import { authOptions } from '../auth/[...nextauth]';
import { isAdmin } from '../../../lib/admin';
import { connectToDatabase as sharedConnect } from '../../../lib/mongodb';

const DB_NAME = process.env.MONGODB_DB || 'sonar';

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

const EDMTRAIN_RE = /edm\s*train/i;

export default async function handler(req, res) {
  try {
    const session = await getServerSession(req, res, authOptions);
    if (!(await isAdmin(session))) return res.status(403).json({ error: 'Forbidden' });

    const { client } = await sharedConnect();
    const db = client.db(DB_NAME);
    const eventsCol = db.collection('events_unified');
    const artistGenresCol = db.collection('artistGenres');

    const now = new Date();
    const {
      city,
      limit: limitStr,
      upcomingOnly: upcomingOnlyStr,
      includeMerged: includeMergedStr,
    } = req.query || {};

    const limit = Math.max(10, Math.min(500, Number(limitStr) || 200));
    const upcomingOnly = (String(upcomingOnlyStr || 'true').toLowerCase() !== 'false');
    const includeMerged = (String(includeMergedStr || 'true').toLowerCase() !== 'false');

    const match = {};
    if (upcomingOnly) Object.assign(match, upcomingMatchExpr(now));

    // Filter: events from EDMtrain as primary source OR contributed by EDMtrain
    const srcOrContributor = includeMerged
      ? { $or: [ { source: { $regex: EDMTRAIN_RE } }, { contributors: { $elemMatch: { $regex: EDMTRAIN_RE } } } ] }
      : { source: { $regex: EDMTRAIN_RE } };
    Object.assign(match, srcOrContributor);

    if (city) {
      // case-insensitive city filter
      Object.assign(match, { 'venue.city': { $regex: new RegExp(`^${String(city).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i') } });
    }

    // Derive fields needed for readiness analysis
    const proj = {
      _id: 1,
      name: 1,
      date: 1,
      startUtc: 1,
      venue: { name: 1, city: 1 },
      source: 1,
      contributors: { $ifNull: ['$contributors', []] },
      normalizedGenres: { $ifNull: ['$normalizedGenres', []] },
      genres: { $ifNull: ['$genres', []] },
      musicApiData: 1,
      soundProfile: 1,
      urls: { $ifNull: ['$urls', []] },
      artists: 1,
      artistList: 1,
    };

    const addDerived = {
      $addFields: {
        hasNG: { $gt: [ { $size: '$normalizedGenres' }, 0 ] },
        hasAP: {
          $or: [
            { $gt: [ { $size: { $objectToArray: { $ifNull: ['$musicApiData.audioProfile', {}] } } }, 0 ] },
            { $gt: [ { $size: { $objectToArray: { $ifNull: ['$soundProfile', {}] } } }, 0 ] }
          ]
        },
        artistObjs: {
          $cond: [
            { $gt: [ { $size: { $ifNull: ['$artists', []] } }, 0 ] },
            { $ifNull: ['$artists', []] },
            {
              $map: {
                input: { $ifNull: ['$artistList', []] },
                as: 'n',
                in: { name: '$$n' }
              }
            }
          ]
        },
      }
    };

    const addMore = {
      $addFields: {
        artistCount: { $size: '$artistObjs' },
        artistNames: {
          $map: {
            input: '$artistObjs',
            as: 'a',
            in: { $toString: { $ifNull: ['$$a.name', ''] } }
          }
        },
        structuredIds: {
          $map: {
            input: '$artistObjs',
            as: 'a',
            in: {
              spotifyId: { $ifNull: ['$$a.spotifyId', null] },
              soundcloudUrl: { $ifNull: ['$$a.soundcloudUrl', null] },
            }
          }
        },
        structuredIdCount: {
          $size: {
            $filter: {
              input: {
                $map: {
                  input: '$artistObjs',
                  as: 'a',
                  in: {
                    $or: [
                      { $ne: ['$$a.spotifyId', null] },
                      { $ne: ['$$a.soundcloudUrl', null] }
                    ]
                  }
                }
              },
              as: 'hasId',
              cond: { $eq: ['$$hasId', true] }
            }
          }
        },
        vibeReady: {
          $or: [
            { $gt: [ { $size: '$normalizedGenres' }, 0 ] },
            { $or: [
              { $gt: [ { $size: { $objectToArray: { $ifNull: ['$musicApiData.audioProfile', {}] } } }, 0 ] },
              { $gt: [ { $size: { $objectToArray: { $ifNull: ['$soundProfile', {}] } } }, 0 ] }
            ]}
          ]
        }
      }
    };

    // Pull a working set for analysis
    const basePipeline = [
      { $match: match },
      { $project: proj },
      addDerived,
      addMore,
      { $sort: { startUtc: 1, date: 1, _id: 1 } },
      { $limit: limit }
    ];

    const docs = await eventsCol.aggregate(basePipeline).toArray();

    const totals = {
      scanned: docs.length,
      totalUpcomingEstimate: null,
      withArtists: docs.filter(d => (d.artistCount || 0) > 0).length,
      withStructuredIds: docs.filter(d => (d.structuredIdCount || 0) > 0).length,
      withNG: docs.filter(d => d.hasNG).length,
      withAP: docs.filter(d => d.hasAP).length,
      vibeReady: docs.filter(d => d.vibeReady).length,
    };

    // Estimate total upcoming count across the full set (not just limited sample)
    try {
      const countPipeline = [ { $match: match }, { $count: 'c' } ];
      const cnt = await eventsCol.aggregate(countPipeline).toArray();
      totals.totalUpcomingEstimate = cnt?.[0]?.c || 0;
    } catch {}

    // Categorize gaps for not-ready events
    const notReady = docs.filter(d => !d.vibeReady);
    const gapCounters = {
      no_artists: 0,
      artists_no_ids: 0,
      ids_no_genres: 0,
      has_ng_no_ap: 0,
    };
    const samplesByGap = {
      no_artists: [],
      artists_no_ids: [],
      ids_no_genres: [],
      has_ng_no_ap: [],
    };

    const pushSample = (key, d) => {
      if (samplesByGap[key].length < 10) {
        samplesByGap[key].push({
          id: d._id,
          name: d.name,
          city: d?.venue?.city || null,
          date: d.startUtc || d.date || null,
          artistCount: d.artistCount,
          structuredIdCount: d.structuredIdCount,
          urlsCount: Array.isArray(d.urls) ? d.urls.length : 0,
          hasNG: d.hasNG,
          hasAP: d.hasAP,
          source: d.source,
          contributors: d.contributors,
        });
      }
    };

    for (const d of notReady) {
      if ((d.artistCount || 0) === 0) { gapCounters.no_artists++; pushSample('no_artists', d); continue; }
      if ((d.structuredIdCount || 0) === 0) { gapCounters.artists_no_ids++; pushSample('artists_no_ids', d); continue; }
      if (!d.hasNG) { gapCounters.ids_no_genres++; pushSample('ids_no_genres', d); continue; }
      if (d.hasNG && !d.hasAP) { gapCounters.has_ng_no_ap++; pushSample('has_ng_no_ap', d); continue; }
    }

    // Identify top artists missing genres among ids_no_genres
    const artistFreq = {};
    for (const d of notReady) {
      if (!d.hasNG && (d.artistCount || 0) > 0) {
        for (const n of (d.artistNames || [])) {
          const k = String(n || '').trim();
          if (!k) continue;
          artistFreq[k] = (artistFreq[k] || 0) + 1;
        }
      }
    }
    const topMissingArtists = Object.entries(artistFreq)
      .sort((a,b)=>b[1]-a[1])
      .slice(0, 30)
      .map(([name,count])=>({ name, count }));

    // Probe artistGenres presence for the top missing artists (best-effort, case-insensitive)
    let missingArtistGenres = [];
    try {
      if (topMissingArtists.length) {
        const orClauses = topMissingArtists.map(a => ({ name: { $regex: new RegExp(`^${a.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i') } }));
        const found = await artistGenresCol.find({ $or: orClauses }).project({ name: 1, normalizedGenres: 1 }).toArray();
        const foundSet = new Set((found||[]).map(f => String(f.name||'').toLowerCase()));
        missingArtistGenres = topMissingArtists
          .filter(a => !foundSet.has(a.name.toLowerCase()))
          .slice(0, 30);
      }
    } catch {}

    // Field presence matrix to spot ingest gaps
    const presenceMatrix = {
      urlsPresent: docs.filter(d => Array.isArray(d.urls) && d.urls.length > 0).length,
      anySpotifyIds: docs.filter(d => (d.artistObjs||[]).some(a => a.spotifyId)).length,
      anySoundcloudUrls: docs.filter(d => (d.artistObjs||[]).some(a => a.soundcloudUrl)).length,
      rawGenresPresent: docs.filter(d => Array.isArray(d.genres) && d.genres.length > 0).length,
    };

    const suggestions = [];
    if (gapCounters.no_artists > 0) suggestions.push('Improve artist extraction for EDMtrain events (titles/lineups to artists).');
    if (gapCounters.artists_no_ids > 0) suggestions.push('Backfill structured IDs (Spotify/SoundCloud) for extracted artists.');
    if (gapCounters.ids_no_genres > 0) suggestions.push('Ensure artistGenres mapping exists for extracted artists; run genre backfill.');
    if (gapCounters.has_ng_no_ap > 0) suggestions.push('Optional: add audio profiles for higher Vibe Best coverage.');

    return res.status(200).json({
      params: { city: city || null, limit, upcomingOnly, includeMerged },
      totals,
      gaps: gapCounters,
      presenceMatrix,
      topMissingArtists,
      missingArtistGenres, // subset of topMissingArtists not present in artistGenres
      samplesByGap,
    });
  } catch (e) {
    console.error('audit-edmtrain-readiness error', e);
    return res.status(500).json({ error: 'Internal error', detail: String(e && e.message || e) });
  }
}
