import { getServerSession } from 'next-auth/next';
import { authOptions } from '../auth/[...nextauth]';
import { isAdmin } from '../../../lib/admin';
import { connectToDatabase as sharedConnect } from '../../../lib/mongodb';

const DB_NAME = process.env.MONGODB_DB || 'sonar';

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  const session = await getServerSession(req, res, authOptions);
  if (!(await isAdmin(session))) return res.status(403).json({ error: 'Forbidden' });
  const { city, country, priority } = req.body || {};
  if (!city || !country) return res.status(400).json({ error: 'Missing city or country' });
  try {
    const { client } = await sharedConnect();
    const db = client.db(DB_NAME);
    const col = db.collection('cityRequests');
    const now = new Date();
    const result = await col.updateOne(
      { city: String(city).trim().toLowerCase(), country: String(country).trim().toLowerCase() },
      { $set: { status: 'pending', errorMessage: null, updatedAt: now, priority: Number(priority)||95 }, $inc: { requestCount: 1 } },
      { upsert: true }
    );
    return res.status(200).json({ ok: true, upserted: !!result.upsertedCount });
  } catch (e) {
    return res.status(500).json({ ok: false, error: e.message });
  }
}
