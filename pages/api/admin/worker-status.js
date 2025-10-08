import { connectToDatabase } from '../../../lib/mongodb';

// Multi-worker status endpoint (ticketmaster + edmtrain) with backlog + mismatch detection
export default async function handler(req, res) {
	if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' });
	try {
		const { db } = await connectToDatabase();
		const cityRequests = db.collection('cityRequests');
		const heartbeatCol = db.collection('worker_heartbeat');
		const controlCol = db.collection('pipeline_control');

		const latest = await cityRequests.find({})
			.project({ status: 1, city: 1, country: 1, requestedAt: 1, processingStartedAt: 1, completedAt: 1, errorMessage: 1, source:1 })
			.sort({ requestedAt: -1 })
			.limit(30).toArray();

		const statsAgg = await cityRequests.aggregate([{ $group: { _id: '$status', count: { $sum: 1 } } }]).toArray();
		const stats = { total: 0, pending: 0, processing: 0, completed: 0, error: 0 };
		statsAgg.forEach(s => { stats[s._id] = s.count; stats.total += s.count; });

		// Worker heartbeats
		const workerIds = ['ticketmaster_worker','edmtrain_worker'];
		const heartbeats = await heartbeatCol.find({ _id: { $in: workerIds } }).toArray();
		const heartbeatById = Object.fromEntries(heartbeats.map(h => [h._id, h]));

		function describe(hb){
			if(!hb) return { found:false, freshness:'dead' };
			const updatedAt = hb.updatedAt ? new Date(hb.updatedAt) : null;
			const ageMs = updatedAt ? (Date.now() - updatedAt.getTime()) : Infinity;
			const freshness = ageMs < 10*60*1000 ? 'fresh' : (ageMs < 60*60*1000 ? 'stale':'dead');
			return {
				found:true,
				freshness,
				updatedAt,
				lastLoopDurationMs: hb.lastLoopDurationMs,
				loopSleepMs: hb.loopSleepMs,
				lastCity: hb.lastCity || null,
				lastCitySuccess: hb.lastCitySuccess ?? null,
				lastLoopError: hb.lastLoopError || null,
				version: hb.version || null,
				duplicateKeyErrors: hb.duplicateKeyErrors || 0,
				rawSaved: hb.rawSaved || 0,
				upsertsSaved: hb.upsertsSaved || 0,
				upsertsUpdated: hb.upsertsUpdated || 0,
				upsertErrors: hb.upsertErrors || 0
			};
		}

		const workers = workerIds.map(id => ({ id, ...describe(heartbeatById[id]) }));

		// Server-side KPI augmentation per worker
		const now = Date.now();
		for (const w of workers) {
			const totalUpserts = (w.upsertsSaved||0)+(w.upsertsUpdated||0);
			const efficiency = w.rawSaved > 0 ? totalUpserts / w.rawSaved : null;
			const uptimeMinutes = w.updatedAt ? Math.max(0,(now - new Date(w.updatedAt).getTime())/60000) : null;
			const eventsPerMin = (uptimeMinutes && uptimeMinutes>0) ? totalUpserts / uptimeMinutes : null;
			const dupRatio = totalUpserts>0 ? (w.duplicateKeyErrors||0)/totalUpserts : null;
			w.kpi = { efficiency, eventsPerMin, dupRatio, totalUpserts };
			// Anomaly flags
			w.anomalies = [];
			if (efficiency != null && efficiency < 0.85) w.anomalies.push('low_efficiency');
			if (dupRatio != null && dupRatio > 0.02) w.anomalies.push('high_dup_ratio');
			if (w.freshness === 'dead') w.anomalies.push('dead_worker');
			if (w.upsertErrors > 0) w.anomalies.push('upsert_errors');
		}

		// Provider usage + projection (hour/day) using provider_usage collection
		let providerUsage = {};
		try {
			const usageCol = db.collection('provider_usage');
			const hourPrefix = new Date().toISOString().slice(0,13).replace(/[-:T]/g,''); // YYYYMMDDHH
			const dayKey = new Date().toISOString().slice(0,10).replace(/-/g,'');
			const providers = ['edmtrain','ticketmaster'];
			for (const p of providers) {
				const hourDoc = await usageCol.findOne({ _id: { $regex: `^${p}:${hourPrefix}` } });
				const dayDoc = await usageCol.findOne({ _id: `${p}:${dayKey}` });
				// Placeholder limits (can externalize): EDMtrain 1000/h 5000/day, Ticketmaster 500/h 5000/day (example)
				const limits = p==='edmtrain'? { hour:1000, day:5000 }: { hour:500, day:5000 };
				const hourUsed = hourDoc?.count || 0; const dayUsed = dayDoc?.count || 0;
				const hourRemaining = limits.hour - hourUsed; const dayRemaining = limits.day - dayUsed;
				// Project exhaustion time (hour): linear extrapolation using eventsPerMin of associated worker if available
				let projectedHourExhaustMinutes = null;
				const assoc = workers.find(w=> w.id.startsWith(p));
				if (assoc && assoc.kpi?.eventsPerMin && assoc.kpi.eventsPerMin > 0) {
					const perMin = assoc.kpi.eventsPerMin; // events per minute ~ API calls proxy
					const remainingCalls = hourRemaining; // assume 1 call per event for projection (adjust if needed)
					projectedHourExhaustMinutes = remainingCalls / perMin;
				}
				providerUsage[p] = { hourUsed, hourLimit:limits.hour, hourRemaining, dayUsed, dayLimit:limits.day, dayRemaining, projectedHourExhaustMinutes };
			}
		} catch(e) {
			providerUsage.error = e.message;
		}

		// Throttle (global + per-source)
		const throttleGlobal = await controlCol.findOne({ _id:'workerThrottle' });
		const throttleEdm = await controlCol.findOne({ _id:'workerThrottle:edmtrain' });
		const throttleTm = await controlCol.findOne({ _id:'workerThrottle:ticketmaster' });

		// Backlog / pacing (cityRequests statuses)
		const backlog = {
			pending: stats.pending,
			processing: stats.processing,
			error: stats.error,
		};

		// Runtime toggle mismatch detection (edmtrain)
		let edmToggleDoc = null; let runtimeMismatch = false;
		try { edmToggleDoc = await controlCol.findOne({ _id:'edmtrain_settings' }); } catch {}
		const envEnabled = String(process.env.EDMTRAIN_ENABLED || 'false').toLowerCase()==='true';
		const runtimeEnabled = edmToggleDoc ? !!edmToggleDoc.enabled : true;
		const edmWorker = workers.find(w=> w.id==='edmtrain_worker');
		if(edmWorker && edmWorker.freshness==='fresh' && (!envEnabled || !runtimeEnabled)) runtimeMismatch = true;

		const readiness = {
			ticketmaster: !!process.env.TICKETMASTER_API_KEY,
			edmtrain: envEnabled && runtimeEnabled,
			mongodb: true
		};

		res.status(200).json({
			ok:true,
			stats,
			latest,
			workers,
			providerUsage,
			throttle:{ global:throttleGlobal, ticketmaster:throttleTm, edmtrain:throttleEdm },
			backlog,
			readiness,
			runtime:{ envEnabled, runtimeEnabled, runtimeMismatch },
			generatedAt: new Date().toISOString()
		});
	} catch (err) {
		console.error('worker-status error', err);
		res.status(500).json({ error: 'worker status failed', details: err.message });
	}
}

