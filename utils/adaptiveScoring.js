// utils/adaptiveScoring.js
// Lightweight adaptive scoring engine (first pass) implementing the simplified spec.
// All scores are 0..1. Missing data -> neutral mid values with reduced confidence.
// NOTE: This is intentionally heuristic until richer data (popularity, embeddings) lands.

export const SCORING_VERSION = 'adaptive-v1.1-attenuated-practical';

const NICHE_GENRES = new Set([
  'deep_techno','minimal_techno','ambient','dub_techno','hard_techno','industrial','experimental','leftfield','acid_techno','breaks','drum_and_bass','hardcore','uk_garage','footwork','juke','gqom'
]);

const BASE_WEIGHTS = {
  music_similarity: 0.35,
  manual_adjustments: 0.25,
  interaction_similarity: 0.20,
  practical_constraints: 0.15,
  discovery_potential: 0.05
};

const THRESHOLDS = {
  min_strength: 0.10,
  strong_signal: 0.7,
  negative_cutoff: -0.30
};

// Extract a best-effort artist name from mixed inputs (string or object)
function toArtistName(x){
  if (!x) return '';
  if (typeof x === 'string') return x;
  if (typeof x === 'object'){
    // common shapes: { name }, { originalName: { name } }, { artistName }
    return x.name || (x.originalName && x.originalName.name) || x.artistName || '';
  }
  return '';
}

function normalizeArtistArray(arr){
  if (!Array.isArray(arr)) return [];
  return arr.map(toArtistName).map(s => (s||'').trim()).filter(Boolean);
}

function safeLowerSet(arr){
  return new Set((Array.isArray(arr)? arr: []).map(x => String(x).toLowerCase()).filter(Boolean));
}

function computeMusicSimilarity(userTasteProfile, event){
  // Genres: filter out placeholders like 'unknown'
  const rawGenres = Array.isArray(event.genres) ? event.genres : (event.primaryGenre ? [event.primaryGenre] : []);
  const cleanedGenres = rawGenres
    .map(g => (g==null? '' : String(g)))
    .map(g => g.trim().toLowerCase())
    .filter(g => g && g !== 'unknown' && g !== 'other' && g !== 'misc');
  const eventGenres = new Set(cleanedGenres);

  // Artists: support array of strings or objects with name/originalName
  const artistNames = normalizeArtistArray(event.artists || [])
    .map(a => a.toLowerCase());
  const eventArtists = new Set(artistNames);

  // User prefs
  const userGenres = (userTasteProfile?.genrePreferences || [])
    .map(g => ({ name: (g.name||'').toLowerCase(), weight: g.weight || g.score || g.value || 0 }));
  const weightMap = new Map(userGenres.map(g => [g.name, g.weight]));

  // Genre overlap (weighted average over event genre set)
  let overlapWeight = 0; let denom = 0;
  for (const g of eventGenres){
    const w = weightMap.get(g) ?? 0;
    overlapWeight += w; denom += 1;
  }
  const genreScore = denom ? (overlapWeight / Math.max(1, denom)) : 0;

  // Artist overlap (coarse): fraction of event artists present in user's liked artists
  const likedArtists = safeLowerSet((userTasteProfile?.topArtists) || (userTasteProfile?.artists) || []);
  let artistHits = 0; for (const a of eventArtists) if (likedArtists.has(a)) artistHits++;
  const artistScore = eventArtists.size ? (artistHits / eventArtists.size) : 0.0;

  // Neutral handling: if event provides no usable music metadata, treat score as neutral
  const hasGenres = eventGenres.size > 0;
  const hasArtists = eventArtists.size > 0;
  const overallRaw = 0.6*genreScore + 0.4*artistScore;
  const overall = (hasGenres || hasArtists) ? overallRaw : 0.5; // neutral mid if completely unknown

  // Confidence should reflect BOTH user evidence and event data quality
  const userEvidence = (userGenres.length + likedArtists.size);
  const baseConfidence = userEvidence ? Math.min(1, userEvidence/50) : 0.2;
  // Event quality cap: full when both present, partial when one, very low when none
  const eventQuality = (hasGenres && hasArtists) ? 1 : ((hasGenres || hasArtists) ? 0.6 : 0.08);
  const confidence = Math.min(baseConfidence, eventQuality);

  return { overall, confidence, genreScore, artistScore };
}

