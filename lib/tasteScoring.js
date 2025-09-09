// Simple taste-first scoring based on genre overlap and sound profile similarity
// Inputs:
// - event: { normalizedGenres?: string[], soundProfile?: { energy, danceability, valence, tempo }, classification?: { isEDM?: boolean }, date?: string|Date, artists?: string[] }
// - userProfile: { preferredGenres?: string[], topGenres?: Array<{label:string,pct:number}>, audioFeatures?: { energy, danceability, valence, tempo } }
// Output:
// - { score, breakdown: Array<[string, number]>, hardCap }

function asArray(x) {
  if (!x) return [];
  if (Array.isArray(x)) return x;
  return [x];
}

function normalizeGenre(s) {
  return (s || '').toString().trim().toLowerCase();
}

function expandGenres(arr) {
  const out = new Set();
  (arr || []).forEach(g => {
    const base = normalizeGenre(g);
    if (!base) return;
    out.add(base);
    // Split on common composite delimiters, but avoid breaking tokens like r&b
    const splits = new Set([base]);
    if (base.includes('/')) base.split('/').forEach(p => splits.add(p.trim()));
    if (base.includes(' & ')) base.split(' & ').forEach(p => splits.add(p.trim()));
    if (base.includes(' and ')) base.split(' and ').forEach(p => splits.add(p.trim()));
    if (base.includes(',')) base.split(',').forEach(p => splits.add(p.trim()));

    // Add lightweight synonyms/aliases
    const addSyn = (a, b) => { if (splits.has(a)) out.add(b); };
    splits.forEach(tok => {
      const t = tok.toLowerCase();
      if (!t) return;
      out.add(t);
      // EDM family
      if (t === 'edm') { out.add('electronic'); out.add('dance'); }
      if (t === 'dnb' || t === 'd&b') { out.add('drum and bass'); out.add('drum & bass'); }
      if (t === 'dance/electronic') { out.add('dance'); out.add('electronic'); }
      if (t === 'hip hop' || t === 'hip-hop') { out.add('hip-hop'); out.add('hip hop'); }
  // Additional electronic subgenre normalization
  if (t.endsWith('step')) { out.add('dubstep'); out.add('bass'); }
  if (t.includes('witchstep')) { out.add('dubstep'); out.add('bass'); }
  if (t.includes('lo fi') || t.includes('lo-fi')) { out.add('lofi'); }
  if (t === 'tech' || t === 'tech house') { out.add('house'); }
  if (t.includes('progressive')) { out.add('progressive'); }
    });
  });
  // Remove empties
  out.delete('');
  // Noise & alias cleanup pass
  try {
    // If composite dance/electronic present plus components, drop composite to avoid union inflation
    if (out.has('dance/electronic') && out.has('dance') && out.has('electronic')) out.delete('dance/electronic');
    // Canonicalize witchstep -> dubstep (avoid acting as separate token)
    if (out.has('witchstep')) {
      out.delete('witchstep');
      out.add('dubstep');
      out.add('bass');
    }
    // Canonicalize electronic pop -> electropop
    if (out.has('electronic pop')) {
      out.delete('electronic pop');
      out.add('electropop');
    }
    // Remove ultra-generic tokens that add noise when stronger EDM genres present
    const genericNoise = ['alternative'];
    if ([...out].some(t => ['house','techno','trance','dubstep','drum and bass','drum & bass','dnb','bass'].includes(t))) {
      genericNoise.forEach(n => out.delete(n));
    }
  } catch {}
  return Array.from(out);
}

function jaccard(a, b) {
  const A = new Set(a);
  const B = new Set(b);
  if (A.size === 0 && B.size === 0) return 0;
  let inter = 0;
  for (const v of A) if (B.has(v)) inter++;
  const union = A.size + B.size - inter;
  return union > 0 ? inter / union : 0;
}

