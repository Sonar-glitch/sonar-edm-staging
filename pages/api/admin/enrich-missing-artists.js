import { getServerSession } from 'next-auth/next';
import { authOptions } from '../auth/[...nextauth]';
import { isAdmin } from '../../../lib/admin';
import { connectToDatabase as sharedConnect } from '../../../lib/mongodb';

const DB_NAME = process.env.MONGODB_DB || 'sonar';

export default async function handler(req, res) {
	try {
		const session = await getServerSession(req, res, authOptions);
		if (!(await isAdmin(session))) return res.status(403).json({ ok: false, error: 'Forbidden' });

		const method = req.method || 'POST';
		if (!['POST','GET'].includes(method)) return res.status(405).json({ ok: false, error: 'Method not allowed' });

		const { client } = await sharedConnect();
		const db = client.db(DB_NAME);
		const eventsCol = db.collection('events_unified');

		const body = method === 'POST' ? (req.body || {}) : (req.query || {});
		const limit = Math.max(0, parseInt(body.limit ?? '500', 10) || 500);
		const dryRun = String(body.dryRun) === 'true';
		const source = body.source ? String(body.source).toLowerCase() : null;
		const city = body.city ? String(body.city) : null;
		const country = body.country ? String(body.country) : null;
		const upcomingOnly = String(body.upcomingOnly ?? 'true').toLowerCase() !== 'false';

		const now = new Date();
		const startOfTodayUtc = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
		const upcomingExpr = {
			$or: [
				{ startUtc: { $gte: now } },
				{ date: { $gte: startOfTodayUtc } },
				{ startLocal: { $gte: now } }
			]
		};

		const match = upcomingOnly ? { ...upcomingExpr } : {};
		if (source) match.source = source;
		if (city) match['venue.city'] = city;
		if (country) match['venue.country'] = country;

		// Find events missing artists but possibly having artistList (names)
		const cur = eventsCol.find({
			...match,
			$or: [
				{ artists: { $exists: false } },
				{ artists: { $size: 0 } },
			]
		}).project({ _id: 1, name: 1, source: 1, artistList: 1, 'venue.city': 1 });

		let missing = 0, queued = 0;
		const ops = [];
		while (await cur.hasNext()) {
			const d = await cur.next();
			missing++;
			if (limit && queued >= limit) continue;
			let names = Array.isArray(d.artistList) ? d.artistList.map(x=>String(x||'').trim()).filter(Boolean) : [];
			if (names.length === 0) {
				const title = String(d.name || '').trim();
				if (title) names = [title];
			}
			if (names.length === 0) continue;
			const artists = names.map(n => ({ name: n }));
			if (!dryRun) {
				ops.push({ updateOne: { filter: { _id: d._id }, update: { $set: { artists, artistList: names } } } });
			}
			queued++;
		}

		if (!dryRun && ops.length) {
			await eventsCol.bulkWrite(ops, { ordered: false });
		}

		return res.status(200).json({ ok: true, missing, queued, dryRun, source, city, country, upcomingOnly });
	} catch (e) {
		return res.status(500).json({ ok: false, error: String(e?.message || e) });
	}
}
