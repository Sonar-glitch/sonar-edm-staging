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

		const { limit: limitStr, source, transientOnly, permanentOnly } = req.body || {};
		const limit = Math.max(1, Math.min(100, Number(limitStr) || 10));
		const { client } = await sharedConnect();
		const db = client.db(DB_NAME);
		const cityRequests = db.collection('cityRequests');

		// Helpers
		const normalizeSourceName = (name) => {
			const s = String(name || '').toLowerCase();
			if (/ticket\s*master|tm\b/.test(s)) return 'ticketmaster';
			if (/edm\s*train/.test(s)) return 'edmtrain';
			if (/resident\s*advisor|\bra\b/.test(s)) return 'resident-advisor';
			if (/bands\s*in\s*town/.test(s)) return 'bandsintown';
			if (/songkick/.test(s)) return 'songkick';
			if (/eventbrite/.test(s)) return 'eventbrite';
			if (/get\s*-?in/.test(s)) return 'get-in';
			return s || 'unknown';
		};

		const providerRegexByKey = {
			ticketmaster: /ticketmaster/i,
			edmtrain: /edm\s*train/i,
			'resident-advisor': /resident\s*advisor|\bra\b/i,
			bandsintown: /bands\s*in\s*town|bandsintown/i,
			songkick: /songkick/i,
			eventbrite: /eventbrite/i,
			'get-in': /get-?in/i,
		};

		// Pull most recent error records (status:error OR has errorMessage)
		const match = { $or: [ { status: 'error' }, { errorMessage: { $exists: true, $ne: null } } ] };
		if (source) {
			const key = normalizeSourceName(source);
			const provRe = providerRegexByKey[key] || new RegExp(key.replace(/[-/\\^$*+?.()|[\]{}]/g, ''), 'i');
			match.$and = [
				{ $or: [ { errorSource: key }, { errorMessage: { $regex: provRe } } ] }
			];
		}

		// Optional classification filters
		const transientRe = /429|rate limit|Too Many Requests|5\d{2}\b|ECONNRESET|ETIMEDOUT|timeout|network|ENOTFOUND|ECONNREFUSED|fetch failed/i;
		const permanentRe = /403|401|unauthorized|forbidden|captcha|blocked|access denied|404|not found|no events/i;
		if (transientOnly) {
			(match.$and = match.$and || []).push({ errorMessage: { $regex: transientRe } });
		}
		if (permanentOnly) {
			(match.$and = match.$and || []).push({ errorMessage: { $regex: permanentRe } });
		}
		const recent = await cityRequests
			.find(match)
			.project({ _id: 1, city: 1, status: 1, priority: 1, errorMessage: 1, errorSource: 1, updatedAt: 1 })
			.sort({ updatedAt: -1 })
			.limit(limit)
			.toArray();

		if (!recent.length) return res.status(200).json({ ok: true, requeued: 0, note: 'No error records found' });

		const ids = recent.map(r => r._id);
		const now = new Date();
		const result = await cityRequests.updateMany(
			{ _id: { $in: ids } },
			{ $set: { status: 'pending', errorMessage: null, errorSource: null, lastRequestedAt: now }, $inc: { priority: 1 } }
		);

		return res.status(200).json({ ok: true, requeued: result.modifiedCount || 0 });
	} catch (e) {
		return res.status(500).json({ ok: false, error: e.message });
	}
}

