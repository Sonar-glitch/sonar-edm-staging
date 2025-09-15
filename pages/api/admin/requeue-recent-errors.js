import { getServerSession } from 'next-auth/next';
import { authOptions } from '../auth/[...nextauth]';
import { isAdmin } from '../../../lib/admin';
import { connectToDatabase as sharedConnect } from '../../../lib/mongodb';

const DB_NAME = process.env.MONGODB_DB || 'sonar';

export default async function handler(req, res) {
  try {
    const session = await getServerSession(req, res, authOptions);
    if (!(await isAdmin(session))) return res.status(403).json({ ok: false, error: 'Forbidden' });
    const { client } = await sharedConnect();
    const db = client.db(DB_NAME);
    const col = db.collection('cityRequests');

    const limit = Number(req.body?.limit ?? 10);
    const recentErrors = await col.find({ status: 'error' }).sort({ updatedAt: -1 }).limit(limit).toArray();
    if (recentErrors.length === 0) return res.json({ ok: true, requeued: 0 });

    const ops = recentErrors.map(e => ({ updateOne: { filter: { city: e.city, country: e.country }, update: { $set: { status: 'pending', updatedAt: new Date(), errorMessage: null }, $inc: { retries: 1 } } } }));
    const r = await col.bulkWrite(ops, { ordered: false });
    return res.json({ ok: true, requeued: r.modifiedCount || ops.length });
  } catch (e) {
    return res.status(500).json({ ok: false, error: e.message });
  }
}
