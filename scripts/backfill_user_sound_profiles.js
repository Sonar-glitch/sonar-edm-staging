#!/usr/bin/env node
/**
 * Backfill weighted user_sound_profiles baseline documents.
 * --------------------------------------------------------
 * Recomputes genrePreferences + soundPreferences using existing
 * canonical taste caches and Spotify stats, annotating track-count
 * evidence so downstream scoring can weight appropriately.
 */
const { spawnSync } = require('child_process');
const { MongoClient } = require('mongodb');

const argv = process.argv.slice(2);
const getArg = (name, fallback) => {
	const directIndex = argv.findIndex(a => a === `--${name}` || a.startsWith(`--${name}=`));
	if (directIndex === -1) return fallback;
	if (argv[directIndex].includes('=')) {
		const [, value] = argv[directIndex].split('=');
		return value ?? fallback;
	}
	return argv[directIndex + 1] ?? fallback;
};
const hasFlag = name => argv.includes(`--${name}`);

const APP = getArg('app', process.env.VERIFY_APP || 'sonar-edm-staging');
const DB_NAME = getArg('db', process.env.MONGODB_DB || null);
const LIMIT = parseInt(getArg('limit', '0'), 10) || 0; // 0 => unlimited
const EMAIL = getArg('email', null);
const ONLY_MISSING = hasFlag('onlyMissing');
const FORCE = hasFlag('force');
const DRY_RUN = hasFlag('dryRun');
const WEIGHT_VERSION = getArg('weightVersion', 'track-count-v1');

const FEATURE_KEYS = ['danceability', 'energy', 'valence', 'acousticness', 'instrumentalness', 'liveness', 'speechiness', 'tempo', 'bpm', 'loudness'];

function getHerokuConfig(app) {
	const result = spawnSync('heroku', ['config', '--app', app], { encoding: 'utf8', shell: true });
	if (result.status !== 0) {
		throw new Error(result.stderr || result.stdout || `Failed to read config for ${app}`);
	}
	const env = {};
	(result.stdout || '').split(/\r?\n/).slice(1).forEach(line => {
		const match = line.match(/^([A-Z0-9_]+):\s+(.*)$/);
		if (match) env[match[1]] = match[2];
	});
	return env;
}

function ensureDbInUri(uri, db) {
	if (!uri) return null;
	const hasDb = /mongodb(\+srv)?:\/\/[^/]+\/.+/.test(uri);
	if (hasDb) return uri;
	const qIndex = uri.indexOf('?');
	if (qIndex !== -1) return `${uri.slice(0, qIndex)}/${db}${uri.slice(qIndex)}`;
	return uri.endsWith('/') ? `${uri}${db}` : `${uri}/${db}`;
}

function normalizeFeatureValue(key, value) {
	if (value == null || !Number.isFinite(+value)) return null;
	const num = +value;
	// Features measured in percentages should be capped 0-1
	if (['danceability', 'energy', 'valence', 'acousticness', 'instrumentalness', 'liveness', 'speechiness'].includes(key)) {
		if (num > 1) return Math.max(0, Math.min(1, num / 100));
		return Math.max(0, Math.min(1, num));
	}
	if (['tempo', 'bpm'].includes(key)) {
		return Math.max(0, num);
	}
	if (key === 'loudness') {
		return num; // allow negative dB values
	}
	return num;
}

function mergeAudioSources(...sources) {
	const aggregate = {};
	const contributions = {};
	sources.filter(Boolean).forEach(source => {
		Object.entries(source).forEach(([key, rawValue]) => {
			if (!FEATURE_KEYS.includes(key)) return;
			const value = normalizeFeatureValue(key, rawValue);
			if (value == null) return;
			if (!aggregate[key]) {
				aggregate[key] = { sum: 0, count: 0 };
			}
			aggregate[key].sum += value;
			aggregate[key].count += 1;
		});
	});

	const soundPreferences = {};
	const featureContribution = {};
	FEATURE_KEYS.forEach(key => {
		if (aggregate[key]) {
			soundPreferences[key] = +(aggregate[key].sum / aggregate[key].count).toFixed(6);
			featureContribution[key] = aggregate[key].count;
		} else {
			soundPreferences[key] = null;
			featureContribution[key] = 0;
		}
	});

	const vector = FEATURE_KEYS.map(key => soundPreferences[key] ?? 0);
	return { soundPreferences, featureContribution, vector };
}

function buildGenrePreferences(profile, trackEvidence) {
	const genres = Array.isArray(profile?.tasteProfile?.genres) ? profile.tasteProfile.genres : [];
	if (!genres.length) return { genrePreferences: [], topGenres: [], totalWeight: 0 };

	const totalWeight = genres.reduce((sum, g) => sum + (typeof g.weight === 'number' ? g.weight : (g.count || 0) || 0), 0) || 1;
	const weightToTrackRatio = trackEvidence > 0 ? trackEvidence / totalWeight : 1;

	const genrePreferences = genres.map(g => {
		const baseWeight = typeof g.weight === 'number' ? g.weight : (g.count || 0) || 0;
		const share = baseWeight / totalWeight;
		return {
			name: g.genre || g.name,
			weight: +baseWeight.toFixed(6),
			share: +share.toFixed(6),
			estimatedTrackCount: Math.max(1, Math.round(baseWeight * weightToTrackRatio))
		};
	}).filter(g => g.name);

	const topGenres = genrePreferences
		.slice(0, 15)
		.map(g => ({ genre: g.name, count: g.estimatedTrackCount }));

	return { genrePreferences, topGenres, totalWeight };
}

