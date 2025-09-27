import { getServerSession } from 'next-auth/next';
import { authOptions } from '../auth/[...nextauth]';
import { connectToDatabase } from '@/lib/mongodb';

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  try {
    const session = await getServerSession(req, res, authOptions);
    if (!session?.user?.email) return res.status(401).json({ error: 'Unauthorized' });

    const { service } = req.body || {};
    if (!service) return res.status(400).json({ error: 'Missing service' });

    const { db } = await connectToDatabase();
    const email = session.user.email.toLowerCase();

    if (service === 'spotify') {
      const r = await db.collection('userProfiles').updateOne(
        { email },
        { $unset: { spotifyData: '' }, $set: { updatedAt: new Date() } }
      );
      return res.status(200).json({ success: true, result: r });
    }

    // Placeholder for future services
    return res.status(400).json({ error: 'Unsupported service' });
  } catch (e) {
    console.error('disconnect-service error:', e);
    return res.status(500).json({ error: 'Internal server error', message: e.message });
  }
}
