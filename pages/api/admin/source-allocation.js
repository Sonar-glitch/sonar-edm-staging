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

    const { source, policy, manualWeights } = req.body || {};
    if (!source) return res.status(400).json({ ok: false, error: 'Missing source' });
    const key = String(source).toLowerCase();

    const validPolicies = new Set(['proportional-by-edm','proportional-by-total','manual-weights']);
    if (policy && !validPolicies.has(policy)) return res.status(400).json({ ok: false, error: 'Invalid policy' });

    const payload = { updatedAt: new Date(), updatedBy: session?.user?.email || 'admin' };
    if (policy) payload.policy = policy;
    if (policy === 'manual-weights') {
      if (!manualWeights || typeof manualWeights !== 'object') return res.status(400).json({ ok: false, error: 'manualWeights required for manual-weights policy' });
      const obj = {};
      for (const [city, w] of Object.entries(manualWeights)) {
        obj[String(city).toLowerCase()] = Number(w) || 0;
      }
      payload.manualWeights = obj;
    }

    const { client } = await sharedConnect();
    const db = client.db(DB_NAME);
    await db.collection('pipeline_control').updateOne(
      { _id: `allocation:${key}` },
      { $set: payload },
      { upsert: true }
    );
    return res.status(200).json({ ok: true });
  } catch (e) {
    return res.status(500).json({ ok: false, error: e.message });
  }
}