function computeManualAdjustments(userTasteProfile, event){
  const adj = userTasteProfile?.manual_adjustments || {};
  const boostsG = adj.boosted_genres || {}; const boostsA = adj.boosted_artists || {};
  const dislikedG = adj.disliked_genres || {}; const dislikedA = adj.disliked_artists || {};
  const eventGenres = safeLowerSet(Array.isArray(event.genres)? event.genres : (event.primaryGenre? [event.primaryGenre] : []));
  const eventArtists = safeLowerSet(normalizeArtistArray(event.artists || []));
  let boost = 0; let penalty = 0; let counted = 0;
  eventGenres.forEach(g=>{ if (boostsG[g]!=null){ boost += boostsG[g]; counted++; } if (dislikedG[g]!=null){ penalty += dislikedG[g]*0.8; counted++; }});
  eventArtists.forEach(a=>{ if (boostsA[a]!=null){ boost += boostsA[a]; counted++; } if (dislikedA[a]!=null){ penalty += dislikedA[a]; counted++; }});
  const raw = Math.max(0, boost - penalty);
  const overall = Math.min(1, raw);
  const confidence = counted ? Math.min(1, counted/10) : 0.1;
  return { overall, confidence, boost, penalty };
}

function computeInteractionSimilarity(userTasteProfile, event){
  const stats = userTasteProfile?.interaction_stats || {};
  const recencyCounts = stats.recency_genre_counts || {};
  const interestCounts = stats.interest_genre_counts || stats.recency_genre_counts || {};
  const eventGenres = safeLowerSet(event.genres || [event.primaryGenre]);
  let recHit = 0; let recDen = 0; let intHit=0; let intDen=0;
  eventGenres.forEach(g=>{ const v = recencyCounts[g]; if (v){ recHit += v; } recDen += 1; const iv = interestCounts[g]; if (iv){ intHit += iv; } intDen += 1; });
  const recPart = recDen ? Math.min(1, (recHit/recDen)/5) : 0; // coarse normalization
  const intPart = intDen ? Math.min(1, (intHit/intDen)/5) : 0;
  const overall = 0.55*recPart + 0.45*intPart;
  const evidence = Object.keys(recencyCounts).length + Object.keys(interestCounts).length;
  const confidence = evidence ? Math.min(1, evidence/40) : 0.15;
  return { overall, confidence, recPart, intPart };
}

function computePracticalConstraints(userTasteProfile, event){
  // Heuristics: location & date proximity
  const userCity = (userTasteProfile?.homeCity || userTasteProfile?.city || '').toLowerCase();
  // Support both string and object-shaped locations
  let eventLoc = '';
  let hasEventCity = false;
  try {
    const loc = event.location;
    if (typeof loc === 'string') {
      eventLoc = loc.toLowerCase();
      hasEventCity = !!eventLoc;
    } else if (loc && typeof loc === 'object') {
      const parts = [
        loc.city || loc.town || loc.municipality || loc.name,
        loc.state || loc.stateCode || loc.region || loc.province,
        loc.country || loc.countryCode
      ].filter(Boolean);
      hasEventCity = parts.length > 0;
      eventLoc = parts.join(', ').toLowerCase();
    } else {
      eventLoc = '';
      hasEventCity = false;
    }
  } catch {
    eventLoc = '';
    hasEventCity = false;
  }

  // Location score: if we cannot relate event and user location, keep conservative baseline
  let locationScore;
  if (userCity && eventLoc && eventLoc.includes(userCity)) {
    locationScore = 1.0; // clear city match
  } else if (userCity && hasEventCity) {
    locationScore = 0.7; // has data but not a match
  } else if (!userCity && hasEventCity) {
    locationScore = 0.7; // only event has city
  } else {
    locationScore = 0.6; // neither side has city context
  }

  // Time preference: small boost for evenings, avoid saturating at 1 without explicit user prefs
  let timeScore = 0.8;
  try {
    const dt = new Date(event.date);
    const h = dt.getHours();
    if (isFinite(h)) {
      if (h >= 18 || h <= 2) timeScore = 0.9; // slight evening boost
      else timeScore = 0.8; // daytime neutral
    }
  } catch {}

  // Price suitability: treat 0/unknown as neutral; prefer affordable but avoid maxing out
  let priceScore = 0.85;
  let priceNum = NaN;
  if (typeof event.price === 'number') {
    priceNum = event.price;
  } else if (typeof event.price === 'string') {
    // Extract first numeric token (handles "$47.41")
    const m = event.price.match(/[-+]?[0-9]*\.?[0-9]+/);
    if (m) priceNum = parseFloat(m[0]);
  }
  if (!isNaN(priceNum)) {
    if (priceNum === 0) {
      priceScore = 0.85; // unknown/free -> neutral, not max
    } else if (priceNum <= 30) {
      priceScore = 0.95;
    } else if (priceNum > 80) {
      priceScore = 0.6;
    } else {
      priceScore = 0.85;
    }
  }

  const overall = (locationScore*0.45 + timeScore*0.25 + priceScore*0.30);

  // Confidence reflects input signal richness. For anon users, event data is all we have.
  const locationSignal = (userCity ? 1 : 0) + (hasEventCity ? 1 : 0);
  let confidence = 0.5; // base for anonymous user with no event location
  if (hasEventCity) {
    confidence = 0.7; // anon user, but event has location
  }
  if (userCity && hasEventCity) {
    confidence = 0.85; // logged-in user, full context
  }

  return { overall, confidence, locationScore, timeScore, priceScore };
}

