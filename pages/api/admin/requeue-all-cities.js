import { getServerSession } from 'next-auth/next';
import { authOptions } from '../auth/[...nextauth]';
import { isAdmin } from '../../../lib/admin';
import { connectToDatabase as sharedConnect } from '../../../lib/mongodb';

const DB_NAME = process.env.MONGODB_DB || 'sonar';

export default async function handler(req, res) {
  try {
    if (req.method !== 'POST') return res.status(405).json({ ok: false, error: 'Method not allowed' });
    const envKey = process.env.ADMIN_API_KEY && String(process.env.ADMIN_API_KEY);
    const hdrAuth = req.headers['authorization'];
    const hdrKey = req.headers['x-admin-api-key'] || req.headers['x-admin-apikey'] || req.headers['x-api-key'];
    const token = hdrKey || (hdrAuth && hdrAuth.startsWith('Bearer ') ? hdrAuth.slice(7) : null);
    let authorized = false;
    if (envKey && token && token === envKey) {
      authorized = true;
    } else {
      const session = await getServerSession(req, res, authOptions);
      authorized = await isAdmin(session);
    }
    if (!authorized) return res.status(403).json({ ok: false, error: 'Forbidden' });

    const { client } = await sharedConnect();
    const db = client.db(DB_NAME);
    const col = db.collection('cityRequests');

    const { priority = 80, onlyErrored = false, clearLastFetched = true, limit = 0 } = (req.body || {});

    const match = onlyErrored ? { status: 'error' } : {};
    const update = { $set: { status: 'pending', priority: Number(priority), updatedAt: new Date() } };
    if (clearLastFetched) update.$unset = { lastFetchedAt: "" };

    const opts = {};
    if (limit && Number(limit) > 0) {
      const docs = await col.find(match).limit(Number(limit)).project({ _id: 1 }).toArray();
      const ids = docs.map(d => d._id);
      const r = await col.updateMany({ _id: { $in: ids } }, update);
      return res.json({ ok: true, matched: r.matchedCount, modified: r.modifiedCount, limited: true });
    } else {
      const r = await col.updateMany(match, update);
      return res.json({ ok: true, matched: r.matchedCount, modified: r.modifiedCount });
    }
  } catch (e) {
    return res.status(500).json({ ok: false, error: e.message });
  }
}
