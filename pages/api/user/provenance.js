// /pages/api/user/provenance.js
// Returns aggregated provenance + counts for taste profile, manual adjustments, interaction stats.
// Caches result in-memory per user for 30 minutes unless force=true.

import { getServerSession } from 'next-auth/next';
import { authOptions } from '../auth/[...nextauth]';
import { connectToDatabase } from '../../../lib/mongodb';

const CACHE = new Map(); // userKey -> { ts, data }
const TTL_MS = 30 * 60 * 1000;

export const config = { api: { bodyParser: false } };

function buildResponse(manual, profile, interaction){
  const genrePrefs = (profile?.genrePreferences||[]).length;
  const tracksAnalyzed = profile?.dataSources?.genreProfile?.tracksAnalyzed || profile?.trackCount || 0;
  const soundChars = profile?.soundCharacteristics ? Object.keys(profile.soundCharacteristics).length : 0;
  const interactionGenres = Object.keys(interaction?.recency_genre_counts||{}).length;
  const manualCounts = manual?.counts || {};
  return {
    genrePreferences: genrePrefs,
    tracksAnalyzed,
    soundCharacteristics: soundChars,
    interactionGenres,
    manualAdjustments: manualCounts,
    updatedAt: new Date().toISOString()
  };
}

export default async function handler(req,res){
  try {
    const session = await getServerSession(req,res,authOptions);
    if(!session?.user) return res.status(401).json({ error:'Unauthorized' });
    const userKey = (session.user.id || session.user.email || '').toLowerCase();
    if(!userKey) return res.status(400).json({ error:'Missing user identifier' });

    const force = req.query.force === '1';
    const cached = CACHE.get(userKey);
    if (!force && cached && (Date.now() - cached.ts) < TTL_MS){
      return res.status(200).json({ ok:true, provenance: cached.data, source:'cache' });
    }

    const { db } = await connectToDatabase();
    const manualDoc = await db.collection('user_manual_adjustments').findOne({ userKey }) || {};
    const profile = await db.collection('user_sound_profiles').findOne({ $or:[{ userId:userKey }, { email:userKey }] }) || {};
    const interactionStats = (profile?.interaction_stats) || {}; // placeholder until separate collection
    const response = buildResponse({ counts: manualDoc.manual_adjustments? summarize(manualDoc.manual_adjustments): {} }, profile, interactionStats);
    CACHE.set(userKey, { ts:Date.now(), data: response });
    return res.status(200).json({ ok:true, provenance: response, source:'fresh' });
  } catch(e){
    console.error('provenance endpoint error', e);
    return res.status(500).json({ error:'Internal error', message:e.message });
  }
}

function summarize(manual){
  const c = (m)=> m && typeof m==='object' ? Object.keys(m).length : 0;
  return {
    boosted_genres: c(manual?.boosted_genres),
    disliked_genres: c(manual?.disliked_genres),
    boosted_artists: c(manual?.boosted_artists),
    disliked_artists: c(manual?.disliked_artists),
    blocked_artists: Array.isArray(manual?.blocked_artists)? manual.blocked_artists.length:0,
    excluded_genres: Array.isArray(manual?.excluded_genres)? manual.excluded_genres.length:0
  };
}
