import { getServerSession } from 'next-auth/next';
import { authOptions } from '../auth/[...nextauth]';
import { isAdmin } from '../../../lib/admin';
import { connectToDatabase } from '../../../lib/mongodb';

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  const session = await getServerSession(req, res, authOptions);
  if (!session || !(await isAdmin(session))) return res.status(403).json({ error: 'Forbidden' });

  try {
    const { city, action } = req.body || {};
    if (!city) return res.status(400).json({ error: 'city required' });
    const { db } = await connectToDatabase();
    const col = db.collection('cityRequests');
    const now = new Date();

    // Normalize city query to be case-insensitive
    const q = { city: { $regex: `^${city}$`, $options: 'i' } };
    const doc = await col.findOne(q);
    if (!doc) return res.status(404).json({ error: 'city not found' });

    switch (action) {
      case 'requeue': {
        const update = {
          $set: {
            status: 'pending',
            errorMessage: null,
            errorType: null,
            provider: doc.provider || null,
            rateLimited: false,
            lastRequestedAt: now,
          },
          $unset: { processingStartedAt: 1, completedAt: 1 }
        };
        await col.updateOne({ _id: doc._id }, update);
        return res.status(200).json({ ok: true, action: 'requeue' });
      }
      case 'clear-error': {
        await col.updateOne({ _id: doc._id }, { $set: { errorMessage: null, errorType: null, rateLimited: false }, $currentDate: { lastRequestedAt: true } });
        return res.status(200).json({ ok: true, action: 'clear-error' });
      }
      case 'force-complete': {
        await col.updateOne({ _id: doc._id }, { $set: { status: 'completed', completedAt: now }, $unset: { errorMessage: 1, errorType: 1, rateLimited: 1 } });
        return res.status(200).json({ ok: true, action: 'force-complete' });
      }
      default:
        return res.status(400).json({ error: 'unknown action' });
    }
  } catch (err) {
    console.error('resolve-city error', err);
    return res.status(500).json({ error: 'resolve-city failed', details: err.message });
  }
}