function soundDistance(ev, user) {
  // Use energy, danceability, valence, tempo (tempo normalized)
  const e = ev || {};
  const u = user || {};
  const vecE = [
    clamp01(e.energy),
    clamp01(e.danceability),
    clamp01(e.valence),
  ];
  const vecU = [
    clamp01(u.energy),
    clamp01(u.danceability),
    clamp01(u.valence),
  ];
  // Tempo: treat 128 as center; compute relative diff; normalize by 60 BPM span
  const tempoE = typeof e.tempo === 'number' ? e.tempo : 128;
  const tempoU = typeof u.tempo === 'number' ? u.tempo : 128;
  const tempoDiff = Math.abs(tempoE - tempoU) / 60; // ~1.0 at 60 BPM gap
  const tempoComponent = Math.min(1, tempoDiff);

  const coreDist = euclid(vecE, vecU) / Math.sqrt(vecE.length); // normalize 0..1
  // Combine core (energy/danceability/valence) and tempo component
  return clamp01(0.75 * coreDist + 0.25 * tempoComponent);
}

function euclid(a, b) {
  let s = 0;
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const da = (a[i] ?? 0) - (b[i] ?? 0);
    s += da * da;
  }
  return Math.sqrt(s);
}

function clamp01(x) {
  return Math.max(0, Math.min(1, Number.isFinite(x) ? x : 0));
}

