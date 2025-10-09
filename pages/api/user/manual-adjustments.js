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
    out[key] = num; // UI uses 0..100 sliders; v2 scorer clamps internally
  }
  return out;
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

    if (req.method === 'GET') {
      const doc = await coll.findOne(
        { userId: userKey },
        { projection: { manual_adjustments: 1, manualGenreOverrides: 1, blocked_artists: 1, excluded_genres: 1, updatedAt: 1 } }
      );
      const legacy = doc?.manual_adjustments || {};
      const manualGenreOverrides = normalizeOverrides(doc?.manualGenreOverrides || legacy.manualGenreOverrides || {});
      const blocked_artists = toLowerArray(doc?.blocked_artists || legacy.blocked_artists || []);
      const excluded_genres = toLowerArray(doc?.excluded_genres || legacy.excluded_genres || []);
      return res.status(200).json({ manualGenreOverrides, blocked_artists, excluded_genres, updatedAt: doc?.updatedAt });
    }

    if (req.method === 'POST' || req.method === 'PATCH') {
      const body = (req.body && typeof req.body === 'object') ? req.body : {};
      const manualGenreOverrides = normalizeOverrides(body.manualGenreOverrides || {});
      const blocked_artists = toLowerArray(body.blocked_artists || []);
      const excluded_genres = toLowerArray(body.excluded_genres || []);
      const now = new Date();

      const payload = {
        manual_adjustments: {
          manualGenreOverrides,
          blocked_artists,
          excluded_genres,
          updatedAt: now
        },
        manualGenreOverrides,
        blocked_artists,
        excluded_genres,
        updatedAt: now
      };

      await coll.updateOne(
        { userId: userKey },
        { $set: payload },
        { upsert: true }
      );

      return res.status(200).json({ ok: true, manualGenreOverrides, blocked_artists, excluded_genres, updatedAt: now.toISOString() });
    }

  return res.status(405).json({ error: 'Method not allowed' });
  } catch (e) {
    console.error('manual-adjustments error:', e);
    return res.status(500).json({ error: 'manual adjustments failed', message: e.message });
  }
}

