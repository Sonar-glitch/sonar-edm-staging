import { connectToDatabase } from '../../../lib/mongodb';

export default async function handler(req, res) {
	if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' });
	try {
		const { db } = await connectToDatabase();
		const cityRequests = db.collection('cityRequests');
		const hbCol = db.collection('worker_status');

		const latest = await cityRequests.find({})
			.project({ status: 1, city: 1, country: 1, requestedAt: 1, processingStartedAt: 1, completedAt: 1, errorMessage: 1 })
			.sort({ requestedAt: -1 })
			.limit(20).toArray();

		const statsAgg = await cityRequests.aggregate([
			{ $group: { _id: '$status', count: { $sum: 1 } } }
		]).toArray();
		const stats = { total: 0, pending: 0, processing: 0, completed: 0, error: 0 };
		statsAgg.forEach(s => { stats[s._id] = s.count; stats.total += s.count; });

			// Heartbeat document
			const hb = await hbCol.findOne({ worker: 'ticketmaster-population' });
			let heartbeat = null;
			if (hb) {
				const updatedAt = hb.updatedAt ? new Date(hb.updatedAt).getTime() : 0;
				const age = updatedAt ? (Date.now() - updatedAt) : null;
				let freshness = 'unknown';
				if (age != null) {
					freshness = age < 5*60*1000 ? 'fresh' : age < 15*60*1000 ? 'stale' : 'dead';
				}
				heartbeat = { updatedAt: hb.updatedAt, freshness, status: hb.status || null, lastCity: hb.lastCity || null, lastCitySuccess: !!hb.lastCitySuccess, lastCityFinishedAt: hb.lastCityFinishedAt || null, lastLoopDurationMs: hb.lastLoopDurationMs || null, lastLoopError: hb.lastLoopError || null };
			}

		// Basic provider/env readiness
		const readiness = {
			ticketmaster: !!process.env.TICKETMASTER_API_KEY,
			mongodb: true
		};

			res.status(200).json({ stats, latest, readiness, heartbeat, generatedAt: new Date().toISOString() });
	} catch (err) {
		console.error('worker-status error', err);
		res.status(500).json({ error: 'worker status failed', details: err.message });
	}
}

