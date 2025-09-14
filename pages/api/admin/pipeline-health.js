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

    const now = new Date();
    const since24h = new Date(Date.now() - 24*60*60*1000);

    // Aggregate upcoming KPIs by dynamic source, including EDM share
    const edmRegexList = [
      'house','techno','trance','dubstep','drum','dnb','bass','electro','progressive','hardstyle','psytrance','tech house','deep house'
    ];
    const upcomingKpis = await eventsCol.aggregate([
      { $match: upcomingMatchExpr(now) },
      { $group: {
          _id: { $ifNull: ['$source', 'unknown'] },
          totalUpcoming: { $sum: 1 },
          withNormalizedGenres: {
            $sum: {
              $cond: [
                { $gt: [ { $size: { $ifNull: ['$normalizedGenres', []] } }, 0 ] },
                1, 0
              ]
            }
          },
          withAudioProfile: {
            $sum: {
              $cond: [
                { $gt: [ { $size: { $objectToArray: { $ifNull: ['$musicApiData.audioProfile', {}] } } }, 0 ] },
                1, 0
              ]
            }
          },
          withArtists: {
            $sum: {
              $cond: [
                { $gt: [ { $size: { $ifNull: ['$artists', []] } }, 0 ] },
                1, 0
              ]
            }
          },
          edmUpcoming: {
            $sum: {
              $cond: [
                { $anyElementTrue: {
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
                }, 1, 0]
            }
          },
          lastUpdatedAt: { $max: '$updatedAt' },
          lastEventDate: { $max: { $ifNull: ['$startUtc', { $ifNull: ['$date', null] }] } },
        }
      },
      { $project: {
          source: '$_id',
          _id: 0,
          totalUpcoming: 1,
          withNormalizedGenres: 1,
          withAudioProfile: 1,
          withArtists: 1,
          edmUpcoming: 1,
          lastUpdatedAt: 1,
          lastEventDate: 1,
        }
      },
      { $sort: { source: 1 } }
    ]).toArray();

    // Recent adds in last 24h by source
    const recentAdds = await eventsCol.aggregate([
      { $match: { createdAt: { $gte: since24h } } },
      { $group: { _id: { $ifNull: ['$source', 'unknown'] }, added24h: { $sum: 1 } } },
      { $project: { source: '$_id', _id: 0, added24h: 1 } }
    ]).toArray();
    const addsMap = new Map(recentAdds.map(r => [r.source, r.added24h]));

    // Merge adds into KPIs
    // Build 7d trend of added events per source
    const sevenDaysAgo = new Date(Date.now() - 7*24*60*60*1000);
    const trend7dAgg = await eventsCol.aggregate([
      { $match: { createdAt: { $gte: sevenDaysAgo } } },
      { $project: {
          source: { $ifNull: ['$source','unknown'] },
          day: { $dateToString: { format: '%Y-%m-%d', date: '$createdAt' } }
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

    const sources = upcomingKpis.map(s => ({
      ...s,
      added24h: addsMap.get(s.source) || 0,
      edmSharePct: s.totalUpcoming ? Math.round((s.edmUpcoming / s.totalUpcoming) * 100) : 0,
      trend7d: Array.isArray(trendMap[s.source]) ? trendMap[s.source] : [],
      coverage: {
        normalizedGenresPct: s.totalUpcoming ? Math.round((s.withNormalizedGenres / s.totalUpcoming) * 100) : 0,
        audioProfilePct: s.totalUpcoming ? Math.round((s.withAudioProfile / s.totalUpcoming) * 100) : 0,
        artistsPct: s.totalUpcoming ? Math.round((s.withArtists / s.totalUpcoming) * 100) : 0,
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

    // Global totals
    const totals = sources.reduce((acc, s) => {
      acc.totalUpcoming += s.totalUpcoming;
      acc.added24h += s.added24h;
      return acc;
    }, { totalUpcoming: 0, added24h: 0, sources: sources.length });

    return res.status(200).json({
      ok: true,
      generatedAt: new Date().toISOString(),
      totals,
      sources,
      queue,
      musicApis: musicApiConfigSummary(),
    });
  } catch (e) {
    return res.status(500).json({ ok: false, error: e.message });
  }
}
