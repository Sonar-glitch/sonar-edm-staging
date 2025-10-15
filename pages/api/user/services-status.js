import { getServerSession } from 'next-auth/next';
import { authOptions } from '../auth/[...nextauth]';
import { connectToDatabase } from '@/lib/mongodb';

export default async function handler(req, res) {
  if (req.method !== 'GET') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  try {
    const session = await getServerSession(req, res, authOptions);
    if (!session?.user?.email) return res.status(401).json({ error: 'Unauthorized' });

    const email = session.user.email.toLowerCase();
    const { db } = await connectToDatabase();
    const userProfile = await db.collection('userProfiles').findOne(
      { email },
      { projection: { spotifyData: 1, googleAuth: 1 } }
    );
    const sound = await db.collection('user_sound_profiles').findOne({ email }, { projection: { _id: 1 } }).catch(()=>null);

    const spotifyData = userProfile?.spotifyData || null;
    const spotifyCollected = !!(
      spotifyData && (
        (spotifyData.topArtists?.items?.length) ||
        (spotifyData.topTracks?.items?.length) ||
        (spotifyData.recentTracks?.items?.length) ||
        (spotifyData.savedTracks?.items?.length)
      )
    );
    // Connected means: we've successfully collected data either directly from Spotify
    // or have built a sound profile for this user via our pipeline
    const spotifyConnected = spotifyCollected || !!sound;

    // ---- YouTube (Google) connected state ----
    // Consider connected if:
    //  - We have Google OAuth credentials persisted (refresh or access token), OR
    //  - We have any YouTube items ingested in user_provider_library for this user
    let youtubeConnected = false;
    try {
      const hasGoogleCreds = !!(userProfile?.googleAuth?.refreshToken || userProfile?.googleAuth?.accessToken);
      let hasLibrary = false;
      try {
        const lib = await db.collection('user_provider_library').findOne(
          { email, provider: 'youtube' },
          { projection: { _id: 1, items: { $slice: 1 } } }
        );
        hasLibrary = !!(lib && Array.isArray(lib.items) && lib.items.length > 0);
      } catch {}
      youtubeConnected = hasGoogleCreds || hasLibrary || !!session?.providers?.youtube;
    } catch {}

    return res.status(200).json({
      services: {
        spotify: { connected: spotifyConnected },
        soundcloud: { connected: false },
        appleMusic: { connected: false },
        youtube: { connected: youtubeConnected }
      },
      hasSoundProfile: !!sound
    });
  } catch (e) {
    console.error('services-status error:', e);
    return res.status(500).json({ error: 'Internal server error', message: e.message });
  }
}
