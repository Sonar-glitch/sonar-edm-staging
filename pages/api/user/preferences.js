// pages/api/user/preferences.js
// Fetches current user's saved preferences from userProfiles

import { getServerSession } from 'next-auth/next';
import { authOptions } from '../auth/[...nextauth]';
import { connectToDatabase } from '@/lib/mongodb';

export default async function handler(req, res) {
  if (req.method !== 'GET') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  try {
    const session = await getServerSession(req, res, authOptions);
    if (!session?.user?.email) {
      return res.status(401).json({ error: 'Unauthorized' });
    }

    const { db } = await connectToDatabase();
    const email = session.user.email.toLowerCase();
    const userProfile = await db.collection('userProfiles').findOne({ email });

    const prefs = userProfile?.preferences || {};
    return res.status(200).json({
      displayName: userProfile?.displayName || session.user.name || '',
      email,
      location: prefs.location || '',
      defaultLocation: prefs.defaultLocation || null,
      notifyEvents: prefs.notifyEvents ?? true,
      notifyMatches: prefs.notifyMatches ?? true,
      notifyUpdates: prefs.notifyUpdates ?? false,
      theme: prefs.theme || 'dark',
      maxPrice: prefs.maxPrice ?? 100,
      preferredGenres: prefs.preferredGenres || [],
      preferredVenues: prefs.preferredVenues || []
    });
  } catch (error) {
    console.error('❌ preferences GET error:', error);
    return res.status(500).json({ error: 'Internal server error', message: error.message });
  }
}