function computeTasteScore(event, userProfile) {
  const breakdown = [];
  const isEDM = !!event?.classification?.isEDM;
  const audioSeeded = !!(userProfile && (userProfile._seededAudioFeatures || userProfile.audioFeaturesSeeded));
  const integrityOk = !!userProfile?._genreIntegrityOk; // injected by enhanced API
  const integrityReasons = Array.isArray(userProfile?._integrityReasons) ? userProfile._integrityReasons : [];

  // --- USER PREF NORMALIZATION ---
  // Allow topGenres to backfill preferredGenres if absent
  let preferredGenres = asArray(userProfile?.preferredGenres);
  if ((!preferredGenres || preferredGenres.length === 0) && Array.isArray(userProfile?.topGenres)) {
    preferredGenres = userProfile.topGenres.map(g => g && g.label).filter(Boolean);
  }
  // Normalize audio feature container
  const userSoundContainer = userProfile?.audioFeatures || userProfile?.audioProfile || {};

  // Genres
  let eventGenres = expandGenres(asArray(event?.normalizedGenres));
  let preferred = expandGenres(preferredGenres);
  const topGenreLabels = expandGenres(asArray((userProfile?.topGenres || []).map(g => g?.label)));
  let userGenres = preferred.length ? preferred : topGenreLabels;
  const genericTokens = new Set(['dance','electronic','dance/electronic']);
  const specificTokens = ['house','techno','trance','dubstep','drum and bass','drum & bass','dnb','bass','hardstyle','psytrance','progressive','deep house','tech house'];
  function stripGenerics(arr) {
    const hasSpecific = arr.some(g => specificTokens.some(s => g.includes(s)));
    if (!hasSpecific) return arr;
    return arr.filter(g => !genericTokens.has(g));
  }
  // Remove generic umbrellas when we already have specific matches
  const originalEventGenres = eventGenres.slice();
  const originalUserGenres = userGenres.slice();
  // Track original generic EDM overlap (dance/electronic family) so we can award minimal credit if stripping removes it
  let hadGenericEdmOverlap = false;
  try {
    const genericSet = new Set(['dance','electronic','dance/electronic','edm']);
    const origEvSet = new Set(originalEventGenres);
    const origUserSet = new Set(originalUserGenres);
    for (const g of genericSet) {
      if (origEvSet.has(g) && origUserSet.has(g)) { hadGenericEdmOverlap = true; break; }
    }
  } catch {}

  eventGenres = stripGenerics(eventGenres);
  userGenres = stripGenerics(userGenres);
  // If stripping removed everything, fall back to originals
  if (eventGenres.length === 0) eventGenres = originalEventGenres;
  if (userGenres.length === 0) userGenres = originalUserGenres;
  // NEW: If stripping generics eliminated all overlap but originals had overlap (via generic tokens like electronic/dance), revert to originals
  try {
    const overlapAfter = eventGenres.filter(g => userGenres.includes(g));
    if (overlapAfter.length === 0) {
      const originalOverlap = originalEventGenres.filter(g => originalUserGenres.includes(g));
      if (originalOverlap.length > 0) {
        eventGenres = originalEventGenres; // restore generics so user prefs can register
        userGenres = originalUserGenres;
      }
    }
  } catch {}
  let genreSim = userGenres.length && eventGenres.length ? jaccard(eventGenres, userGenres) : 0;
  // If we still have zero similarity but we know there was a generic EDM overlap originally, grant a tiny similarity so EDM events aren't treated as total mismatch
  if (genreSim === 0 && hadGenericEdmOverlap) {
    genreSim = 0.12; // small but non-zero -> ~4 points after scaling
  }
  // Penalize generic-only EDM classification (no specific tokens) so it can't reach max
  const isGenericOnly = !!event?.classification?.genericEdmOnly && !event?.classification?.edmSpecificSubgenre;
  if (isGenericOnly && genreSim > 0.6) genreSim = 0.6 + (genreSim - 0.6) * 0.4; // compress upper range
  const genreScore = Math.round(genreSim * 30); // up to 30 pts
  breakdown.push(["taste-genres", genreScore]);
  breakdown.push(["genre-sim-raw", Math.round(genreSim * 100)]); // debug: percentage basis
  if (isGenericOnly) breakdown.push(["generic-edm-genre-penalty", -(Math.round((Math.max(0, (originalEventGenres.length - eventGenres.length))*2))) ]);

  // Sound similarity (if either side missing features, result trends to baseline 0.5 similarity)
  const evSound = event?.soundProfile || {};
  const userSound = userSoundContainer;
  const dist = soundDistance(evSound, userSound);
  const rawSound = (1 - dist); // 0..1
  // Tie sound reward to genre similarity so zero-genre-overlap events can't max out on sound
  // Dynamic coupling floor lowered if genre integrity incomplete to reduce overweighting of sound vectors
  const baseFloor = integrityOk ? 0.35 : 0.2; // integrity failure => allow lower floor so low-overlap events don't inflate
  const couplingFactor = baseFloor + (1 - baseFloor) * genreSim;
  let soundScore = Math.round(rawSound * 50 * couplingFactor);
  // If user audio features are only a seeded fallback, reduce max influence so genre evidence must still drive ranking
  if (audioSeeded) {
    const scaled = Math.round(soundScore * 0.55); // retain just over half influence
    if (scaled < soundScore) {
      breakdown.push(["seeded-audio-sound-scaling", scaled - soundScore]);
      soundScore = scaled;
    }
  }
  // Additional guard: if user is EDM-only (no explicit non-EDM prefs) and event is non-EDM/mixed with near-zero genre overlap, cap harshly
  const nonEdmTokens = ['hip hop','hip-hop','rap','rock','indie','pop','r&b','country','latin','jazz','classical','folk','metal'];
  const preferredRaw = asArray(userProfile?.preferredGenres).map(g => (g||'').toLowerCase());
  const userAllowsNonEdmEarly = preferredRaw.some(g => nonEdmTokens.some(t => g.includes(t)));
  const isMixed = !!event?.classification?.isMixed;
  const isNonEDM = !!event?.classification?.isNonEDM;
  if (!userAllowsNonEdmEarly && (isMixed || isNonEDM) && genreSim < 0.05) {
    if (soundScore > 15) {
      breakdown.push(["sound-cap-non-edm", 15]);
    }
    soundScore = Math.min(soundScore, 15);
  }
  breakdown.push(["taste-sound", soundScore]);
  if (!integrityOk) breakdown.push(["integrity-coupling-floor", Math.round(baseFloor * 100)]);

  // EDM alignment bonus (keep light so taste dominates)
  // Mixed events with weak genreSim should not get full EDM bonus
  let edmBonus = 0;
  if (isEDM) {
  const cls = event?.classification || {};
  const purityFactor = cls.isPureEDM ? 1 : (cls.isMixed ? 0.5 : 1);
  const overlapFactor = genreSim < 0.15 ? 0.3 : 1;
  // Weaken generic umbrella only events (no specific subgenre tokens) especially when low relevance
  const genericPenalty = cls.genericEdmOnly ? 0.6 : 1; // base reduction
  const signalStrength = Number.isFinite(cls.edmSignalStrength) ? cls.edmSignalStrength : (cls.genericEdmOnly ? 1 : 2);
  const strengthBoost = signalStrength >= 3 ? 1.1 : (signalStrength === 2 ? 1 : 0.85); // multi-specific slight boost, single specific neutral, generic slight cut
  edmBonus = Math.round(6 * purityFactor * overlapFactor * genericPenalty * strengthBoost);
  // If audio features are seeded and event is generic-only, soften EDM bonus further
  if (audioSeeded && cls.genericEdmOnly) {
    const reduced = Math.round(edmBonus * 0.7);
    if (reduced < edmBonus) {
      breakdown.push(["seeded-audio-edm-bonus-scale", reduced - edmBonus]);
      edmBonus = reduced;
    }
  }
  }
  if (edmBonus) breakdown.push(["edm-bonus", edmBonus]);

  // Combine pre-cap raw taste
  let preCap = genreScore + soundScore + edmBonus; // typical 0..86

  // Dynamic hard cap logic:
  // - Pure EDM events: high ceiling (96)
  // - Non-EDM events when user shows explicit non-EDM interest: moderate ceiling (75)
  // - Otherwise: conservative (55)
  // userAllowsNonEdm already computed above (may differ if preferred fallback used); recompute with final preferred list for clarity
  const preferredFinal = preferred;
  const userAllowsNonEdm = preferredFinal.some(g => nonEdmTokens.some(t => g.includes(t)));
  let hardCap = 55;
  if (isEDM) {
    // Mixed events with very low overlap get a reduced hard cap so they can't dominate
    if (event?.classification?.isMixed && genreSim < 0.2) hardCap = 70; else hardCap = 96;
  } else if (userAllowsNonEdm) hardCap = 75;
  if (!isEDM) breakdown.push(["cap-non-edm", hardCap]);

  // Additional generic-EDM tightening: if event only has generic umbrella evidence AND weak overlap, lower ceiling
  if (isEDM && isGenericOnly) {
    if (genreSim < 0.18) {
      const prev = hardCap;
      hardCap = Math.min(hardCap, 82);
      if (hardCap < prev) breakdown.push(["generic-edm-cap", hardCap]);
    } else if (genreSim < 0.30) {
      const prev = hardCap;
      hardCap = Math.min(hardCap, 88);
      if (hardCap < prev) breakdown.push(["generic-edm-cap-mid", hardCap]);
    }
  }

  // Integrity-based tightening: if profile integrity not OK, restrict extreme scores coming mostly from sound
  if (!integrityOk) {
    const prev = hardCap;
    hardCap = Math.min(hardCap, 90); // soft cap when integrity incomplete
    if (hardCap < prev) breakdown.push(["integrity-cap", hardCap]);
  }

  const score = Math.min(hardCap, preCap);
  // Derived edmRelevance metric for downstream ranking / filtering
  // Use weighted combo of genre similarity & sound match, scaled by classification purity
  const soundMatch = rawSound; // 0..1
  let edmRelevance = 0;
  if (isEDM) {
    const purityFactor = event?.classification?.isPureEDM ? 1 : (event?.classification?.isMixed ? 0.6 : 0.4);
    edmRelevance = purityFactor * (0.6 * genreSim + 0.4 * soundMatch);
  }
  breakdown.push(["edm-relevance", Math.round(edmRelevance * 20) ]); // informational (0..20 scaling)
  // Debug instrumentation to verify coupling active (value roughly percentage * 100)
  breakdown.push(["sound-coupling", Math.round(couplingFactor * 100)]);

  if (integrityReasons.length && !integrityOk) {
    breakdown.push(["integrity-reasons", integrityReasons.length]);
  }
  return { score, breakdown, hardCap, preCap, userGenresUsed: userGenres, eventGenresUsed: eventGenres, edmRelevance };
}

module.exports = { computeTasteScore };
