import { getServerSession } from 'next-auth/next';
import { authOptions } from '../auth/[...nextauth]';
import { isAdmin } from '../../../lib/admin';
import { connectToDatabase } from '../../../lib/mongodb';

function hoursAgo(date) {
  if (!date) return null;
  const diffMs = Date.now() - new Date(date).getTime();
  return Math.round(diffMs / (1000 * 60 * 60));
}

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  const session = await getServerSession(req, res, authOptions);
  if (!session || !(await isAdmin(session))) return res.status(403).json({ error: 'Forbidden' });

  try {
    const { db } = await connectToDatabase();
    const col = db.collection('cityRequests');
    const now = new Date();

    const cur = col.find({});
    const results = { requeued: 0, cleared: 0, forcedComplete: 0 };
    // Iterate and apply heuristics
    while (await cur.hasNext()) {
      const d = await cur.next();
      const age = hoursAgo(d?.lastRequestedAt || d?.requestedAt);
      const isStaleProcessing = d?.status === 'processing' && age != null && age > 6;
      if (isStaleProcessing) {
        await col.updateOne({ _id: d._id }, { $set: { status: 'pending', lastRequestedAt: now }, $unset: { processingStartedAt: 1 }, $currentDate: { updatedAt: true } });
        results.requeued++;
        continue;
      }
      if (d?.status === 'error') {
        if (d.rateLimited) {
          if (age != null && age > 1) {
            await col.updateOne({ _id: d._id }, { $set: { status: 'pending', rateLimited: false, lastRequestedAt: now }, $unset: { errorMessage: 1, errorType: 1 }, $currentDate: { updatedAt: true } });
            results.requeued++;
          }
          continue;
        }
        if (d.errorType === 'network') {
          await col.updateOne({ _id: d._id }, { $set: { status: 'pending', lastRequestedAt: now }, $unset: { errorMessage: 1, errorType: 1 }, $currentDate: { updatedAt: true } });
          results.requeued++;
          continue;
        }
        if (d.errorType === 'provider') {
          // Provider-side failure; if very old, force complete to unblock
          if (age != null && age > 24) {
            await col.updateOne({ _id: d._id }, { $set: { status: 'completed', completedAt: now }, $unset: { errorMessage: 1, errorType: 1, rateLimited: 1 }, $currentDate: { updatedAt: true } });
            results.forcedComplete++;
          }
          continue;
        }
        // Unknown error: requeue if older than 2h
        if (age != null && age > 2) {
          await col.updateOne({ _id: d._id }, { $set: { status: 'pending', lastRequestedAt: now }, $unset: { errorMessage: 1, errorType: 1, rateLimited: 1 }, $currentDate: { updatedAt: true } });
          results.requeued++;
        }
        continue;
      }
      if (d?.status === 'pending') {
        // If pending > 6h without processing, likely stuck -> bump timestamp to move up
        if (age != null && age > 6) {
          await col.updateOne({ _id: d._id }, { $set: { lastRequestedAt: now }, $currentDate: { updatedAt: true } });
          results.cleared++;
        }
        continue;
      }
    }

    return res.status(200).json({ ok: true, results });
  } catch (err) {
    console.error('auto-resolve-queue error', err);
    return res.status(500).json({ error: 'auto-resolve failed', details: err.message });
  }
}
