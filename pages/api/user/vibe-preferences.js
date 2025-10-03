// API: Persist and fetch vibe preferences with 'Any' state memory semantics
// GET:  -> { vibe: { venue:[], eventType:[], ticketPrice:[], distance:[] }, updatedAt }
// POST: { vibe } merges and stores in userProfiles.preferences.vibe

import { getServerSession } from 'next-auth/next';
import { authOptions } from '../auth/[...nextauth]';
import { connectToDatabase } from '@/lib/mongodb';

export default async function handler(req, res) {
  try {
    const session = await getServerSession(req, res, authOptions);
    if (!session?.user?.email) return res.status(401).json({ error: 'Unauthorized' });
    const email = session.user.email.toLowerCase();
    const { db } = await connectToDatabase();
    const coll = db.collection('userProfiles');

    if (req.method === 'GET') {
      const doc = await coll.findOne({ email }, { projection: { preferences: 1, updatedAt: 1 } });
      const vibe = doc?.preferences?.vibe || {};
      return res.status(200).json({ vibe, updatedAt: doc?.updatedAt || null });
    }

    if (req.method === 'POST') {
      const body = req.body || {};
      const vibe = body && typeof body === 'object' ? body : {};
      // Normalize: ensure arrays, keep 'Any' plus selections
      const normList = (xs) => Array.isArray(xs) ? Array.from(new Set(xs.map(String))) : [];
      const normalized = {
        venue: normList(vibe.venue),
        eventType: normList(vibe.eventType),
        ticketPrice: normList(vibe.ticketPrice),
        distance: normList(vibe.distance),
      };
      const now = new Date();
      const result = await coll.updateOne(
        { email },
        { $set: { 'preferences.vibe': normalized, updatedAt: now } },
        { upsert: true }
      );
      return res.status(200).json({ success: true, vibe: normalized, result });
    }

    res.setHeader('Allow', ['GET', 'POST']);
    return res.status(405).json({ error: 'Method not allowed' });
  } catch (err) {
    console.error('vibe-preferences error:', err);
    return res.status(500).json({ error: 'Internal server error', message: err.message });
  }
}
