import { connectToDatabase } from '../../../lib/mongodb';

function hoursAgo(date) {
	if (!date) return null;
	const diffMs = Date.now() - new Date(date).getTime();
	return Math.round(diffMs / (1000 * 60 * 60));
}

function classifyPendingReason(req) {
	if (!req) return 'unknown';
	if (req.errorMessage) return 'error';
	// If processing hasn't started for > 1h since lastRequestedAt, likely backlog/idle worker
	const hrs = hoursAgo(req.lastRequestedAt || req.requestedAt);
	if (typeof hrs === 'number' && hrs > 6) return 'stalled';
	if (typeof hrs === 'number' && hrs > 1) return 'backlog';
	return 'queued';
}

export default async function handler(req, res) {
	if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' });
	try {
		const { db } = await connectToDatabase();

		// Queue stats from cityRequests
		const cityRequests = db.collection('cityRequests');
		const byStatus = await cityRequests.aggregate([
			{ $group: { _id: '$status', count: { $sum: 1 } } }
		]).toArray();
		const queue = { total: 0, pending: 0, processing: 0, completed: 0, error: 0 };
		byStatus.forEach(s => { queue[s._id] = s.count; queue.total += s.count; });

		// Pending details (top 10 oldest by lastRequestedAt/requestedAt)
		const pending = await cityRequests.find({ status: 'pending' })
			.project({
				city: 1,
				country: 1,
				countryCode: 1,
				requestedAt: 1,
				lastRequestedAt: 1,
				priority: 1,
				status: 1,
				errorMessage: 1,
				errorType: 1,
				provider: 1,
				rateLimited: 1
			})
			.sort({ lastRequestedAt: 1, requestedAt: 1 })
			.limit(10).toArray();
		const pendingWithReasons = pending.map(p => ({
			...p,
			hoursSinceRequest: hoursAgo(p.lastRequestedAt || p.requestedAt),
			reason: classifyPendingReason(p)
		}));

		// Recently completed (last 10)
		const completed = await cityRequests.find({ status: 'completed' })
			.project({ city: 1, country: 1, eventCount: 1, completedAt: 1 })
			.sort({ completedAt: -1 }).limit(10).toArray();

		// Per-city event counts (top populated cities, last 7 days window optional)
		const events = db.collection('events_unified');
		const now = new Date();
		const cityAgg = await events.aggregate([
			{ $match: { $or: [ { date: { $gte: now } }, { startUtc: { $gte: now } }, { startLocal: { $gte: now } } ] } },
			{ $group: { _id: { city: '$venue.city' }, count: { $sum: 1 } } },
			{ $sort: { count: -1 } },
			{ $limit: 20 }
		]).toArray();
		const cities = cityAgg.filter(c => c._id && c._id.city).map(c => ({ city: c._id.city, upcomingEvents: c.count }));

		// Totals
		const totalUpcoming = await events.countDocuments({ $or: [ { date: { $gte: now } }, { startUtc: { $gte: now } }, { startLocal: { $gte: now } } ] });
		const populatedCities = await events.distinct('venue.city', { $or: [ { date: { $gte: now } }, { startUtc: { $gte: now } }, { startLocal: { $gte: now } } ] });

		// Toronto insight (why pending long?)
			const torontoReq = await cityRequests.findOne({ city: /toronto/i }, { projection: { status: 1, requestedAt: 1, lastRequestedAt: 1, processingStartedAt: 1, completedAt: 1, errorMessage: 1 } });
			const torontoEvents = await events.countDocuments({
				$and: [
					{ $or: [ { 'venue.city': 'Toronto' }, { city: 'Toronto' } ] },
					{ $or: [ { date: { $gte: now } }, { startUtc: { $gte: now } }, { startLocal: { $gte: now } } ] }
				]
			});
		const toronto = torontoReq ? {
			status: torontoReq.status,
			hoursSinceRequest: hoursAgo(torontoReq.lastRequestedAt || torontoReq.requestedAt),
			reason: classifyPendingReason(torontoReq),
			hasEvents: torontoEvents > 0,
			events: torontoEvents,
			errorMessage: torontoReq.errorMessage || null
		} : { status: 'unknown', events: torontoEvents };

		// Environment signals (for rate limit/credentials)
		const env = {
			hasTicketmasterKey: !!process.env.TICKETMASTER_API_KEY,
			dbName: process.env.MONGODB_DB || 'sonar'
		};

		return res.status(200).json({
			totals: {
				upcomingEvents: totalUpcoming,
				populatedCities: Array.isArray(populatedCities) ? populatedCities.filter(Boolean).length : 0
			},
			queue,
			pending: pendingWithReasons,
			recentCompletions: completed,
			topCities: cities,
			toronto,
			env,
			generatedAt: new Date().toISOString()
		});
	} catch (err) {
		console.error('pipeline-health error', err);
		return res.status(500).json({ error: 'pipeline health failed', details: err.message });
	}
}

