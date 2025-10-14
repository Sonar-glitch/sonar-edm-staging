import { getServerSession } from 'next-auth/next';
import { authOptions } from "../auth/[...nextauth]";
import { connectToDatabase } from "@/lib/mongodb";

// Contract
// - GET -> { manualGenreOverrides: { [genre]: number }, blocked_artists: string[], excluded_genres: string[], updatedAt?: string }
// - POST -> accepts same shape; persists to user_taste_profiles both top-level and in manual_adjustments for back-compat.

function toLowerArray(arr) {
  return Array.isArray(arr) ? Array.from(new Set(arr.map((x) => String(x).toLowerCase()).filter(Boolean))) : [];
}

function normalizeOverrides(obj) {
  const out = {};
  if (!obj || typeof obj !== 'object') return out;
  for (const [k, v] of Object.entries(obj)) {
    const key = String(k).trim().toLowerCase();
    if (!key) continue;
    const num = Number(v);
    if (!Number.isFinite(num)) continue;
    // Clamp 0..100 for slider-style overrides where 50 is neutral
    out[key] = Math.max(0, Math.min(100, num));
  }
  return out;
}

// Normalize a bucket map (e.g., boosted_genres) into 0..1 values with lower-cased keys.
// If allowZero is true, retain explicit zeros; otherwise drop falsy/zero values.
function normalizeBucketMap(obj = {}, allowZero = false) {
  const out = {};
  if (!obj || typeof obj !== 'object') return out;
  for (const [k, v] of Object.entries(obj)) {
    const key = String(k).trim().toLowerCase();
    if (!key) continue;
    let num = Number(v);
    if (!Number.isFinite(num)) continue;
    if (num > 1) num = num / 100;
    if (num < 0) num = 0;
    if (num > 1) num = 1;
    if (num === 0 && !allowZero) continue;
    out[key] = +num;
  }
  return out;
}

// Convert legacy bucket shape to manualGenreOverrides (0..100 where 50 is neutral)
function bucketsToOverrides(buckets = {}){
  const boosted = buckets.boosted_genres || {};
  const disliked = buckets.disliked_genres || {};
  const result = {};
  const names = new Set([...Object.keys(boosted), ...Object.keys(disliked)]);
  for(const name of names){
    const b = Number(boosted[name]||0); // expect 0..1
    const d = Number(disliked[name]||0); // expect 0..1
    const net = (isFinite(b)? b:0) - (isFinite(d)? d:0);
    const val = 50 + Math.round(net * 50); // move from neutral by net
    // Only store non-neutral values (50 = neutral = no manual adjustment)
    if(val !== 50) {
      result[String(name).toLowerCase()] = Math.max(0, Math.min(100, val));
    }
  }
  return result;
}

// Convert overrides back to legacy buckets (for UI prefill)
function overridesToBuckets(overrides = {}){
  const boosted = {}; const disliked = {};
  for(const [name, raw] of Object.entries(overrides)){
    const v = Number(raw);
    if(!Number.isFinite(v)) continue;
    if(v > 50){ boosted[name] = +(((v-50)/50).toFixed(2)); }
    else if(v < 50){ disliked[name] = +(((50-v)/50).toFixed(2)); }
  }
  return { boosted_genres: boosted, disliked_genres: disliked };
}

