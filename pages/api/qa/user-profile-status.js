// QA endpoint: summarizes whether the current user's taste profile exists and why the dashboard might show demo/limited data
// Safe: read-only by default. Add ?rebuild=1 to queue a background rebuild marker (no immediate heavy work here).

import { getServerSession } from 'next-auth/next';
import { authOptions } from '../../auth/[...nextauth]';
const { connectToDatabase } = require('../../../lib/mongodb');

export default async function handler(req, res) {
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' });

  try {
    const session = await getServerSession(req, res, authOptions);
    if (!session || !session.user) {
      return res.status(401).json({ error: 'Unauthorized' });
    }

    const { db } = await connectToDatabase();
    const rawUserId = session.user.id || session.user.email;
    const userId = (rawUserId || '').toString().trim();
    const normalizedEmail = (session.user.email || '').toLowerCase().trim();

    // Helper to derive tracksAnalyzed even if counts are missing
    const deriveTracks = (doc) => {
      if (!doc) return 0;
      const tg = Array.isArray(doc.topGenres) ? doc.topGenres : [];
      const sumCounts = tg.reduce((a, g) => a + (typeof g.count === 'number' ? g.count : 0), 0);
      let derived = doc.tracksAnalyzed || doc.trackCount || sumCounts;
      if (!derived && tg.length > 0) {
        const withSignals = tg.filter(g => (
          typeof g.weight === 'number' || typeof g.pct === 'number' || typeof g.score === 'number' ||
          typeof g.plays === 'number' || typeof g.listens === 'number' || (typeof g.count === 'number' && g.count > 0)
        )).length;
        const MIN_REAL_TRACKS = +(process.env.MIN_REAL_TRACKS || 5);
        if (withSignals >= 3 || tg.length >= 3) {
          derived = Math.max(MIN_REAL_TRACKS, withSignals || (tg.length * 2));
        } else {
          derived = Math.max(2, withSignals || tg.length);
        }
      }
      return derived || 0;
    };

    const MIN_REAL_TRACKS = +(process.env.MIN_REAL_TRACKS || 5);
    const graceWindow = new Date(Date.now() - 15 * 60 * 1000);

    // Fresh cache lookup
    const cached = await db.collection('user_sound_profiles').findOne({
      $and: [
        { $or: [ { expiresAt: { $gt: graceWindow } }, { expiresAt: { $exists: false } }, { profileBuiltAt: { $gt: new Date(Date.now() - 30*24*60*60*1000) } } ] },
        { $or: [ { userId }, { userId: normalizedEmail }, { email: normalizedEmail }, { email: session.user.email } ] }
      ]
    });

    // Any cache doc (even stale) for extra context
    const anyCache = cached || await db.collection('user_sound_profiles').findOne({
      $or: [ { userId }, { userId: normalizedEmail }, { email: normalizedEmail }, { email: session.user.email } ]
    });

    const userProfile = await db.collection('userProfiles').findOne({
      $or: [ { email: normalizedEmail }, { email: session.user.email }, { userId: normalizedEmail }, { userId: session.user.email }, { userId } ]
    });

    const deriveSoundFlags = (doc) => {
      if (!doc) return { soundFieldUsed: 'none', soundNumericKeys: [], hasSoundSignals: false };
      const rawSound = (doc.soundCharacteristics && typeof doc.soundCharacteristics === 'object')
        ? doc.soundCharacteristics
        : (doc.soundPreferences && typeof doc.soundPreferences === 'object')
          ? doc.soundPreferences
          : (doc.soundCharacteristicsSummary && typeof doc.soundCharacteristicsSummary === 'object')
            ? doc.soundCharacteristicsSummary
            : null;
      const soundFieldUsed = rawSound ? (doc.soundCharacteristics ? 'soundCharacteristics' : (doc.soundPreferences ? 'soundPreferences' : (doc.soundCharacteristicsSummary ? 'soundCharacteristicsSummary' : 'none'))) : 'none';
      const soundNumericKeys = rawSound ? Object.keys(rawSound).filter(k => typeof rawSound[k] === 'number') : [];
      const hasSoundSignals = soundNumericKeys.filter(k => ['energy','danceability','valence','acousticness','acoustic'].includes(k)).length >= 3;
      return { soundFieldUsed, soundNumericKeys, hasSoundSignals };
    };

    const tracksAnalyzed = deriveTracks(anyCache);
    const hasRealData = tracksAnalyzed >= MIN_REAL_TRACKS;
    const topGenresArray = Array.isArray(anyCache?.topGenres) ? anyCache.topGenres : [];
    const hasGenreSignals = topGenresArray.length >= 3 || (topGenresArray.length > 0 && tracksAnalyzed > 0);
    const { soundFieldUsed, soundNumericKeys, hasSoundSignals } = deriveSoundFlags(anyCache);
    const seasonalReal = !!(anyCache?.seasonalProfile && anyCache.seasonalProfile.profile && Object.keys(anyCache.seasonalProfile.profile).length >= 2 && (hasRealData || hasGenreSignals));

    const flags = {
      spotifyReal: hasGenreSignals,
      soundReal: hasSoundSignals,
      seasonalReal,
      aggregatedDemo: !(hasGenreSignals || hasSoundSignals || seasonalReal),
      soundFieldUsed,
      soundNumericKeys,
      tracksAnalyzed,
      MIN_REAL_TRACKS,
      cacheFresh: !!cached,
    };

    // Optionally queue a rebuild marker
    if (req.query.rebuild === '1' && !cached) {
      await db.collection('profile_rebuild_requests').updateOne(
        { userId },
        { $set: { userId, requestedAt: new Date(), reason: 'QA_REBUILD_REQUEST' } },
        { upsert: true }
      );
      flags.rebuildQueued = true;
    }

    const resp = {
      session: {
        email: normalizedEmail,
        userId,
      },
      collections: {
        user_sound_profiles: {
          present: !!anyCache,
          fresh: !!cached,
          id: anyCache?._id || null,
          createdAt: anyCache?.createdAt || null,
          profileBuiltAt: anyCache?.profileBuiltAt || null,
          expiresAt: anyCache?.expiresAt || null,
          topGenresLen: Array.isArray(anyCache?.topGenres) ? anyCache.topGenres.length : 0,
          weeklyDeltasPresent: !!anyCache?.weeklyDeltas,
          seasonalProfilePresent: !!anyCache?.seasonalProfile,
        },
        userProfiles: {
          present: !!userProfile,
          id: userProfile?._id || null,
          topGenresLen: Array.isArray(userProfile?.topGenres) ? userProfile.topGenres.length : (Array.isArray(userProfile?.genres) ? userProfile.genres.length : 0),
          hasAudioFeatures: !!userProfile?.audioFeatures,
          updatedAt: userProfile?.updatedAt || userProfile?.createdAt || null,
        }
      },
      flags,
      likelyRootCause: inferRootCause(flags, anyCache, userProfile),
      nextActions: suggestNextActions(flags, anyCache, userProfile),
    };

    return res.status(200).json(resp);
  } catch (err) {
    return res.status(500).json({ error: 'Internal error', message: err?.message });
  }
}

