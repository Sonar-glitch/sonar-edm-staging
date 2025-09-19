import { getServerSession } from 'next-auth/next';
import { authOptions } from '../auth/[...nextauth]';
import { isAdmin } from '../../../lib/admin';
import { connectToDatabase as sharedConnect } from '../../../lib/mongodb';

const DB_NAME = process.env.MONGODB_DB || 'sonar';

function toKey(s) { return String(s || '').trim().toLowerCase(); }

export default async function handler(req, res) {
	try {
		// Support admin session or ADMIN_API_KEY
		let authorized = false;
		try {
			const session = await getServerSession(req, res, authOptions);
			authorized = await isAdmin(session);
		} catch {}
		if (!authorized) {
			const k = req.headers['x-admin-key'] || req.headers['x-api-key'] || req.query?.key;
			const envKey = process.env.ADMIN_API_KEY || process.env.ADMIN_DASHBOARD_API_KEY || process.env.NEXT_PUBLIC_ADMIN_API_KEY;
			if (envKey && k && String(k) === String(envKey)) authorized = true;
		}
		if (!authorized) return res.status(403).json({ ok:false, error: 'Forbidden' });
		if (req.method !== 'POST' && req.method !== 'GET') return res.status(405).json({ ok:false, error: 'Method not allowed' });

		const { client } = await sharedConnect();
		const db = client.db(DB_NAME);
	const col = db.collection('events_unified');
	const artistGenres = db.collection('artistGenres');

		const max = Math.max(1, Math.min(5000, Number(req.body?.limit || req.query?.limit || 1000)));
		const overwrite = String(req.body?.overwrite || req.query?.overwrite || '').toLowerCase() === 'true' || String(req.body?.mode || req.query?.mode || '') === 'overwrite';
		const upcomingOnly = String(req.body?.upcomingOnly || req.query?.upcomingOnly || 'true').toLowerCase() !== 'false';

		const now = new Date();
		const startOfTodayUtc = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
		const upcomingMatch = {
			$or: [
				{ startUtc: { $gte: now } },
				{ date: { $gte: startOfTodayUtc } },
				{ startLocal: { $gte: now } }
			]
		};

		const missingNGSelector = { $or: [ { normalizedGenres: { $exists: false } }, { normalizedGenres: { $size: 0 } } ] };
		const query = overwrite ? (upcomingOnly ? upcomingMatch : {}) : (upcomingOnly ? { $and: [ missingNGSelector, upcomingMatch ] } : missingNGSelector);

		const totalCandidates = await col.countDocuments(query).catch(()=>0);
		let processed = 0, updated = 0;

		// Stream in sorted by nearest date first
		const cursor = col.find(query)
			.sort({ startUtc: 1, date: 1, startLocal: 1 })
			.limit(max)
			.project({ _id:1, artists:1, artistList:1, normalizedGenres:1 });

		const namesToFind = new Set();
		const batchDocs = [];
		while (await cursor.hasNext()) {
			const doc = await cursor.next();
			batchDocs.push(doc);
			const artists = Array.isArray(doc?.artists) ? doc.artists : [];
			for (const a of artists) {
				const n = typeof a === 'object' ? a?.name : a;
				if (n && typeof n === 'string') namesToFind.add(toKey(n));
			}
			// Fallback to artistList (array of names or comma-separated string)
			const al = doc?.artistList;
			if (Array.isArray(al)) {
				for (const n of al) {
					if (n && typeof n === 'string') namesToFind.add(toKey(n));
				}
			} else if (typeof al === 'string') {
				for (const n of al.split(/[,/]|\bb2b\b|\band\b/gi)) {
					const s = toKey(n);
					if (s) namesToFind.add(s);
				}
			}
			processed++;
		}

		const nameArr = Array.from(namesToFind);
		const byLower = new Map();
		if (nameArr.length) {
			const escapeRegExp = (s) => String(s || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
			const orConds = [];
			for (const n of nameArr) {
				const esc = escapeRegExp(n);
				orConds.push({ artistName: { $regex: new RegExp(`^${esc}$`, 'i') } });
				orConds.push({ originalName: { $regex: new RegExp(`^${esc}$`, 'i') } });
				orConds.push({ name: { $regex: new RegExp(`^${esc}$`, 'i') } });
			}
						const cur = artistGenres.find({ $or: orConds }).project({ artistName:1, originalName:1, name:1, genres:1, normalizedGenres:1 });
			while (await cur.hasNext()) {
				const m = await cur.next();
							const raw = Array.isArray(m?.genres) ? m.genres : [];
							const norm = Array.isArray(m?.normalizedGenres) ? m.normalizedGenres : [];
							const gs = [...raw, ...norm];
				const keys = [m?.artistName, m?.originalName, m?.name].map(toKey).filter(Boolean);
				for (const k of keys) {
					if (!byLower.has(k)) byLower.set(k, new Set());
					const set = byLower.get(k);
					for (const g of gs) { const s = toKey(g); if (s) set.add(s); }
				}
			}
		}

		const bulk = col.initializeUnorderedBulkOp();
		let ops = 0;
		for (const e of batchDocs) {
			const current = Array.isArray(e?.normalizedGenres) ? e.normalizedGenres : [];
			const found = new Set(current.map(toKey));
			const artists = Array.isArray(e?.artists) ? e.artists : [];
			for (const a of artists) {
				const n = typeof a === 'object' ? a?.name : a;
				const set = byLower.get(toKey(n));
				if (set) for (const g of set) found.add(g);
			}
			const al = e?.artistList;
			if (Array.isArray(al)) {
				for (const n of al) {
					const set = byLower.get(toKey(n));
					if (set) for (const g of set) found.add(g);
				}
			} else if (typeof al === 'string') {
				for (const n of al.split(/[,/]|\bb2b\b|\band\b/gi)) {
					const set = byLower.get(toKey(n));
					if (set) for (const g of set) found.add(g);
				}
			}
			let merged = Array.from(found);

			// Final fallback: if still empty and source is Ticketmaster with EDM segment/genre, set generic 'electronic dance'
			if (merged.length === 0) {
				try {
					const tmDoc = await col.findOne({ _id: e._id }, { projection: { source:1, classificationIds:1, genre:1, subGenre:1 } });
					const isTM = /ticket\s*master|^tm$|ticketweb/i.test(String(tmDoc?.source || ''));
					const gid = String(tmDoc?.classificationIds?.genreId || '').toLowerCase();
					const sgid = String(tmDoc?.classificationIds?.subGenreId || '').toLowerCase();
					const g = toKey(tmDoc?.genre);
					const sg = toKey(tmDoc?.subGenre);
					const isEdm = ['knvzfz7vavf','dance/electronic','electronic/dance','edm','electronic'].some(x => gid.includes(x) || sgid.includes(x) || g === x || sg === x);
					if (isTM && isEdm) merged = ['electronic dance'];
				} catch {}
			}

			if (overwrite ? merged.length > 0 : merged.length > current.length) {
				bulk.find({ _id: e._id }).updateOne({ $set: { normalizedGenres: merged } });
				ops++;
			}
		}
		if (ops) {
			const r = await bulk.execute().catch(()=>null);
			if (r && r.nModified != null) updated = r.nModified; else updated = ops;
		}

		return res.status(200).json({ ok:true, totalCandidates, processed, updated, overwrite, upcomingOnly });
	} catch (e) {
		return res.status(500).json({ ok:false, error: e.message });
	}
}
