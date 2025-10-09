import { getServerSession } from 'next-auth/next';
import { authOptions } from '../auth/[...nextauth]';
import { connectToDatabase } from '../../../lib/mongodb';

export default async function handler(req, res) {
  try {
    // Allow only GET/HEAD to keep semantics simple
    if (req.method && !['GET', 'HEAD'].includes(req.method.toUpperCase())) {
      res.setHeader('Allow', 'GET, HEAD');
      return res.status(405).json({ ok: false, error: 'Method Not Allowed' });
    }

    const session = await getServerSession(req, res, authOptions);
    if (!session?.user?.email) {
      // If direct browser navigation (html request) send redirect to login; else JSON 401
      const accept = req.headers['accept'] || '';
      if (/text\/html/.test(accept)) {
        res.writeHead(302, { Location: '/login?next=' + encodeURIComponent('/users/profile') });
        return res.end();
      }
      return res.status(401).json({ ok: false, auth: false, error: 'Unauthorized' });
    }

    const userId = session.user.id || session.user.email;
    const email = (session.user.email || '').toLowerCase();
    const { db } = await connectToDatabase();

    const sound = await db.collection('user_sound_profiles').findOne(
      { $or: [{ userId }, { userId: email }, { email }] },
      { projection: { trackCount: 1, tracksAnalyzed: 1, profileBuiltAt: 1, soundCharacteristicsSummary: 1, genrePreferences: 1, topGenres: 1 } }
    );
    const taste = await db.collection('user_taste_profiles').findOne(
      { userEmail: email },
      { projection: { _id: 1, tracksAnalyzed: 1, trackCount: 1, updated_at: 1, generated_at: 1, spotifyData: { topTracks: 1 } } }
    );

    const now = Date.now();
  const soundTracks = sound?.tracksAnalyzed || sound?.trackCount || sound?.soundCharacteristicsSummary?.tracksAnalyzed || 0;
  const tasteTracks = taste?.tracksAnalyzed || taste?.trackCount || (taste?.spotifyData?.topTracks?.items?.length || 0);
  const tracks = soundTracks || tasteTracks || 0;
  // builtAt preference: sound.profileBuiltAt, else taste.updated_at/generated_at
  const builtAtRaw = sound?.profileBuiltAt || taste?.updated_at || taste?.generated_at || null;
  const builtAt = builtAtRaw ? new Date(builtAtRaw) : null;
  const ageHrs = builtAt ? ((now - builtAt.getTime()) / 3600000).toFixed(2) : null;
    const freshness = builtAt ? ((now - builtAt.getTime()) < 21600000 ? 'fresh' : 'stale') : 'absent';
  const source = tracks > 0 ? 'real' : 'fallback';

    // Explicit markers for UI/automation
    const status = freshness === 'fresh' ? 'ready' : (freshness === 'stale' ? 'stale' : 'absent');
    const needsRebuild = status !== 'ready';
    const builtAtISO = builtAt ? builtAt.toISOString() : null;

    const minimal = (req.query?.minimal === '1' || req.query?.minimal === 'true');

    const base = {
      ok: true,
      auth: true,
      schemaVersion: 2,
      mode: minimal ? 'minimal' : 'full',
      status, // ready | stale | absent
      // Back-compat: expose a friendly freshness label expected by some clients
      freshness: status === 'ready' ? 'fresh' : (status === 'stale' ? 'stale' : 'absent'),
      demoMode: source === 'fallback',
      source, // real | fallback
      tracksAnalyzed: tracks,
      needsRebuild, // true if stale or absent
  tasteProfilePresent: !!taste,
    };

    if (minimal) {
      return res.status(200).json(base);
    }

    return res.status(200).json({
      ...base,
      userId,
      profileAgeHours: ageHrs,
      builtAt: builtAtISO,
      hasGenres: !!(sound?.genrePreferences?.length || sound?.topGenres?.length),
      soundCharacteristicsSummary: sound?.soundCharacteristicsSummary || null,
      advice: tracks === 0 ? 'Call /api/user/taste-profile?force=1 after confirming Spotify connection.' : null
    });
  } catch (e) {
    console.error('audio-status error', e);
    return res.status(500).json({ ok: false, error: 'Internal error', message: e.message });
  }
}