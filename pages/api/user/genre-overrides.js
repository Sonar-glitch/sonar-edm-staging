// API: Persist and fetch manual genre score overrides for a user
// Contract
// - GET  /api/user/genre-overrides           -> { overrides: { [genreKey]: number }, updatedAt }
// - POST /api/user/genre-overrides { overrides: { [genreKey]: number } }
//   Merges into user_taste_profiles.manualGenreOverrides, stamps updatedAt, returns saved doc

import { getServerSession } from 'next-auth/next';
import { authOptions } from '../auth/[...nextauth]';
import { connectToDatabase } from '@/lib/mongodb';

const toKey = (g) => String(g || '').trim().toLowerCase();

export default async function handler(req, res) {
  try {
    const session = await getServerSession(req, res, authOptions);
    if (!session?.user?.email) {
      return res.status(401).json({ error: 'Unauthorized' });
    }
    const email = String(session.user.email).toLowerCase();
    const { db } = await connectToDatabase();
    const coll = db.collection('user_taste_profiles');

    if (req.method === 'GET') {
      const doc = await coll.findOne({ userId: email }, { projection: { manualGenreOverrides: 1, updatedAt: 1 } });
      return res.status(200).json({ overrides: doc?.manualGenreOverrides || {}, updatedAt: doc?.updatedAt || null });
    }

    if (req.method === 'POST') {
      const body = req.body || {};
      const incoming = body.overrides && typeof body.overrides === 'object' ? body.overrides : {};
      // sanitize numeric values 0..100
      const cleaned = Object.fromEntries(
        Object.entries(incoming)
          .filter(([k,v]) => k && Number.isFinite(Number(v)))
          .map(([k,v]) => [toKey(k), Math.max(0, Math.min(100, Math.round(Number(v))))])
      );

      const now = new Date();
      const update = {
        $set: {
          userId: email,
          updatedAt: now,
        },
        $setOnInsert: { createdAt: now },
        $merge: { manualGenreOverrides: cleaned }
      };

      // Mongo doesn't support $merge natively; emulate merge of nested object
      const current = await coll.findOne({ userId: email }, { projection: { manualGenreOverrides: 1 } });
      const merged = { ...(current?.manualGenreOverrides || {}), ...cleaned };
      const result = await coll.updateOne(
        { userId: email },
        { $set: { manualGenreOverrides: merged, updatedAt: now }, $setOnInsert: { createdAt: now } },
        { upsert: true }
      );

      // Hint downstream caches to recompute event scores (non-blocking best-effort)
      try {
        await fetch('/api/user/refresh-cache', { method: 'POST', headers: { 'Content-Type': 'application/json' } });
      } catch {}

      return res.status(200).json({ success: true, overrides: merged, result });
    }

    res.setHeader('Allow', ['GET', 'POST']);
    return res.status(405).json({ error: 'Method not allowed' });
  } catch (err) {
    console.error('genre-overrides error:', err);
    return res.status(500).json({ error: 'Internal server error', message: err.message });
  }
}
