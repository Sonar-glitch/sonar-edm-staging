import { connectToDatabase } from '../../../lib/mongodb';

function hoursAgo(date) {
	if (!date) return null;
	return Math.round((Date.now() - new Date(date).getTime()) / (1000 * 60 * 60));
}

export default async function handler(req, res) {
	if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' });
	try {
		const { db } = await connectToDatabase();
		const events = db.collection('events_unified');
		const cityRequests = db.collection('cityRequests');
		const now = new Date();

		// Top cities with upcoming counts
		const topCitiesAgg = await events.aggregate([
			{ $match: { $or: [ { date: { $gte: now } }, { startUtc: { $gte: now } }, { startLocal: { $gte: now } } ] } },
			{ $group: { _id: { city: '$venue.city' }, count: { $sum: 1 } } },
			{ $sort: { count: -1 } },
			{ $limit: 50 }
		]).toArray();

		const cityNames = topCitiesAgg.map(c => c._id && c._id.city).filter(Boolean);

		// Fetch queue records for these cities
		const queueRecords = await cityRequests.find({ city: { $in: cityNames.map(n => n.toLowerCase()) } })
			.project({ city: 1, status: 1, requestedAt: 1, lastRequestedAt: 1, processingStartedAt: 1, completedAt: 1, errorMessage: 1 })
			.toArray();
		const queueByCity = {};
		queueRecords.forEach(q => { queueByCity[(q.city || '').toLowerCase()] = q; });

		const cities = topCitiesAgg.map(c => {
			const name = c._id?.city || 'Unknown';
			const q = queueByCity[name.toLowerCase()];
			return {
				city: name,
				upcomingEvents: c.count,
				queueStatus: q?.status || 'n/a',
				hoursSinceRequest: q ? hoursAgo(q.lastRequestedAt || q.requestedAt) : null,
				lastCompletedHoursAgo: q?.completedAt ? hoursAgo(q.completedAt) : null,
				errorMessage: q?.errorMessage || null
			};
		});

		res.status(200).json({ cities, generatedAt: new Date().toISOString() });
	} catch (err) {
		console.error('city-progress error', err);
		res.status(500).json({ error: 'city progress failed', details: err.message });
	}
}

