// /pages/api/user/interest-taste-patch.js
// Lightweight endpoint to incrementally patch user taste profile when a user marks/unmarks an event as "Interested".
// This augments (does not replace) the heavier Spotify / Essentia ingestion.
// Strategy: maintain counters for genres & artists inside user_taste_profiles.incrementalInterest.{genres|artists}
// We DO NOT recalc full normalized weights here; downstream consumers can merge.

import { getServerSession } from 'next-auth/next';
import { authOptions } from '../auth/[...nextauth]';
import { connectToDatabase } from '../../../lib/mongodb';

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  try {
    const session = await getServerSession(req, res, authOptions);
    if (!session?.user?.email) return res.status(401).json({ error: 'Unauthorized' });

    const { eventId, action, genres = [], artists = [] } = req.body || {};
    if (!eventId || !['add','remove'].includes(action)) {
      return res.status(400).json({ error: 'eventId and action(add|remove) required' });
    }

    const { db } = await connectToDatabase();
    const coll = db.collection('user_taste_profiles');
    const userEmail = session.user.email.toLowerCase();

  const profile = await coll.findOne({ userEmail });
  const base = profile?.incrementalInterest || { genres: {}, artists: {}, totalAdds: 0, totalRemoves: 0 };
  const interaction = profile?.interaction_stats || { recency_genre_counts: {}, interest_genre_counts: {} };

    const mutateCounts = (bucket, list, delta) => {
      for (const raw of list) {
        if (!raw) continue;
        const key = String(raw).toLowerCase();
        bucket[key] = (bucket[key] || 0) + delta;
        // Allow negative accumulation (explicit demotion). Hard floor at -50 to avoid runaway.
        if (bucket[key] < -50) bucket[key] = -50;
      }
    };

    if (action === 'add') {
      mutateCounts(base.genres, genres, 1);
      mutateCounts(base.artists, artists, 1);
      base.totalAdds += 1;
    } else {
      mutateCounts(base.genres, genres, -1);
      mutateCounts(base.artists, artists, -1);
      base.totalRemoves += 1;
    }

    // Update interaction stats maps (genre focused for now)
    const updateGenreBuckets = (list, delta) => {
      for (const raw of list){
        if (!raw) continue;
        const key = String(raw).toLowerCase();
        interaction.recency_genre_counts[key] = (interaction.recency_genre_counts[key] || 0) + delta;
        // Permit negative recency to reflect stronger avoidance; clamp range
        if (interaction.recency_genre_counts[key] < -100) interaction.recency_genre_counts[key] = -100;
        interaction.interest_genre_counts[key] = (interaction.interest_genre_counts[key] || 0) + (delta>0?1:-1);
        if (interaction.interest_genre_counts[key] < -100) interaction.interest_genre_counts[key] = -100;
      }
      // Trim to top 50 genres by count to prevent unbounded growth
      for (const bucketKey of ['recency_genre_counts','interest_genre_counts']){
        const bucket = interaction[bucketKey];
        const entries = Object.entries(bucket).sort((a,b)=> b[1]-a[1]);
        if (entries.length > 50){
          const trimmed = entries.slice(0,50);
            interaction[bucketKey] = Object.fromEntries(trimmed);
        }
      }
    };
    updateGenreBuckets(genres, action==='add'? 1 : -1);

    await coll.updateOne(
      { userEmail },
      { $set: { incrementalInterest: base, interaction_stats: interaction, lastInterestPatchAt: new Date() } },
      { upsert: true }
    );

    return res.status(200).json({ ok: true, eventId, action, counts: { genres: Object.keys(base.genres).length, artists: Object.keys(base.artists).length, interactionGenres: Object.keys(interaction.recency_genre_counts).length } });
  } catch (e) {
    console.error('interest-taste-patch error', e);
    return res.status(500).json({ error: 'Internal error', message: e.message });
  }
}