function inferRootCause(flags, cacheDoc, userProfile) {
  if (!cacheDoc && !userProfile) return 'NO_PROFILE_DOCUMENTS';
  if (!cacheDoc && userProfile) return 'CACHE_MISS_BUT_USERPROFILE_PRESENT';
  if (cacheDoc && flags.tracksAnalyzed === 0) return 'CACHE_PRESENT_ZERO_TRACKS';
  if (cacheDoc && flags.aggregatedDemo) return 'INSUFFICIENT_SIGNALS_IN_CACHE';
  return 'UNKNOWN';
}

function suggestNextActions(flags, cacheDoc, userProfile) {
  const actions = [];
  if (!cacheDoc && !userProfile) {
    actions.push('Run onboarding to collect Spotify top tracks and build initial profile.');
  }
  if (!cacheDoc && userProfile) {
    actions.push('Queue rebuild to materialize user_sound_profiles from userProfiles.');
  }
  if (cacheDoc && flags.tracksAnalyzed === 0) {
    actions.push('Rebuild: topGenres have no counts; compute trackCount from Spotify top tracks.');
  }
  if (cacheDoc && !flags.soundReal) {
    actions.push(`Add sound characteristics via Essentia (field used: ${flags.soundFieldUsed}).`);
  }
  if (flags.aggregatedDemo) {
    actions.push('Until rebuild finishes, dashboard will show Demo/Limited labels.');
  }
  return actions;
}
