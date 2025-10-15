import { getServerSession } from 'next-auth/next';
import { authOptions } from '../auth/[...nextauth]';
import { connectToDatabase } from '@/lib/mongodb';

// Returns safe diagnostics for provider refresh flows for the current user.
// Access control: admins (ADMIN_EMAILS) can inspect anyone via ?email=; non-admins can only see their own.
export default async function handler(req, res) {
  const session = await getServerSession(req, res, authOptions).catch(() => null);
  if (!session?.user?.email) return res.status(401).json({ error: 'Unauthorized' });
  const me = session.user.email.toLowerCase();

  const adminEmails = (process.env.ADMIN_EMAILS || '')
    .split(',').map(s => s.trim().toLowerCase()).filter(Boolean);
  const isAdmin = adminEmails.includes(me);

  const target = (req.query.email || me).toString().toLowerCase();
  if (!isAdmin && target !== me) {
    return res.status(403).json({ error: 'Forbidden' });
  }

  try {
    const { db } = await connectToDatabase();

    const profile = await db.collection('userProfiles').findOne(
      { email: target },
      { projection: { spotifyAuth: 1, googleAuth: 1, updatedAt: 1 } }
    );
    const sound = await db.collection('user_sound_profiles').findOne(
      { email: target },
      { projection: { trackCount: 1, tracksAnalyzed: 1, updatedAt: 1 } }
    );
    const yt = await db.collection('user_provider_library').findOne(
      { email: target, provider: 'youtube' },
      { projection: { 'items.0': 1, updatedAt: 1 } }
    );
    const queueRecent = await db.collection('provider_refresh_requests')
      .find({ userEmail: target })
      .sort({ requestedAt: -1 })
      .limit(5)
      .toArray();

    // recent logs for visibility into worker steps
    const logs = await db.collection('provider_refresh_logs')
      .find({ email: target })
      .sort({ startedAt: -1 })
      .limit(3)
      .project({ provider:1, startedAt:1, finishedAt:1, status:1, summary:1, steps:1, requestId:1 })
      .toArray();

    return res.status(200).json({
      ok: true,
      target,
      flags: {
        youtubeEnabledUI: (process.env.NEXT_PUBLIC_ENABLE_YOUTUBE === '1' || process.env.NEXT_PUBLIC_ENABLE_YOUTUBE === 'true') || false,
        youtubeEnabledWorker: (process.env.ENABLE_YOUTUBE === '1' || process.env.ENABLE_YOUTUBE === 'true') || false,
        inlineRefreshEnabled: (process.env.ENABLE_INLINE_PROVIDER_REFRESH === '1' || process.env.ENABLE_INLINE_PROVIDER_REFRESH === 'true') || false,
      },
      tokens: {
        spotify: { hasRefresh: !!profile?.spotifyAuth?.refreshToken, hasAccess: !!profile?.spotifyAuth?.accessToken },
        google: { hasRefresh: !!profile?.googleAuth?.refreshToken, hasAccess: !!profile?.googleAuth?.accessToken },
      },
      library: {
        youtubeHasAnyItems: !!yt?.items,
        youtubeUpdatedAt: yt?.updatedAt || null,
      },
      soundProfile: {
        trackCount: sound?.trackCount || sound?.tracksAnalyzed || 0,
        updatedAt: sound?.updatedAt || null,
      },
      queueRecent: queueRecent.map(q => ({ provider: q.provider, requestedAt: q.requestedAt, source: q.source })),
      recentLogs: logs,
    });
  } catch (e) {
    console.error('[admin] refresh-diagnostics failed:', e);
    return res.status(500).json({ error: 'Internal server error', message: e.message });
  }
}