function computeDiscoveryPotential(userTasteProfile, event){
  const eventGenres = safeLowerSet(event.genres || [event.primaryGenre]);
  const userGenres = safeLowerSet((userTasteProfile?.genrePreferences||[]).map(g=>g.name));
  let rareHits = 0; eventGenres.forEach(g => { if (!userGenres.has(g) && NICHE_GENRES.has(g)) rareHits++; });
  const nicheFactor = rareHits ? Math.min(1, 0.5 + rareHits*0.25) : 0; // up to 1
  const explorer = userTasteProfile?.discovery_profile?.explorer_score ?? 0.3;
  const overall = nicheFactor * explorer;
  const confidence = nicheFactor ? Math.min(1, 0.4 + nicheFactor*0.6) : 0.2;
  return { overall, confidence, nicheFactor, explorer };
}

function hardExclusion(userTasteProfile, event){
  const adj = userTasteProfile?.manual_adjustments || {};
  const blocked = safeLowerSet(adj.blocked_artists || []);
  const excluded = safeLowerSet(adj.excluded_genres || []);
  const eventArtists = safeLowerSet(normalizeArtistArray(event.artists || []));
  const eventGenres = safeLowerSet(Array.isArray(event.genres)? event.genres : (event.primaryGenre? [event.primaryGenre] : []));
  const excludedArtists = [...eventArtists].filter(a=>blocked.has(a));
  const excludedGenres = [...eventGenres].filter(g=>excluded.has(g));
  const should = excludedArtists.length>0 || excludedGenres.length>0;
  return { should_exclude: should, excluded_artists: excludedArtists, excluded_genres: excludedGenres };
}

function softPenalties(userTasteProfile, event){
  const adj = userTasteProfile?.manual_adjustments || {};
  const dislikedA = adj.disliked_artists || {}; const dislikedG = adj.disliked_genres || {};
  const eventArtists = safeLowerSet(normalizeArtistArray(event.artists || []));
  const eventGenres = safeLowerSet(Array.isArray(event.genres)? event.genres : [event.primaryGenre]);
  let total = 0; const artist_penalties=[]; const genre_penalties=[];
  eventArtists.forEach(a=>{ if (dislikedA[a]!=null){ const p = dislikedA[a]*0.3; artist_penalties.push({artist:a, penalty:p}); total += p; }});
  eventGenres.forEach(g=>{ if (dislikedG[g]!=null){ const p = dislikedG[g]*0.2; genre_penalties.push({genre:g, penalty:p}); total += p; }});
  total = Math.min(0.8, total);
  return { total_penalty: total, artist_penalties, genre_penalties };
}

