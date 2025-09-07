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
    });
  });
  // Remove empties
  out.delete('');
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

  // Genres
  const eventGenres = expandGenres(asArray(event?.normalizedGenres));
  const preferred = expandGenres(asArray(userProfile?.preferredGenres));
  const topGenreLabels = expandGenres(asArray((userProfile?.topGenres || []).map(g => g?.label)));
  const userGenres = preferred.length ? preferred : topGenreLabels;
  const genreSim = userGenres.length && eventGenres.length ? jaccard(eventGenres, userGenres) : 0;
  const genreScore = Math.round(genreSim * 30); // up to 30 pts
  breakdown.push(["taste-genres", genreScore]);

  // Sound similarity
  const evSound = event?.soundProfile || {};
  const userSound = userProfile?.audioFeatures || userProfile?.audioProfile || {};
  const dist = soundDistance(evSound, userSound);
  const soundScore = Math.round((1 - dist) * 50); // up to 50 pts
  breakdown.push(["taste-sound", soundScore]);

  // EDM alignment bonus
  const edmBonus = isEDM ? 8 : 0; // small nudge if clearly EDM
  if (edmBonus) breakdown.push(["edm-bonus", edmBonus]);

  // Combine
  let preCap = genreScore + soundScore + edmBonus; // 0..88 (typical)

  // Caps consistent with existing logic
  const hardCap = isEDM ? 96 : 55;
  // If not EDM, apply soft penalty to avoid pushing above cap
  if (!isEDM) breakdown.push(["cap-non-edm", hardCap]);

  const score = Math.min(hardCap, preCap);
  return { score, breakdown, hardCap };
}

module.exports = { computeTasteScore };
