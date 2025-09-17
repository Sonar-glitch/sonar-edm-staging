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

    const { source, desiredLoopSleepMs, desiredRpm, factor, reason } = req.body || {};
    if (!source) return res.status(400).json({ ok: false, error: 'Missing source' });
    const key = String(source).toLowerCase();

    // basic numeric parsing
    const payload = { requestedAt: new Date(), requestedBy: session?.user?.email || 'admin' };
    if (desiredLoopSleepMs !== undefined) payload.desiredLoopSleepMs = Number(desiredLoopSleepMs);
    if (desiredRpm !== undefined) payload.desiredRpm = Number(desiredRpm);
    if (factor !== undefined) payload.factor = Number(factor);
    if (reason) payload.reason = String(reason);

    const { client } = await sharedConnect();
    const db = client.db(DB_NAME);
    await db.collection('pipeline_control').updateOne(
      { _id: `workerThrottle:${key}` },
      { $set: payload },
      { upsert: true }
    );
    return res.status(200).json({ ok: true });
  } catch (e) {
    return res.status(500).json({ ok: false, error: e.message });
  }
}