function adaptWeights(componentScores){
  const weights = { ...BASE_WEIGHTS };
  for (const k in weights){
    const { overall:score, confidence } = componentScores[k];
    // Always scale by confidence so weak signals never dominate
    weights[k] *= (isFinite(confidence) ? Math.max(0, Math.min(1, confidence)) : 0);
    // If the component score is effectively zero, further downweight it aggressively
    if (score <= 0.05) weights[k] *= 0.2;
    // If after scaling we fall below minimum strength, drop the component
    if (weights[k] < THRESHOLDS.min_strength){ weights[k] = 0; continue; }
    // Anti-bubble for mid-band strong/confident signals
    if (score >= 0.4 && score <= 0.7 && confidence > 0.8) weights[k] *= 1.2; // anti bubble
  }
  const sum = Object.values(weights).reduce((a,b)=>a+b,0);
  if (sum>0) for (const k in weights) weights[k] /= sum;
  return weights;
}

function assessNiche(userTasteProfile, event, componentScores){
  // Using discovery potential sub-components
  const disc = componentScores.discovery_potential;
  const is_niche = (disc.nicheFactor || 0) >= 0.5;
  return { is_niche, nicheFactor: disc.nicheFactor, reasons: is_niche? ['rare / niche genres detected'] : [] };
}

function applyNicheBoost(score, niche, explorer){
  if (!niche.is_niche) return score;
  const baseBoost = 0.10 + Math.min(0.20, Math.max(0, (niche.nicheFactor-0.5)*0.4));
  const explorerBonus = explorer>0.6 ? 0.05 : 0;
  const total = Math.min(0.25, baseBoost + explorerBonus);
  return Math.min(0.95, score * (1 + total));
}

export function scoreEvent(userTasteProfile, event){
  const music = computeMusicSimilarity(userTasteProfile, event);
  const manual = computeManualAdjustments(userTasteProfile, event);
  const interaction = computeInteractionSimilarity(userTasteProfile, event);
  const practical = computePracticalConstraints(userTasteProfile, event);
  const discovery = computeDiscoveryPotential(userTasteProfile, event);
  const components = {
    music_similarity: music,
    manual_adjustments: manual,
    interaction_similarity: interaction,
    practical_constraints: practical,
    discovery_potential: discovery
  };
  const exclusion = hardExclusion(userTasteProfile, event);
  const penalties = softPenalties(userTasteProfile, event);
  const adaptiveWeights = adaptWeights(components);

  if (exclusion.should_exclude){
    return { base_score:0, final_score:0, components, adaptiveWeights, exclusion, penaltiesApplied: penalties, niche: { is_niche:false }, explanation:'Excluded by hard rule' };
  }

  // Apply soft penalties to affected components (music + manual)
  const penaltyFactor = 1 - penalties.total_penalty;
  components.music_similarity.overall *= penaltyFactor;
  components.manual_adjustments.overall *= penaltyFactor;

  let weighted=0; let used=0;
  for (const k in adaptiveWeights){
    const w = adaptiveWeights[k];
    if (w < THRESHOLDS.min_strength) continue;
    weighted += components[k].overall * w; used += w;
  }
  let baseScore = used? weighted/used : 0;
  // If only practical constraints meaningfully contribute, attenuate to avoid uniform high scores
  const nonPracticalKeys = ['music_similarity','manual_adjustments','interaction_similarity','discovery_potential'];
  const activeNonPractical = nonPracticalKeys.filter(k => (adaptiveWeights[k] || 0) >= THRESHOLDS.min_strength);
  let attenuationNote = '';
  if (activeNonPractical.length === 0 && (adaptiveWeights.practical_constraints || 0) >= THRESHOLDS.min_strength){
    baseScore = baseScore * 0.75; // dampen when taste signals absent
    attenuationNote = ' attenuated:low_taste_signal';
  }
  const niche = assessNiche(userTasteProfile, event, components);
  const boosted = applyNicheBoost(baseScore, niche, userTasteProfile?.discovery_profile?.explorer_score ?? 0.3);
  const explanation = `Base:${baseScore.toFixed(2)}${niche.is_niche? ' nicheBoost→'+boosted.toFixed(2):''}${attenuationNote}`;
  return { base_score: baseScore, final_score: boosted, components, adaptiveWeights, exclusion, penaltiesApplied: penalties, niche, explanation, version: SCORING_VERSION };
}
