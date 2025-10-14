import { getServerSession } from 'next-auth/next';
import { authOptions } from '../auth/[...nextauth]';
import { connectToDatabase } from '@/lib/mongodb';

// Small QA endpoint: summarizes a user's manual overrides, reset markers (zeros), and the effective
// per-genre breakdown (base, weekly, manual, interest, final).
//
// GET -> {
//   manualGenreOverrides: { [genre]: 0..100 },
//   boosted_genres_ui: { [genre]: 0 }, // zero reset markers only
//   zeroResetMarkers: string[],
//   finalsByGenre: [{ name, base, weekly, manual, interest, final }],
//   meta: { hasWeekly, weeklyUpdatedAt, interestCounts: { genres, artists }, hasLegacyOverrides, counts, generatedAt }
// }

function clamp01(x) { return x < 0 ? 0 : (x > 1 ? 1 : x); }

function toLowerKeys(obj) {
  const out = {};
  if (!obj || typeof obj !== 'object') return out;
  for (const [k, v] of Object.entries(obj)) {
    const key = String(k || '').trim().toLowerCase();
    if (!key) continue;
    out[key] = v;
  }
  return out;
}

function normalizeOverrides(overrides) {
  // 0..100 where 50 is neutral
  const out = {};
  if (!overrides || typeof overrides !== 'object') return out;
  for (const [k, raw] of Object.entries(overrides)) {
    const key = String(k).trim().toLowerCase();
    const v = Number(raw);
    if (!Number.isFinite(v)) continue;
    out[key] = Math.max(0, Math.min(100, v));
  }
  return out;
}

function overridesToBuckets(overrides = {}) {
  // Convert manualGenreOverrides (0..100, 50=neutral) -> { boosted_genres:0..1, disliked_genres:0..1 }
  const boosted = {}; const disliked = {};
  for (const [name, raw] of Object.entries(overrides)) {
    const v = Number(raw);
    if (!Number.isFinite(v)) continue;
    const key = String(name).toLowerCase();
    if (v > 50) boosted[key] = +(((v - 50) / 50).toFixed(2));
    else if (v < 50) disliked[key] = +(((50 - v) / 50).toFixed(2));
  }
  return { boosted_genres: boosted, disliked_genres: disliked };
}

function scaleInterest(count) {
  // Same scaling as taste-combined: log-capped ~18%
  if (!count) return 0;
  const sign = count < 0 ? -1 : 1;
  const mag = Math.min(0.18, Math.log(1 + Math.abs(count)) / Math.log(1 + 25) * 0.18);
  return +(mag * sign).toFixed(4);
}

