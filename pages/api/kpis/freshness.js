import { connectToDatabase } from '../../../lib/mongodb';
import { getServerSession } from 'next-auth/next';
import { authOptions } from '../auth/[...nextauth]';

// Returns lightweight freshness KPIs: last fetch timestamps & combined tracks analyzed
export default async function handler(req, res) {
  if (req.method !== 'GET') {
    return res.status(405).json({ error: 'Method not allowed' });
  }
  try {
    const session = await getServerSession(req, res, authOptions).catch(()=>null);
    const { db } = await connectToDatabase();

    // Pull a recent user profile if authenticated (to infer tracks analyzed)
    let profile = null;
    if (session?.user?.email) {
      profile = await db.collection('userProfiles').findOne({ email: session.user.email.toLowerCase() }, { projection: { spotifyData: 1, updatedAt: 1, displayName: 1 } });
    }

    // Derive last fetch timestamps from known collections (heuristic, not heavy aggregations)
    const collections = [
      { key: 'events', col: 'events_unified', dateField: 'updatedAt' },
      { key: 'soundProfiles', col: 'user_sound_profiles', dateField: 'createdAt' },
      { key: 'weeklyDeltas', col: 'weekly_deltas_cache', dateField: 'createdAt' }
    ];

    const freshness = {};
    for (const c of collections) {
      try {
        const doc = await db.collection(c.col).find({}).sort({ [c.dateField]: -1 }).limit(1).next();
        freshness[c.key] = doc?.[c.dateField] || null;
      } catch (e) {
        freshness[c.key] = null;
      }
    }

    // Improved combined tracks analyzed: attempt union of explicit trackIds across profiles + genre profiles.
    // Falls back to summing tracksAnalyzed if no explicit arrays.
    let tracksAnalyzed = 0;
    let combinedTracksAnalyzed = 0;
    try {
      const limit = 400; // safety cap to avoid scanning huge collections
      const soundProfiles = await db.collection('user_sound_profiles')
        .find({}, { projection: { email: 1, tracksAnalyzed: 1, trackIds: 1, topGenres: 1 } })
        .limit(limit)
        .toArray();
      const genreProfiles = await db.collection('user_genre_profiles')
        .find({}, { projection: { trackIds: 1, inferredTrackSample: 1 } })
        .limit(limit)
        .toArray()
        .catch(()=>[]);

      const totalIdSet = new Set();
      let fallbackSum = 0;
      const currentUserEmail = session?.user?.email?.toLowerCase?.();
      for (const p of soundProfiles) {
        if (p.email === currentUserEmail && typeof p.tracksAnalyzed === 'number') {
          tracksAnalyzed = Math.max(tracksAnalyzed, p.tracksAnalyzed);
        }
        if (Array.isArray(p.trackIds) && p.trackIds.length <= 20000) {
          for (const id of p.trackIds) if (id) totalIdSet.add(id);
        } else if (typeof p.tracksAnalyzed === 'number') {
          fallbackSum += p.tracksAnalyzed;
        } else if (Array.isArray(p.topGenres)) {
          // genre counts as rough fallback when nothing else
          const genreCount = p.topGenres.reduce((a,g)=> a + (g.count || 0), 0);
          if (!p.tracksAnalyzed) fallbackSum += genreCount;
        }
      }
      for (const gp of genreProfiles) {
        if (Array.isArray(gp.trackIds)) for (const id of gp.trackIds) if (id) totalIdSet.add(id);
        if (Array.isArray(gp.inferredTrackSample)) for (const id of gp.inferredTrackSample) if (id) totalIdSet.add(id);
      }
      combinedTracksAnalyzed = totalIdSet.size > 0 ? totalIdSet.size : fallbackSum;
      if (tracksAnalyzed === 0) tracksAnalyzed = combinedTracksAnalyzed; // fallback to combined for current user
    } catch (e) {
      console.warn('[freshness] combinedTracksAnalyzed fallback', e.message);
      combinedTracksAnalyzed = tracksAnalyzed; // degrade gracefully
    }

    const payload = {
      success: true,
      freshness,
      profileUpdatedAt: profile?.updatedAt || null,
      tracksAnalyzed, // per current user
      combinedTracksAnalyzed, // deduped union estimate across sample of users
      ts: new Date().toISOString()
    };
    return res.status(200).json(payload);
  } catch (e) {
    console.error('[API] kpis/freshness error', e);
    return res.status(500).json({ success: false, error: 'KPI_FRESHNESS_FAILED', message: e.message });
  }
}
