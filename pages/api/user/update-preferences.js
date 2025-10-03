// pages/api/user/update-preferences.js
// Updates current user's preferences in userProfiles.preferences

import { getServerSession } from 'next-auth/next';
import { authOptions } from '../auth/[...nextauth]';
import { connectToDatabase } from '@/lib/mongodb';

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  try {
    const session = await getServerSession(req, res, authOptions);
    if (!session?.user?.email) {
      return res.status(401).json({ error: 'Unauthorized' });
    }

    const body = req.body || {};
    const { db } = await connectToDatabase();
    const email = session.user.email.toLowerCase();

    const preferences = {
      location: body.location || '',
      locationRadius: Number(body.locationRadius) || 25,
      notifyEvents: !!body.notifyEvents,
      notifyMatches: !!body.notifyMatches,
      notifyUpdates: !!body.notifyUpdates,
      theme: body.theme || 'dark',
      maxPrice: Number(body.maxPrice) || 100,
      preferredGenres: Array.isArray(body.preferredGenres) ? body.preferredGenres : [],
      preferredVenues: Array.isArray(body.preferredVenues) ? body.preferredVenues : [],
      preferredArtists: Array.isArray(body.preferredArtists) ? body.preferredArtists : []
    };

    const updateDoc = {
      $set: {
        email,
        displayName: body.displayName || session.user.name || '',
        preferences,
        updatedAt: new Date()
      }
    };

    const result = await db.collection('userProfiles').updateOne(
      { email },
      updateDoc,
      { upsert: true }
    );

    return res.status(200).json({ success: true, result });
  } catch (error) {
    console.error('❌ update-preferences error:', error);
    return res.status(500).json({ error: 'Internal server error', message: error.message });
  }
}
