import { connectToDatabase } from '../../../lib/mongodb';

export default async function handler(req, res) {
	if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' });
	try {
		const { db } = await connectToDatabase();
		const cityRequests = db.collection('cityRequests');
		const heartbeatCol = db.collection('worker_heartbeat');
		const controlCol = db.collection('pipeline_control');

		const latest = await cityRequests.find({})
			.project({ status: 1, city: 1, country: 1, requestedAt: 1, processingStartedAt: 1, completedAt: 1, errorMessage: 1 })
			.sort({ requestedAt: -1 })
			.limit(20).toArray();

		const statsAgg = await cityRequests.aggregate([
			{ $group: { _id: '$status', count: { $sum: 1 } } }
		]).toArray();
		const stats = { total: 0, pending: 0, processing: 0, completed: 0, error: 0 };
		statsAgg.forEach(s => { stats[s._id] = s.count; stats.total += s.count; });

		// Heartbeat + throttle state
		let heartbeat = null;
		let throttle = null;
		try {
			heartbeat = await heartbeatCol.findOne({ _id: 'ticketmaster_worker' });
			throttle = await controlCol.findOne({ _id: 'workerThrottle' });
		} catch {}

		// Derive freshness label
		let worker = { ok: true, found: false };
		if (heartbeat) {
			const updatedAt = heartbeat.updatedAt ? new Date(heartbeat.updatedAt) : null;
			const ageMs = updatedAt ? (Date.now() - updatedAt.getTime()) : Infinity;
			const h = ageMs < 10 * 60 * 1000 ? 'fresh' : (ageMs < 60 * 60 * 1000 ? 'stale' : 'dead');
			worker = {
				ok: true,
				found: true,
				updatedAt,
				freshness: h,
				lastLoopDurationMs: heartbeat.lastLoopDurationMs,
				loopSleepMs: heartbeat.loopSleepMs,
			};
		}

		// Basic provider/env readiness
		const readiness = {
			ticketmaster: !!process.env.TICKETMASTER_API_KEY,
			mongodb: true
		};

		res.status(200).json({ stats, latest, readiness, worker, throttle, generatedAt: new Date().toISOString() });
	} catch (err) {
		console.error('worker-status error', err);
		res.status(500).json({ error: 'worker status failed', details: err.message });
	}
}

