// pages/api/user/materialize-sound-cache.js
// Build or refresh user_sound_profiles directly from userProfiles (no Spotify calls required)

import { getServerSession } from 'next-auth/next';
import { authOptions } from "../auth/[...nextauth]";
// NOTE: Use relative require to avoid alias resolution issues in prod
const { connectToDatabase } = require("../../../lib/mongodb");

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  try {
    const session = await getServerSession(req, res, authOptions);
    if (!session || !session.user?.email) {
      return res.status(401).json({ error: 'Unauthorized' });
    }

    const { db } = await connectToDatabase();
    const normalizedEmail = (session.user.email || '').toLowerCase();
    const userId = session.user.id || normalizedEmail;

    // Pull any existing userProfiles document to seed cache
    const profile = await db.collection('userProfiles').findOne({
      $or: [
        { email: normalizedEmail },
        { userId: userId }
      ]
    });

    if (!profile) {
      return res.status(404).json({ error: 'NO_USER_PROFILE', message: 'No userProfiles document to materialize from' });
    }

    // Derive top genres from tasteProfile or legacy fields
    const tasteGenres = Array.isArray(profile?.tasteProfile?.genres)
      ? profile.tasteProfile.genres
      : (Array.isArray(profile?.topGenres) ? profile.topGenres : []);

    const topGenres = Array.isArray(tasteGenres)
      ? tasteGenres.map(g => (g.genre ? g : ({ genre: g.name || g.genre, count: g.count || 1 }))).filter(g => !!g.genre)
      : [];

    const audio = profile?.tasteProfile?.audioProfile || profile?.audioFeatures || null;

    const approxTracks = (
      profile?.spotifyData?.topTracksCount ||
      profile?.tracksAnalyzed ||
      profile?.trackCount ||
      (Array.isArray(topGenres) ? Math.max(0, topGenres.length) : 0)
    );

    const doc = {
      userId,
      email: normalizedEmail,
      createdAt: new Date(),
      profileBuiltAt: new Date(),
      expiresAt: new Date(Date.now() + 6 * 60 * 60 * 1000),
      sourceType: 'materialized_from_userProfiles',
      tracksAnalyzed: approxTracks,
      trackCount: approxTracks,
      topGenres: topGenres.slice(0, 25),
      soundCharacteristics: audio ? {
        energy: typeof audio.energy === 'number' ? audio.energy : 0,
        danceability: typeof audio.danceability === 'number' ? audio.danceability : 0,
        valence: typeof audio.valence === 'number' ? audio.valence : 0,
        acousticness: typeof audio.acousticness === 'number' ? audio.acousticness : 0
      } : {},
      confidence: profile?.tasteProfile?.confidence?.score ? (profile.tasteProfile.confidence.score / 100) : 0.6
    };

    await db.collection('user_sound_profiles').updateOne(
      { $or: [ { userId }, { email: normalizedEmail } ] },
      { $set: doc },
      { upsert: true }
    );

    return res.status(200).json({ success: true, message: 'Sound cache materialized', userId, tracksAnalyzed: approxTracks });

  } catch (err) {
    console.error('❌ materialize-sound-cache error:', err?.message);
    return res.status(500).json({ error: 'INTERNAL_ERROR', message: err?.message });
  }
}
