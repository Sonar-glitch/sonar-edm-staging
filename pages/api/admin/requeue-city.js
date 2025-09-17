import { getServerSession } from 'next-auth/next';
import { authOptions } from '../auth/[...nextauth]';
import { isAdmin } from '../../../lib/admin';
import { connectToDatabase as sharedConnect } from '../../../lib/mongodb';

const DB_NAME = process.env.MONGODB_DB || 'sonar';

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ ok: false, error: 'Method not allowed' });
  try {
    const session = await getServerSession(req, res, authOptions);
    if (!(await isAdmin(session))) return res.status(403).json({ ok: false, error: 'Forbidden' });

    const { city, priority } = req.body || {};
    if (!city) return res.status(400).json({ ok: false, error: 'Missing city' });
    const name = String(city).trim();
    const pri = Number.isFinite(Number(priority)) ? Number(priority) : null;

    const { client } = await sharedConnect();
    const db = client.db(DB_NAME);
    const col = db.collection('cityRequests');
    const now = new Date();

    const q = { city: name.toLowerCase() };
    const upd = {
      $set: { status: 'pending', errorMessage: null, errorSource: null, lastRequestedAt: now },
      $inc: { priority: 1 }
    };
    if (pri != null) upd.$set.priority = pri;

    const r = await col.updateOne(q, upd, { upsert: true });
    return res.status(200).json({ ok: true, modified: r.modifiedCount || 0, upserted: !!r.upsertedId });
  } catch (e) {
    return res.status(500).json({ ok: false, error: e.message });
  }
}
