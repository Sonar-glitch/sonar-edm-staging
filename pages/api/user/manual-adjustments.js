import { getServerSession } from 'next-auth/next';
import { authOptions } from "../auth/[...nextauth]";
import { connectToDatabase } from "@/lib/mongodb";

// Shape contract
// - GET returns: { manualGenreOverrides: { [genre: string]: number }, blocked_artists: string[], excluded_genres: string[], updatedAt?: string }
// - POST accepts same shape and persists both top-level fields (manualGenreOverrides, blocked_artists, excluded_genres)
//   and a nested manual_adjustments object for backward compatibility.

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
    out[key] = num; // Expect 0..100 from UI sliders; v2 scorer clamps internally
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