export default async function handler(req, res) {
  try {
    const session = await getServerSession(req, res, authOptions);
    if (!session?.user) return res.status(401).json({ error: 'Unauthorized' });

    const userKey = (session.user.id || session.user.email || '').toLowerCase();
    if (!userKey) return res.status(400).json({ error: 'Missing user identifier' });

    if (req.method !== 'GET') {
      return res.status(405).json({ error: 'Method not allowed' });
    }

    const { db } = await connectToDatabase();

    // Fetch unified taste profile (overrides/exclusions/ui map)
    const tasteProfileDoc = await db.collection('user_taste_profiles').findOne(
      { $or: [ { userId: userKey }, { userEmail: userKey }, { email: userKey } ] },
      { projection: { manualGenreOverrides: 1, manual_adjustments: 1, blocked_artists: 1, excluded_genres: 1, updatedAt: 1 } }
    );

    const manualGenreOverrides = normalizeOverrides(tasteProfileDoc?.manualGenreOverrides || {});
    const uiMapRaw = tasteProfileDoc?.manual_adjustments?.boosted_genres_ui || {};
    const boosted_genres_ui = toLowerKeys(uiMapRaw);
    const zeroResetMarkers = Object.entries(boosted_genres_ui)
      .filter(([_, v]) => Number(v) === 0)
      .map(([k]) => k);

    // Fetch sound/taste base + weekly
    const tasteDoc = await db.collection('user_sound_profiles').findOne({
      $or: [ { userId: userKey }, { email: userKey } ]
    }, { projection: { genrePreferences: 1, topGenres: 1, weeklyDeltas: 1 } });

    // Fetch incremental interest counts
    const fullProfile = await db.collection('user_taste_profiles').findOne(
      { $or: [ { userId: userKey }, { userEmail: userKey }, { email: userKey } ] },
      { projection: { incrementalInterest: 1 } }
    );

    // Check presence of legacy absolute overrides (should be unused now)
    const legacyOverridesDoc = await db.collection('user_genre_overrides').findOne({ userKey }).catch(() => null);
    const hasLegacyOverrides = !!legacyOverridesDoc;

    // Build base map from tasteDoc
    const rawGenres = Array.isArray(tasteDoc?.genrePreferences)
      ? tasteDoc.genrePreferences
      : (Array.isArray(tasteDoc?.topGenres) ? tasteDoc.topGenres : []);
    const baseMap = {};
    for (const g of rawGenres) {
      if (!g) continue;
      const name = (g.name || g.genre || g.label || '').toLowerCase();
      if (!name) continue;
      const w = (g.weight || g.value || g.score || 0);
      baseMap[name] = w > 1 ? w / 100 : w; // normalize to 0..1
    }

    // Weekly deltas: support object shapes
    const weeklyObj = (tasteDoc?.weeklyDeltas && (tasteDoc.weeklyDeltas.genres || tasteDoc.weeklyDeltas.topGenres))
      ? (tasteDoc.weeklyDeltas.genres || tasteDoc.weeklyDeltas.topGenres)
      : {};
    const weeklyMap = {};
    if (weeklyObj && typeof weeklyObj === 'object') {
      for (const [k, v] of Object.entries(weeklyObj)) {
        const key = String(k).toLowerCase();
        const val = (typeof v === 'object' && v !== null) ? (v.delta ?? v.change ?? 0) : (Number(v) || 0);
        weeklyMap[key] = val; // can be negative/positive, typically small adjustments
      }
    }

    // Interest counts
    const interestCountsRaw = fullProfile?.incrementalInterest || { genres: {}, artists: {} };
    const interestGenres = interestCountsRaw.genres || {};
    const interestArtists = interestCountsRaw.artists || {};

    // Manual buckets from overrides
    const manualBuckets = overridesToBuckets(manualGenreOverrides);

    // Union of genre keys
    const genreNames = new Set([
      ...Object.keys(baseMap),
      ...Object.keys(weeklyMap),
      ...Object.keys(manualBuckets.boosted_genres || {}),
      ...Object.keys(manualBuckets.disliked_genres || {}),
      ...Object.keys(interestGenres || {})
    ]);

    const finalsByGenre = [];
    for (const name of genreNames) {
      const base = baseMap[name] || 0;
      const weekly = weeklyMap[name] || 0;
      const manualBoost = manualBuckets.boosted_genres?.[name] || 0;
      const manualDislike = (manualBuckets.disliked_genres?.[name] || 0) * -1;
      const manual = manualBoost + manualDislike;
      const interestAdj = scaleInterest(interestGenres[name] || 0);
      const final = clamp01(base + weekly + manual + interestAdj);
      finalsByGenre.push({ name, base, weekly, manual, interest: interestAdj, final });
    }
    finalsByGenre.sort((a, b) => b.final - a.final);

    const weeklyUpdatedAt = tasteDoc?.weeklyDeltas?.updatedAt || null;
    const hasWeekly = Object.keys(weeklyMap).length > 0;
    const meta = {
      hasWeekly,
      weeklyUpdatedAt,
      interestCounts: { genres: Object.keys(interestGenres).length, artists: Object.keys(interestArtists).length },
      hasLegacyOverrides,
      counts: {
        overrides: Object.keys(manualGenreOverrides).length,
        zeroMarkers: zeroResetMarkers.length,
        genresTotal: finalsByGenre.length
      },
      neutralizationRule: 'Zero-only neutralization active',
      generatedAt: new Date().toISOString()
    };

    return res.status(200).json({
      manualGenreOverrides,
      boosted_genres_ui,
      zeroResetMarkers,
      finalsByGenre,
      meta
    });
  } catch (e) {
    console.error('overrides-diagnostics error:', e);
    return res.status(500).json({ error: 'Diagnostics failed', message: e?.message || String(e) });
  }
}