async function main() {
	try {
		const cfg = getHerokuConfig(APP);
		const baseUri = (process.env.MONGODB_URI || cfg.MONGODB_URI || '').trim();
		if (!baseUri) throw new Error('Missing MONGODB_URI from local env or Heroku config');
		const dbName = (DB_NAME || process.env.MONGODB_DB || cfg.MONGODB_DB || 'sonaredm').trim();
		const uri = ensureDbInUri(baseUri, dbName);
		const client = new MongoClient(uri, { maxPoolSize: 5 });
		await client.connect();
		const db = client.db();

		const usersCol = db.collection('userProfiles');
		const soundProfilesCol = db.collection('user_sound_profiles');

		const match = {};
		if (EMAIL) {
			match.email = EMAIL;
		}
		if (ONLY_MISSING) {
			match.$or = [
				{ 'canonicalTasteCached.audioFeatures': { $exists: true } },
				{ 'tasteProfile.genres.0': { $exists: true } }
			];
		}

		const cursor = usersCol.find(match).sort({ updatedAt: -1 });
		if (LIMIT > 0) cursor.limit(LIMIT);

		let processed = 0;
		let updated = 0;
		let skipped = 0;
		let missingSources = 0;

		while (await cursor.hasNext()) {
			const profile = await cursor.next();
			processed++;

			const userId = profile.spotifyId || profile.email;
			if (!userId) {
				skipped++;
				continue;
			}

					const existing = await soundProfilesCol.findOne({ userId });
					const needsUpdate = FORCE || shouldUpdate(existing);
					if (!needsUpdate) {
						skipped++;
						continue;
					}

			const trackEvidence = Math.max(
				profile.spotifyData?.topTracksCount || 0,
				profile.spotifyData?.recentTracksCount || 0,
				profile.spotifyData?.savedTracksCount || 0,
				existing?.totalTrackEvidence || existing?.trackCount || 0,
				profile.tasteProfile?.genres?.length || 0
			);

			const canonicalAudio = profile.canonicalTasteCached?.audioFeatures || null;
			const tasteAudio = profile.tasteProfile?.audioProfile || null;
			const baselineAudio = canonicalAudio || tasteAudio;

					if (!baselineAudio && !profile.tasteProfile?.genres?.length) {
				missingSources++;
				continue;
			}

			const { genrePreferences, topGenres } = buildGenrePreferences(profile, Math.max(trackEvidence, 1));
			const { soundPreferences, featureContribution, vector } = mergeAudioSources(canonicalAudio, tasteAudio);

			const totalFeatureContrib = Object.values(featureContribution).reduce((sum, val) => sum + val, 0);
					const totalTracksInferred = Math.max(trackEvidence, totalFeatureContrib, 1);

			const update = {
				userId,
				email: (profile.email || '').toLowerCase(),
				weightVersion: WEIGHT_VERSION,
				weightingStrategy: 'track-count',
			totalTrackEvidence: totalTracksInferred,
			trackCount: totalTracksInferred,
						tracksAnalyzed: totalTracksInferred,
				profileBuiltAt: existing?.profileBuiltAt || new Date(),
				baselineSources: {
					canonicalTasteCached: !!canonicalAudio,
					tasteProfileAudio: !!tasteAudio
				},
				genrePreferences,
				topGenres,
				soundPreferences,
						soundCharacteristics: soundPreferences,
				soundPreferencesVector: vector,
				soundPreferencesContribution: featureContribution,
				soundPreferencesUpdatedAt: new Date(),
				updatedAt: new Date()
			};

			if (DRY_RUN) {
				console.log('DRY_RUN preview:', JSON.stringify({ userId, update }, null, 2));
						updated++;
				continue;
			}

			await soundProfilesCol.updateOne(
				{ userId },
				{
					$setOnInsert: { createdAt: new Date() },
					$set: update
				},
				{ upsert: true }
			);
			updated++;
		}

		console.log('\nUSER_SOUND_PROFILE_BACKFILL');
		console.log(JSON.stringify({ processed, updated, skipped, missingSources, limit: LIMIT, onlyMissing: ONLY_MISSING, dryRun: DRY_RUN, force: FORCE, weightVersion: WEIGHT_VERSION }, null, 2));

		await client.close();
	} catch (err) {
		console.error('backfill_user_sound_profiles failed:', err.message);
		process.exit(1);
	}
}

function shouldUpdate(existing) {
	if (!existing) return true;
	if (!existing.weightVersion) return true;
	return existing.weightVersion !== WEIGHT_VERSION;
}

main();