export default async function handler(req, res) {
  try {
    const session = await getServerSession(req, res, authOptions);
    if (!session || !session.user) {
      return res.status(401).json({ error: 'Unauthorized' });
    }
    const userKey = (session.user.id || session.user.email || '').toLowerCase();
    if (!userKey) return res.status(400).json({ error: 'Missing user identifier' });

  const { db } = await connectToDatabase();
  const coll = db.collection('user_taste_profiles');
    const orFilter = { $or: [
      { userId: userKey },
      { userEmail: userKey },
      { email: userKey }
    ] };

    if (req.method === 'GET') {
      const doc = await coll.findOne(
        orFilter,
        { projection: { manual_adjustments: 1, manualGenreOverrides: 1, blocked_artists: 1, excluded_genres: 1, updatedAt: 1 } }
      );
      const legacy = doc?.manual_adjustments || {};
      // STRICT: only trust unified manualGenreOverrides; do not reconstitute from legacy to avoid stale resurrection
      const manualGenreOverrides = normalizeOverrides(doc?.manualGenreOverrides || {});
      const blocked_artists = toLowerArray(doc?.blocked_artists || legacy.blocked_artists || []);
      const excluded_genres = toLowerArray(doc?.excluded_genres || legacy.excluded_genres || []);
      // Back-compat echo for current UI expecting manual_adjustments buckets
      const buckets = overridesToBuckets(manualGenreOverrides);
      // Preserve and enforce explicit resets (0) from UI so they remain visible AND override any non-zero bucket entries
      const preservedZeros = (legacy && typeof legacy.boosted_genres_ui === 'object') ? legacy.boosted_genres_ui : {};
      if (preservedZeros && Object.keys(preservedZeros).length) {
        for (const [name] of Object.entries(preservedZeros)) {
          const key = String(name).toLowerCase();
          // If bucket has a non-zero boost/dislike for this key, remove it in favor of explicit zero
          if (buckets.boosted_genres && Object.prototype.hasOwnProperty.call(buckets.boosted_genres, key)) {
            delete buckets.boosted_genres[key];
          }
          if (buckets.disliked_genres && Object.prototype.hasOwnProperty.call(buckets.disliked_genres, key)) {
            delete buckets.disliked_genres[key];
          }
          // Ensure zero entry exists to keep row visible
          if (!buckets.boosted_genres) buckets.boosted_genres = {};
          buckets.boosted_genres[key] = 0;
        }
      }
      const manual_adjustments = {
        ...buckets,
        boosted_artists: legacy.boosted_artists || {},
        disliked_artists: legacy.disliked_artists || {}
      };
      const effectPreview = { updatedAt: doc?.updatedAt, genres: manualGenreOverrides };
      return res.status(200).json({ manualGenreOverrides, blocked_artists, excluded_genres, updatedAt: doc?.updatedAt, manual_adjustments, effectPreview });
    }

    if (req.method === 'POST' || req.method === 'PATCH') {
      const body = (req.body && typeof req.body === 'object') ? req.body : {};
      // Accept both new (manualGenreOverrides) and legacy buckets; merge if both provided
      const fromBuckets = bucketsToOverrides({
        boosted_genres: body.boosted_genres || {},
        disliked_genres: body.disliked_genres || {}
      });
      const manualGenreOverrides = normalizeOverrides({ ...(body.manualGenreOverrides||{}), ...fromBuckets });
      const blocked_artists = toLowerArray(body.blocked_artists || []);
      const excluded_genres = toLowerArray(body.excluded_genres || []);
      const now = new Date();

      // Preserve explicit UI-provided boosted_genres (including zeros) so Reset Genres persists visually
      const boosted_genres_ui = normalizeBucketMap(body.boosted_genres || {}, true);

      const payload = {
        manual_adjustments: {
          manualGenreOverrides,
          boosted_genres_ui, // UI-preserved map (0..1), zeros included for visibility
          blocked_artists,
          excluded_genres,
          updatedAt: now
        },
        manualGenreOverrides,
        blocked_artists,
        excluded_genres,
        updatedAt: now
      };

      // If all boosts were reset to neutral AND there are no explicit UI keys, clear persisted maps
      const hasUIBoosts = Object.keys(boosted_genres_ui||{}).length > 0;
      const isEmpty = Object.keys(manualGenreOverrides||{}).length === 0 && !hasUIBoosts;
      if (isEmpty) {
        await coll.updateMany(
          orFilter,
          { $unset: { manual_adjustments: "", manualGenreOverrides: "" }, $set: { blocked_artists, excluded_genres, updatedAt: now } },
          { upsert: false }
        );
        // If no doc existed, create with preserved exclusions/blocks
        const maybe = await coll.findOne(orFilter, { projection: { _id: 1 } });
        if (!maybe) {
          await coll.updateOne(
            { userId: userKey },
            { $set: { userId: userKey, blocked_artists, excluded_genres, updatedAt: now } },
            { upsert: true }
          );
        }
        // Also clear any legacy user_genre_overrides doc to prevent overridePct dominating final weights
        try {
          const legacy = db.collection('user_genre_overrides');
          await legacy.deleteOne({ userKey });
        } catch {}
        // Clear legacy manual adjustments collection if present
        try {
          const legacyAdj = db.collection('user_manual_adjustments');
          await legacyAdj.deleteOne({ userKey });
        } catch {}
      } else {
        const res = await coll.updateMany(
          orFilter,
          { $set: payload },
          { upsert: false }
        );
        if (res.matchedCount === 0) {
          await coll.updateOne(
            { userId: userKey },
            { $set: { userId: userKey, ...payload } },
            { upsert: true }
          );
        }
      }

      // Invalidate taste profile cache to force rebuild with new manual adjustments
      try {
        const soundColl = db.collection('user_sound_profiles');
        await soundColl.updateMany(
          orFilter,
          { $unset: { profileBuiltAt: "" } }
        );
      } catch (e) {
        console.warn('Failed to invalidate taste profile cache:', e.message);
      }

      // Build response manual_adjustments buckets and merge preserved zeros for UI
      const buckets = overridesToBuckets(manualGenreOverrides);
      if (Object.keys(boosted_genres_ui).length) {
        for (const [name, val] of Object.entries(boosted_genres_ui)) {
          const key = String(name).toLowerCase();
          const alreadyBoosted = buckets.boosted_genres && Object.prototype.hasOwnProperty.call(buckets.boosted_genres, key);
          const alreadyDisliked = buckets.disliked_genres && Object.prototype.hasOwnProperty.call(buckets.disliked_genres, key);
          if (!alreadyBoosted && !alreadyDisliked) {
            if (!buckets.boosted_genres) buckets.boosted_genres = {};
            buckets.boosted_genres[key] = 0;
          }
        }
      }
      const manual_adjustments = {
        ...buckets,
        boosted_artists: body.boosted_artists || {},
        disliked_artists: body.disliked_artists || {}
      };
      return res.status(200).json({ ok: true, manualGenreOverrides, blocked_artists, excluded_genres, updatedAt: now.toISOString(), manual_adjustments });
    }

  return res.status(405).json({ error: 'Method not allowed' });
  } catch (e) {
    console.error('manual-adjustments error:', e);
    return res.status(500).json({ error: 'manual adjustments failed', message: e.message });
  }
}

