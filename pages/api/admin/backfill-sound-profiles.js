import { getServerSession } from 'next-auth/next';
import { authOptions } from '../auth/[...nextauth]';
import { isAdmin } from '../../../lib/admin';
import { connectToDatabase as sharedConnect } from '../../../lib/mongodb';

// Backfill user_sound_profiles from userProfiles with safe upserts and dedupe
export default async function handler(req, res) {
	if (req.method !== 'POST') return res.status(405).json({ ok: false, error: 'Method not allowed' });
	try {
		const session = await getServerSession(req, res, authOptions);
		if (!(await isAdmin(session))) return res.status(403).json({ ok: false, error: 'Forbidden' });

		const { db } = await sharedConnect();
		const params = typeof req.body === 'object' && req.body ? req.body : {};
		const limit = Number(params.limit);
		const dryRun = !!params.dryRun;
		const max = Number.isFinite(limit) && limit > 0 ? limit : 0; // 0 = no limit

		const profilesCol = db.collection('userProfiles');
		const cacheCol = db.collection('user_sound_profiles');

		// 1) Optional: dedupe existing cache docs by userId to avoid E11000 on unique index
		let duplicatesFound = 0, dedupDeleted = 0;
		try {
			const dupGroups = await cacheCol.aggregate([
				{ $match: { userId: { $exists: true, $ne: null } } },
				{ $group: { _id: '$userId', ids: { $push: '$_id' }, count: { $sum: 1 } } },
				{ $match: { count: { $gt: 1 } } }
			]).toArray();
			duplicatesFound = dupGroups.length;
			if (!dryRun && dupGroups.length) {
				for (const g of dupGroups) {
					// Keep latest by profileBuiltAt/createdAt; delete the rest
					const docs = await cacheCol.find({ _id: { $in: g.ids } }).project({ _id:1, profileBuiltAt:1, createdAt:1 }).toArray();
					const sorted = docs.sort((a,b)=> (new Date(b.profileBuiltAt||b.createdAt||0)) - (new Date(a.profileBuiltAt||a.createdAt||0)));
					const keepId = sorted[0]?._id;
					const toDelete = sorted.slice(1).map(d=>d._id);
					if (toDelete.length) {
						const del = await cacheCol.deleteMany({ _id: { $in: toDelete } });
						dedupDeleted += del.deletedCount || 0;
					}
				}
			}
		} catch {}

		// 2) Backfill/update cache from userProfiles
		const selector = {};
		const cursor = profilesCol.find(selector).project({ email:1, userId:1, tasteProfile:1, spotifyData:1, topGenres:1, audioFeatures:1 });
		if (max) cursor.limit(max);
		let processed = 0, upserted = 0, updated = 0, errors = 0;
		while (await cursor.hasNext()) {
			const profile = await cursor.next();
			processed++;
			try {
				const normalizedEmail = String(profile?.email || '').toLowerCase();
				const userId = String(profile?.userId || normalizedEmail || '').trim();
				if (!userId) continue;

				const tasteGenres = Array.isArray(profile?.tasteProfile?.genres)
					? profile.tasteProfile.genres
					: (Array.isArray(profile?.topGenres) ? profile.topGenres : []);
				const topGenres = Array.isArray(tasteGenres)
					? tasteGenres.map(g => (g.genre ? g : ({ genre: g.name || g.genre, count: g.count || 1 }))).filter(g => !!g.genre)
					: [];
				const audio = profile?.tasteProfile?.audioProfile || profile?.audioFeatures || null;
				const approxTracks = (
					profile?.spotifyData?.topTracksCount ||
					profile?.tracksAnalyzed ||
					profile?.trackCount ||
					(Array.isArray(topGenres) ? Math.max(0, topGenres.length) : 0)
				);

				const now = new Date();
				const setData = {
					// Avoid touching unique fields here to prevent collisions with other docs
					profileBuiltAt: now,
					expiresAt: new Date(Date.now() + 6 * 60 * 60 * 1000),
					sourceType: 'backfill_from_userProfiles',
					tracksAnalyzed: approxTracks,
					trackCount: approxTracks,
					topGenres: topGenres.slice(0, 25),
					soundCharacteristics: audio ? {
						energy: typeof audio.energy === 'number' ? audio.energy : 0,
						danceability: typeof audio.danceability === 'number' ? audio.danceability : 0,
						valence: typeof audio.valence === 'number' ? audio.valence : 0,
						acousticness: typeof audio.acousticness === 'number' ? audio.acousticness : 0
					} : {},
					confidence: profile?.tasteProfile?.confidence?.score ? (profile.tasteProfile.confidence.score / 100) : 0.6
				};
				const setOnInsert = {
					// Only set unique/identity fields when inserting to avoid dup-key conflicts
					userId,
					email: normalizedEmail,
					createdAt: now
				};

				if (dryRun) continue;
				const r = await cacheCol.updateOne(
					{ userId },
					{ $set: setData, $setOnInsert: setOnInsert },
					{ upsert: true }
				);
				if (r.upsertedCount) upserted++; else if (r.modifiedCount || r.matchedCount) updated++; else updated++;
			} catch (e) {
				errors++;
				// If we hit a duplicate key, try a gentle fallback: update without identity fields
				if (e && /E11000 duplicate key/i.test(String(e.message||''))) {
					try {
						const normalizedEmail = String(profile?.email || '').toLowerCase();
						const userId = String(profile?.userId || normalizedEmail || '').trim();
						await cacheCol.updateOne(
							{ userId },
							{ $set: { profileBuiltAt: new Date() } },
							{ upsert: false }
						);
					} catch {}
				}
			}
		}

		return res.status(200).json({ ok: true, processed, upserted, updated, duplicatesFound, dedupDeleted, errors, dryRun });
	} catch (e) {
		return res.status(500).json({ ok: false, error: e.message });
	}
}

