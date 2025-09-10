// Diagnostic endpoint: Inspect Essentia processing status for the current user
// Returns whether a baseline exists, when it was last updated, recent queue requests, and env readiness signals

import { getServerSession } from 'next-auth/next';
import { authOptions } from '../auth/[...nextauth]';
const { connectToDatabase } = require('../../../lib/mongodb');

export default async function handler(req, res) {
  if (req.method !== 'GET') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  try {
    const session = await getServerSession(req, res, authOptions);
    if (!session || !session.user) {
      return res.status(401).json({ error: 'Unauthorized' });
    }

    const { db } = await connectToDatabase();

    const rawUserId = session.user.id || session.user.email;
    const userId = (rawUserId || '').toString().trim();
    const normalizedEmail = (session.user.email || '').toLowerCase().trim();

    // Fetch the most recent sound profile for the user
    const profile = await db.collection('user_sound_profiles').findOne({
      $or: [
        { userId },
        { userId: normalizedEmail },
        { email: normalizedEmail },
        { email: session.user.email }
      ]
    });

    const baselineExists = !!profile?.soundPreferences;
    const hasSummary = !!profile?.soundCharacteristicsSummary;
    const lastProfileBuiltAt = profile?.profileBuiltAt || profile?.createdAt || null;
    const tracksAnalyzed = profile?.tracksAnalyzed || profile?.trackCount || profile?.soundCharacteristicsSummary?.tracksAnalyzed || 0;

    // Recent queue requests (last 24h)
    const since = new Date(Date.now() - 24 * 60 * 60 * 1000);
    const queue = await db.collection('profile_rebuild_requests')
      .find({ userId: { $in: [userId, normalizedEmail] }, requestedAt: { $gte: since } })
      .sort({ requestedAt: -1 })
      .limit(5)
      .toArray();

    // Env readiness (non-sensitive booleans only)
    const env = {
      hasEssentiaUrl: !!process.env.ESSENTIA_SERVICE_URL,
      hasSpotifyClient: !!process.env.SPOTIFY_CLIENT_ID,
      hasSpotifySecret: !!process.env.SPOTIFY_CLIENT_SECRET
    };

    // Access token presence (don’t return the token)
    const sessionSignals = {
      hasAccessToken: !!session.accessToken
    };

    // If baseline is missing, surface probable reason
    let reason = null;
    if (!baselineExists) {
      if (!sessionSignals.hasAccessToken) reason = 'NO_SPOTIFY_ACCESS_TOKEN';
      else if (!env.hasEssentiaUrl) reason = 'ESSENTIA_SERVICE_URL_MISSING';
      else if (queue && queue.length === 0) reason = 'BUILD_NOT_QUEUED_YET';
      else reason = 'PENDING_BACKGROUND_BUILD';
    }

    return res.status(200).json({
      ok: true,
      user: { id: userId, email: normalizedEmail },
      baselineExists,
      hasSummary,
      lastProfileBuiltAt,
      tracksAnalyzed,
      queued: queue?.map(q => ({ reason: q.reason, requestedAt: q.requestedAt })) || [],
      env,
      session: sessionSignals,
      reason,
    });
  } catch (error) {
    console.error('essentia-status error', error);
    return res.status(500).json({ ok: false, error: error?.message || 'Internal error' });
  }
}
