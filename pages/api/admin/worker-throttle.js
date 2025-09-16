import { getServerSession } from 'next-auth/next';
import { authOptions } from '../auth/[...nextauth]';
import { isAdmin } from '../../../lib/admin';
import { connectToDatabase as sharedConnect } from '../../../lib/mongodb';

const DB_NAME = process.env.MONGODB_DB || 'sonar';

export default async function handler(req, res) {
  try {
    const session = await getServerSession(req, res, authOptions);
    if (!(await isAdmin(session))) return res.status(403).json({ error: 'Forbidden' });
    if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

    const { client } = await sharedConnect();
    const db = client.db(DB_NAME);
    const controlCol = db.collection('pipeline_control');

    const { desiredLoopSleepMs, desiredRpm, factor, reason } = req.body || {};
    if (
      (desiredLoopSleepMs != null && (!Number.isFinite(Number(desiredLoopSleepMs)) || Number(desiredLoopSleepMs) < 0)) ||
      (desiredRpm != null && (!Number.isFinite(Number(desiredRpm)) || Number(desiredRpm) <= 0)) ||
      (factor != null && (!Number.isFinite(Number(factor)) || Number(factor) <= 0))
    ) {
      return res.status(400).json({ ok: false, error: 'Invalid parameters' });
    }

    const doc = {
      _id: 'workerThrottle',
      desiredLoopSleepMs: desiredLoopSleepMs != null ? Number(desiredLoopSleepMs) : null,
      desiredRpm: desiredRpm != null ? Number(desiredRpm) : null,
      factor: factor != null ? Number(factor) : null,
      reason: reason || 'operator_adjustment',
      requestedAt: new Date(),
      requestedBy: session?.user?.email || 'admin',
    };

    await controlCol.updateOne({ _id: 'workerThrottle' }, { $set: doc }, { upsert: true });
    return res.status(200).json({ ok: true, saved: true, control: doc });
  } catch (e) {
    return res.status(500).json({ ok: false, error: e.message });
  }
}
