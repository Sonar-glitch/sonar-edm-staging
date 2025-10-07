// /pages/api/user/manual-adjustments.js
// Minimal GET + PATCH endpoints to manage user manual adjustment signals (boosts / dislikes / excludes / blocks).
// Storage model: collection user_manual_adjustments { userKey, manual_adjustments:{...}, updatedAt }
// We key by either userId or email (lowercased) for robustness during auth migrations.

import { getServerSession } from 'next-auth/next';
import { authOptions } from '../auth/[...nextauth]';
import { connectToDatabase } from '../../../lib/mongodb';

const CLAMP = (v) => Math.max(0, Math.min(1, Number(v)));
function normalizeWeights(obj){
  const out = {};
  if (!obj || typeof obj !== 'object') return out;
  for (const [k,v] of Object.entries(obj)){
    if (v == null) continue;
    const key = String(k).trim().toLowerCase();
    if (!key) continue;
    const num = Number(v);
    if (isNaN(num)) continue;
    out[key] = CLAMP(num);
  }
  return out;
}

export default async function handler(req,res){
  try {
    const session = await getServerSession(req,res,authOptions);
    if(!session?.user) return res.status(401).json({ error:'Unauthorized' });
    const userKey = (session.user.id || session.user.email || '').toLowerCase();
    if(!userKey) return res.status(400).json({ error:'Missing user identifier' });

    const { db } = await connectToDatabase();
    const coll = db.collection('user_manual_adjustments');

    if (req.method === 'GET'){
      const doc = await coll.findOne({ userKey });
      const manual = doc?.manual_adjustments || {};
      // Inferred suggestions: derive top candidate boosts from taste-profile genrePreferences when user has few manual entries
      let inferredSuggestions = [];
      try {
        const taste = await db.collection('user_sound_profiles').findOne({ $or:[{ userId:userKey }, { email:userKey }] });
        const genrePrefs = Array.isArray(taste?.genrePreferences) ? taste.genrePreferences : [];
        if (genrePrefs.length){
          const existingBoosts = Object.keys(manual?.boosted_genres||{});
          inferredSuggestions = genrePrefs
            .filter(g => g?.name && !existingBoosts.includes(g.name.toLowerCase()))
            .slice(0,5)
            .map(g => ({ name:g.name.toLowerCase(), suggestedWeight: +(Math.min(1, (g.weight||0))).toFixed(2), confidence: g.confidence||0 }));
        }
      } catch(e){ /* non-fatal */ }
  return res.status(200).json({ ok:true, manual_adjustments: manual, updatedAt: doc?.updatedAt, counts: summaryCounts(manual), effectPreview: buildEffectPreview(manual), inferredSuggestions });
    }
    if (req.method === 'PATCH'){
      const body = req.body || {};
      // Accepted shape documented in plan – tolerate partial updates; null removes entry.
      const existing = (await coll.findOne({ userKey }))?.manual_adjustments || {};
      const next = { ...existing };
      const buckets = ['boosted_genres','disliked_genres','boosted_artists','disliked_artists'];
      for (const b of buckets){
        if (body[b]){
          const norm = normalizeWeights(body[b]);
          next[b] = { ...(next[b]||{}), ...norm };
        }
        if (body[b] === null){ delete next[b]; }
      }
      // Arrays
      const arrBuckets = ['blocked_artists','excluded_genres'];
      for (const a of arrBuckets){
        if (Array.isArray(body[a])){
          next[a] = Array.from(new Set(body[a].map(x=>String(x).toLowerCase()).filter(Boolean)));
        }
        if (body[a] === null){ delete next[a]; }
      }
      // Prune zero weights
      for (const b of buckets){
        if (!next[b]) continue;
        for (const k of Object.keys(next[b])) if (!next[b][k]) delete next[b][k];
        if (Object.keys(next[b]).length===0) delete next[b];
      }
      const payload = { userKey, manual_adjustments: next, updatedAt: new Date() };
      await coll.updateOne({ userKey }, { $set: payload }, { upsert:true });
  return res.status(200).json({ ok:true, manual_adjustments: next, counts: summaryCounts(next), effectPreview: buildEffectPreview(next) });
    }
    return res.status(405).json({ error:'Method not allowed'});
  } catch(e){
    console.error('manual-adjustments endpoint error', e);
    return res.status(500).json({ error:'Internal error', message: e.message });
  }
}

function summaryCounts(manual){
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

function buildEffectPreview(manual){
  // Simple heuristic preview: aggregate net boost vs penalties and exclusion flags for quick UI messaging.
  if (!manual) return { netBoost:0, potentialPenalty:0, exclusions:0 };
  const sumVals = (obj)=> Object.values(obj||{}).reduce((a,b)=> a + (Number(b)||0),0);
  const boosts = sumVals(manual.boosted_genres) + sumVals(manual.boosted_artists);
  const dislikes = sumVals(manual.disliked_genres) + sumVals(manual.disliked_artists);
  const exclusions = (manual.blocked_artists?.length||0) + (manual.excluded_genres?.length||0);
  return { netBoost: +(boosts.toFixed(2)), potentialPenalty: +(dislikes.toFixed(2)), exclusions };
}
