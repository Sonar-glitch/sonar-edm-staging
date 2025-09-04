// pages/api/user/delete-sound-profile.js
// Deletes the cached sound profile so onboarding or fresh analysis can run

import { getServerSession } from 'next-auth/next';
import { authOptions } from '../auth/[...nextauth]';
import { connectToDatabase } from '@/lib/mongodb';

export default async function handler(req, res) {
  if (req.method !== 'DELETE') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  try {
    const session = await getServerSession(req, res, authOptions);
    if (!session?.user?.email) {
      return res.status(401).json({ error: 'Unauthorized' });
    }

    const { db } = await connectToDatabase();
    const userId = session.user.id || session.user.email;
    const normalizedEmail = (session.user.email || '').toLowerCase();

    const result = await db.collection('user_sound_profiles').deleteMany({
      $or: [
        { userId },
        { userId: normalizedEmail },
        { email: normalizedEmail }
      ]
    });

    return res.status(200).json({
      success: true,
      deletedCount: result.deletedCount || 0,
      timestamp: new Date().toISOString()
    });
  } catch (error) {
    console.error('❌ delete-sound-profile error:', error);
    return res.status(500).json({ error: 'Internal server error', message: error.message });
  }
}
