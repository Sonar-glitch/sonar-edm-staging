// Enhanced Events API with Spotify/Apple Music Integration
// GET /api/events/enhanced - Returns events with rich music API data

import { connectToDatabase } from '../../../lib/mongodb';
import { resolveEdmtrainLink } from '../../../lib/edmtrainResolver';

// Enhanced Events API that integrates all improvements:
// 1. Fixed frontend fallback
// 2. Spotify/Apple Music APIs  
// 3. Existing Essentia worker integration

const musicApiService = require('../../../lib/musicApiService');
const essentiaIntegration = require('../../../lib/essentiaIntegration');

// Utility: parse loose boolean query values ("true", "1", "yes", etc.)
function parseBool(v, def = false) {
  if (typeof v === 'boolean') return v;
  if (v == null) return def;
  const s = String(v).trim().toLowerCase();
  return ['true', '1', 'yes', 'y', 'on'].includes(s);
}

// Heuristic fallback scoring to ensure dynamic scores even with sparse data
export function computeFallbackScore(event, userPrefs = {}) {
  // Keep public API returning a number, but enforce caps at the very end
  try {
    const detailed = computeFallbackScoreDetailed(event, userPrefs);
    return detailed.score;
  } catch {
    return 50;
  }
}

// --- Derived taste field helpers (per-event) ---
function deriveNormalizedGenres(ev) {
  try {
    const fromApi = ev?.musicApiData?.dominantGenres;
    const list = Array.isArray(fromApi) && fromApi.length > 0
      ? fromApi
      : (Array.isArray(ev?.normalizedGenres) && ev.normalizedGenres.length > 0
        ? ev.normalizedGenres
        : (Array.isArray(ev?.genres) ? ev.genres : []));
    const seen = new Set();
    const out = [];
    list.forEach(g => {
      const s = String(g || '').trim().toLowerCase();
      if (s && !seen.has(s)) { seen.add(s); out.push(s); }
    });
    const isGeneric = (g) => ['edm','electronic dance','dance/electronic','electronic'].includes(String(g||'').toLowerCase());
    const specifics = out.filter(g => !isGeneric(g));
    return specifics.length > 0 ? specifics : out.filter(g => g !== 'edm');
  } catch { return []; }
}

function deriveSeasonalVibes(ev) {
  try {
    const dt = ev?.date ? new Date(ev.date) : new Date();
    if (isNaN(dt)) return { spring: 25, summer: 25, autumn: 25, winter: 25 };
    const m = dt.getUTCMonth() + 1; // 1..12
    const base = { spring: 0, summer: 0, autumn: 0, winter: 0 };
    if (m >= 3 && m <= 5) base.spring = 100;
    else if (m >= 6 && m <= 8) base.summer = 100;
    else if (m >= 9 && m <= 11) base.autumn = 100;
    else base.winter = 100;
    return base;
  } catch { return { spring: 25, summer: 25, autumn: 25, winter: 25 }; }
}

function clamp01(v) { return Math.max(0, Math.min(1, v)); }

function deriveSoundProfile(ev) {
  try {
    // Prefer audio profile from enrichment
    const ap = ev?.musicApiData?.audioProfile;
    if (ap && (ap.energy != null || ap.danceability != null || ap.valence != null || ap.acousticness != null)) {
      return {
        energy: clamp01(Number(ap.energy ?? 0.6)),
        danceability: clamp01(Number(ap.danceability ?? 0.6)),
        valence: clamp01(Number(ap.valence ?? 0.5)),
        acousticness: clamp01(Number(ap.acousticness ?? 0.3))
      };
    }

    const name = (ev?.name || '').toLowerCase();
    const desc = (ev?.description || '').toLowerCase();
    const full = `${name} ${desc}`;
    const genres = deriveNormalizedGenres(ev);
    const has = (k) => full.includes(k) || genres.some(g => g.includes(k));

    let energy = 0.55;
    let danceability = 0.55;
    let valence = 0.5;
    let acousticness = 0.35;

    if (has('techno') || has('drum') || has('dnb') || has('bass') || has('dubstep')) energy = 0.8;
    else if (has('house') || has('edm') || has('electro') || has('club') || has('dance')) energy = 0.7;

    if (has('house') || has('edm') || has('dance') || has('disco') || has('club')) danceability = 0.8;
    else if (has('techno')) danceability = 0.7;

    if (has('melodic') || has('summer') || has('tropical') || has('pop')) valence = 0.65;
    if (has('dark') || has('industrial') || has('metal')) valence = 0.35;

    if (has('acoustic') || has('unplugged') || has('orchestra') || has('classical')) acousticness = 0.7;
    if (has('techno') || has('edm') || has('electronic') || has('dubstep')) acousticness = 0.2;

    return {
      energy: clamp01(energy),
      danceability: clamp01(danceability),
      valence: clamp01(valence),
      acousticness: clamp01(acousticness)
    };
  } catch {
    return { energy: 0.55, danceability: 0.55, valence: 0.5, acousticness: 0.35 };
  }
}

// Classify venue type using name keywords and simple heuristics
function classifyVenueType(ev) {
  try {
    const venueNameRaw = resolveVenueName(ev) || '';
    const v = venueNameRaw.toLowerCase();
    const reasons = [];
    let type = 'unknown';
    let confidence = 0.4;

    // Curated/seeded examples
    if (/\bcoda\b/.test(v)) { type = 'edm_club'; confidence = 0.95; reasons.push('curated:coda'); }

    // Keyword heuristics
    const tests = [
      { re: /(night)?club|discotheque|afterhours|warehouse rave|underground/, type: 'edm_club', conf: 0.8 },
      { re: /warehouse/, type: 'warehouse', conf: 0.7 },
      { re: /festival|open\s*air|rave|park|beach|outdoor/, type: 'festival', conf: 0.7 },
      { re: /theatre|theater|opera|auditorium|performing arts/, type: 'theatre', conf: 0.75 },
      { re: /arena|stadium|coliseum|centre|center/, type: 'arena', conf: 0.7 },
      { re: /lounge|bar/, type: 'lounge', conf: 0.6 },
      { re: /warehouse|loft/, type: 'warehouse', conf: 0.65 },
    ];
    for (const t of tests) {
      if (t.re.test(v)) { type = t.type; confidence = Math.max(confidence, t.conf); reasons.push(`kw:${t.re}`); }
    }
    // Mixed club if club with theatre/arena cues
    if (type === 'edm_club' && /(theatre|theater|arena|stadium)/.test(v)) {
      type = 'mixed_club'; confidence = Math.min(confidence, 0.7); reasons.push('mixed-signal');
    }
    return { type, confidence, reasons, venueName: venueNameRaw };
  } catch {
    return { type: 'unknown', confidence: 0.3, reasons: [], venueName: resolveVenueName(ev) || '' };
  }
}

// More detailed scorer used internally to expose reasoning and proper hard caps
export function computeFallbackScoreDetailed(event, userPrefs = {}) {
  // Unified scoring switch (Option A): one combined match score used for display and gating
  const UNIFIED_SCORING = true;
  const name = ((event?.name || event?.title || '')).toLowerCase();
  const desc = (event?.description || '').toLowerCase();
  const full = `${name} ${desc}`;
  const venueName = (typeof event?.venue === 'object' ? (event.venue?.name || '') : (event?.venue || '')).toLowerCase();
  // Prefer enriched normalizedGenres (artist-based) over raw provider genres
  // and explicitly ignore umbrella 'edm' in scoring logic
  const genres = deriveNormalizedGenres(event).filter(g => g !== 'edm');
  const artists = Array.isArray(event?.artists) ? event.artists : [];
  const provider = (event?.source || event?.provider || '').toLowerCase();
  const eventIdStr = String(event?._id || '');

  // Early-return path: compute unified three-dimension score and return without adding
  // non-sound extras (timing/venue/price) into the score. They will remain as labels.
  if (UNIFIED_SCORING) {
    const toLower = (s) => String(s || '').toLowerCase();
    // 1) ARTIST dimension (0-100): recency-weighted listens via weightedArtists, with fuzzy match fallback
    let artistPct = 0;
    try {
      const weighted = Array.isArray(userPrefs?.weightedArtists) ? userPrefs.weightedArtists : [];
      const wMap = new Map();
      weighted.forEach(a => {
        const key = toLower(a?.name || a?.id || a);
        if (key) wMap.set(key, Math.max(0, Math.min(1, Number(a?.weight || 0))));
      });
      const names = Array.isArray(artists) ? artists.map(a => (typeof a === 'object' ? (a?.name || a?.id || a) : a)).map(toLower) : [];
      let sum = 0;
      for (const n of names) {
        if (wMap.has(n)) { sum += wMap.get(n); continue; }
        // loose contains match as fallback (partial names)
        for (const [k, w] of wMap.entries()) { if (n.includes(k) || k.includes(n)) { sum += w * 0.7; break; } }
      }
      // Light bonus for direct overlaps with topArtists when weights missing
      if (sum < 0.1 && Array.isArray(userPrefs?.topArtists) && names.length) {
        const tops = userPrefs.topArtists.map(a => toLower(typeof a === 'object' ? (a?.name || a?.id || a) : a));
        const hits = names.filter(n => tops.some(t => t === n || n.includes(t) || t.includes(n))).length;
        sum += Math.min(1, hits * 0.15);
      }
      // Similar-artist vector proximity (optional)
      if (Array.isArray(userPrefs?.similarArtistVector) && names.length) {
        const sMap = new Map();
        userPrefs.similarArtistVector.forEach(x => { const k = toLower(x?.name || x?.id || ''); if (k) sMap.set(k, Math.max(0, Math.min(1, Number(x?.weight || 0)))); });
        let simSum = 0;
        for (const n of names) {
          if (sMap.has(n)) simSum += sMap.get(n);
          else { for (const [k,w] of sMap.entries()) { if (n === k || n.includes(k) || k.includes(n)) { simSum += w * 0.6; break; } } }
        }
        sum += Math.min(0.6, simSum * 0.5); // cap contribution
      }
      artistPct = Math.max(0, Math.min(100, Math.round(sum * 100)));
    } catch { artistPct = 0; }

    // 2) GENRE dimension (0-100): overlap of event normalized genres with user's preferred/derived genres,
    // with recency boost for recentGenreUps
    let genrePct = 0;
    try {
      const preferred = Array.isArray(userPrefs?.preferredGenres) ? userPrefs.preferredGenres.map(toLower) : [];
      const derived = Array.isArray(userPrefs?.artistGenres) ? userPrefs.artistGenres.map(toLower) : [];
      const recentUps = Array.isArray(userPrefs?.recentGenreUps) ? userPrefs.recentGenreUps.map(toLower) : [];
      const uSet = new Set([...preferred, ...derived]);
      const gLower = genres.map(toLower);
      const matches = gLower.filter(g => uSet.has(g)).length;
      const base = gLower.length ? (matches / gLower.length) * 100 : 0;
      const recencyHits = gLower.filter(g => recentUps.includes(g)).length;
      const recencyBoost = recencyHits > 0 ? Math.min(20, 8 + (recencyHits - 1) * 4) : 0; // 8..20 depending on overlap
      genrePct = Math.max(0, Math.min(100, Math.round(base + recencyBoost)));
    } catch { genrePct = 0; }

    // 3) SOUND dimension (0-100): 3D audio vibe match (energy, danceability, valence)
    let soundPct = 50;
    try {
      const usp = userPrefs?.audioProfile;
      if (usp && (usp.energy!=null || usp.danceability!=null || usp.valence!=null)) {
        soundPct = computeVibeMatch({
          energy: clamp01(Number(usp.energy ?? 0.6)),
          danceability: clamp01(Number(usp.danceability ?? 0.6)),
          valence: clamp01(Number(usp.valence ?? 0.5))
        }, deriveSoundProfile(event));
      } else {
        soundPct = 50; // neutral when no profile
      }
      // Placeholder hook: if audio profile was updated very recently, lightly uplift
      // (recency applies to all 3 dimensions per product note). If a timestamp is provided, use it.
      const updatedAt = userPrefs?.audioProfile?.updatedAt || userPrefs?.audioProfileUpdatedAt;
      if (updatedAt) {
        const days = Math.max(0, (Date.now() - new Date(updatedAt).getTime()) / (1000*60*60*24));
        if (days <= 7) soundPct = Math.min(100, Math.round(soundPct * 1.06));
        else if (days <= 30) soundPct = Math.min(100, Math.round(soundPct * 1.03));
      }
    } catch { soundPct = 50; }

    // OR-priority + synergy combination
    const dims = [artistPct, genrePct, soundPct].sort((a,b)=>b-a);
    const top1 = dims[0] || 0;
    const top2 = dims[1] || 0;
    const top3 = dims[2] || 0;
    let synergy = 0;
    let mustWatch = false;
    if (top3 >= 80) { synergy += 10; mustWatch = true; }
    else if (top1 >= 90 && top2 >= 90) { synergy += 10; mustWatch = true; }
    else {
      // Smooth synergy from top-2 being strong
      const s1 = Math.max(0, top1 - 70) * 0.3; // up to 9
      const s2 = Math.max(0, top2 - 70) * 0.2; // up to 6
      synergy += Math.round(s1 + s2);
    }
    let combined = Math.round(top1 + synergy);
    // Saved/interested events get a real boost
    let savedBoost = 0;
    try {
      const savedIds = Array.isArray(userPrefs?.savedEventIds) ? userPrefs.savedEventIds.map(String) : [];
      if (eventIdStr && savedIds.includes(eventIdStr)) { savedBoost = 15; }
    } catch {}
    // User-submitted events (provider/source: 'user') get a small boost as well
    let userSubmissionBoost = 0;
    try {
      const providerLower = toLower(event?.source || event?.provider || '');
      if (providerLower === 'user') userSubmissionBoost = 8;
    } catch {}
    combined = Math.max(0, Math.min(100, combined + savedBoost + userSubmissionBoost));

    const vType = classifyVenueType(event);
    const classificationReasons = [];
    if (Array.isArray(genres) && genres.length) classificationReasons.push('has-genres');
    if (Array.isArray(artists) && artists.length) classificationReasons.push('has-artists');
    if (vType?.type) classificationReasons.push(`venue:${vType.type}`);

    const breakdown = [
      ['max-dimension', top1],
      ['synergy', synergy],
      ...(savedBoost ? [['saved-event', savedBoost]] : []),
      ...(userSubmissionBoost ? [['user-submission', userSubmissionBoost]] : [])
    ];
    const breakdownSum = breakdown.reduce((s,[,v])=>s+v,0);

    return {
      score: combined,
      rawScore: combined,
      breakdown,
      breakdownSum,
      hardCap: 100,
      classification: {
        provider: (event?.source || event?.provider || null),
        genres: Array.isArray(event?.genres) ? event.genres : [],
        normalizedGenres: Array.isArray(genres) ? genres : [],
        displayGenres: (Array.isArray(genres) && genres.length)
          ? genres
          : (Array.isArray(event?.genres) ? event.genres : []),
        reasons: classificationReasons,
        venueType: vType?.type || 'unknown',
        venueTypeConfidence: vType?.confidence || 0.0,
        dimensions: { artist: artistPct, genre: genrePct, sound: soundPct, mustWatch }
      }
    };
  }

  const breakdown = [];
  // Restore baseline to 35 to avoid global score deflation that made matches look too low
  let score = 35; breakdown.push(['base', 35]);

  // Music heuristics
  const musicHints = ['dj','music','concert','festival','electronic','house','techno','edm','dance','club','live','artist'];
  const nonMusicHints = ['museum','exhibition','tour','historic','theatre tour','castle'];
  const hasMusicHint = musicHints.some(k => full.includes(k) || venueName.includes(k));
  const hasNonMusic = nonMusicHints.some(k => full.includes(k));
  const knownMusicProvider = ['edmtrain','songkick','bandsintown','ticketmaster','ticketweb','residentadvisor','ra.co'].some(p => provider.includes(p));

  // EDM vs non-EDM classification using genres and common labels
  // Use specific EDM subgenres; avoid generic 'electronic'/'dance' which cause false positives when co-tagged
  const edmKeywords = ['house','techno','trance','dubstep','drum & bass','dnb','bass','rave','electro','progressive','progressive house','hardstyle','psytrance','tech house','deep house'];
  const edmGeneric = ['edm','electronic','dance','dance/electronic','dance electronic'];
  const nonEdmKeywords = ['rock','indie','pop','r&b','hip hop','hip-hop','country','jazz','classical','folk','blues','metal','reggae','world','bollywood','indian','pakistani','desi','sufi','qawwali','bhangra','punjabi','hindi','urdu','latin','alternative','singer-songwriter','punk','emo','grunge','soul','funk','gospel'];
  const genresLower = genres.map(g => String(g).toLowerCase());
  const hasEDMGenreSpecific = genresLower.some(g => edmKeywords.some(k => g.includes(k)));
  // Treat Ticketmaster's generic Dance/Electronic as fallback only when no artists inferred
  const isTMDanceElectronic = provider.includes('ticketmaster') && genresLower.some(g => /dance\s*\/?\s*electronic/.test(g) || g === 'dance' || g === 'electronic');
  const hasEDMGenreGenericRaw = genresLower.some(g => edmGeneric.some(k => g.includes(k)));
  const allowGenericEDM = !(isTMDanceElectronic && Array.isArray(artists) && artists.length > 0);
  const hasEDMGenreGeneric = allowGenericEDM && hasEDMGenreGenericRaw;
  // If generic EDM terms appear with explicit non-EDM genres, don't count as EDM
  const hasEDMGenre = hasEDMGenreSpecific || (hasEDMGenreGeneric && !genresLower.some(g => nonEdmKeywords.some(k => g.includes(k))));
  const hasNonEDMGenre = genresLower.some(g => nonEdmKeywords.some(k => g.includes(k)));
  let textEDMMatch = edmKeywords.some(k => full.includes(k))
    || ['edmtrain','residentadvisor','ra.co'].some(p => provider.includes(p));

  // NEW: treat known EDM / progressive house artist aliases as EDM signal (captures Marsh case)
  try {
    const artistNamesLower = artists.map(a => (typeof a === 'object' ? (a?.name || '') : String(a)).toLowerCase());
    const edmArtistAliases = [
        'marsh','lane 8','spencer brown','grum','above & beyond','ilan bluestone','jody wisternoff','yotto','ben böhmer','ben bohmer','deadmau5','eric prydz','armin van buuren','tiesto','martin garrix','hardwell','nina kraviz','charlotte de witte','amelie lens','adam beyer','enrico sangiuliano','uz','seven lions','kaskade','swedish house mafia','zeds dead','excision','illeniun','illenium','gareth emery','cosmic gate','boris brejcha','claptone','markus schulz','paul kalkbrenner','john digweed','sasha','gorgon city','fisher','chris lake','mathame','popof'
      ];
    if (!textEDMMatch && artistNamesLower.some(n => edmArtistAliases.some(a => n === a || n.includes(a)))) {
      textEDMMatch = true;
      score += 5; breakdown.push(['edm-artist-alias', 5]);
    }
  } catch {}

  // Limit music-signal to 4 to reduce over-weighting
  if (hasMusicHint || knownMusicProvider) { score += 4; breakdown.push(['music-signal', 4]); }
  if (genres.length > 0) { const v = Math.min(15, genres.length * 3); score += v; breakdown.push(['genres', v]); }
  if (artists.length > 0) {
    // Headliner-weighted lineup score
    const headlinerWeighted = artists.reduce((s,a)=> s + (a && typeof a==='object' && a.headliner ? 4 : 3), 0);
    const v = Math.min(15, headlinerWeighted);
    score += v; breakdown.push(['lineup', v]);
  }
  // Bonus: overlap with user's top artists (from cached profile, if provided via userPrefs.topArtists)
  try {
    const userTopArtists = Array.isArray(userPrefs?.topArtists)
      ? userPrefs.topArtists.map(a => String(typeof a === 'object' ? (a.id || a.name) : a).toLowerCase())
      : [];
    if (userTopArtists.length && artists.length) {
      const names = artists.map(a => (typeof a === 'object' ? (a.name || a) : a)).map(String).map(s => s.toLowerCase());
      const overlap = names.filter(n => userTopArtists.some(t => t === n || n.includes(t) || t.includes(n)));
      if (overlap.length) { const v = Math.min(25, overlap.length * 8); score += v; breakdown.push(['artist-overlap', v]); } // Increased from 18/6 to 25/8
    }
  } catch {}

  // NEW: Weighted artist overlap using recency-weighted liked artists
  try {
    const weighted = Array.isArray(userPrefs?.weightedArtists) ? userPrefs.weightedArtists : [];
    if (weighted.length && artists.length) {
      const map = new Map();
      weighted.forEach(a => { const key = String(a?.name || a?.id || '').toLowerCase(); if (key) map.set(key, Number(a?.weight || 0)); });
      let sum = 0;
      const names = artists.map(a => (typeof a === 'object' ? (a.name || a.id || a) : a)).map(String).map(s => s.toLowerCase());
      names.forEach(n => {
        if (map.has(n)) sum += map.get(n);
        else {
          // loose contains match as fallback
          for (const [k,w] of map.entries()) { if (n.includes(k) || k.includes(n)) { sum += w * 0.7; break; } }
        }
      });
      if (sum > 0) {
        const v = Math.min(25, Math.round(sum * 20));
        if (v !== 0) { score += v; breakdown.push(['weighted-artist-overlap', v]); }
      }
    }
  } catch {}

  // Tiered similar-artist boosts (when available):
  // 1) Event artist vs user similar-artists (medium)
  // 2) User artist vs event similar-artists (light)
  try {
    const userSimilar = new Set();
    const userArtistNames = new Set();
    if (Array.isArray(userPrefs?.topArtists)) {
      userPrefs.topArtists.forEach(a => {
        const nm = String(typeof a === 'object' ? (a.name || a.id || '') : a).toLowerCase();
        if (nm) userArtistNames.add(nm);
        const sims = (a && typeof a === 'object' && Array.isArray(a.similarArtists)) ? a.similarArtists : [];
        sims.forEach(s => { const sn = String(typeof s === 'object' ? (s.name || s.id || s) : s).toLowerCase(); if (sn) userSimilar.add(sn); });
      });
    }
    const eventArtistNames = [];
    const eventSimilar = new Set();
    if (artists.length) {
      artists.forEach(a => {
        const nm = String(typeof a === 'object' ? (a.name || a.id || '') : a).toLowerCase();
        if (nm) eventArtistNames.push(nm);
        const sims = (a && typeof a === 'object' && Array.isArray(a.similarArtists)) ? a.similarArtists : [];
        sims.forEach(s => { const sn = String(typeof s === 'object' ? (s.name || s.id || s) : s).toLowerCase(); if (sn) eventSimilar.add(sn); });
      });
    }
    // Medium: event artist in user's similar set
    const mediumHits = eventArtistNames.filter(nm => userSimilar.has(nm)).length;
    if (mediumHits > 0) { const v = Math.min(8, mediumHits * 4); score += v; breakdown.push(['artist-overlap', v]); }
    // Light: user artist in event's similar set
    const lightHits = Array.from(userArtistNames).filter(nm => eventSimilar.has(nm)).length;
    if (lightHits > 0) { const v = Math.min(6, lightHits * 3); score += v; breakdown.push(['artist-overlap', v]); }
  } catch {}

  // NEW: Similar-artist proximity via precomputed user similarArtistVector
  try {
    const vec = Array.isArray(userPrefs?.similarArtistVector) ? userPrefs.similarArtistVector : [];
    if (vec.length && artists.length) {
      const map = new Map();
      vec.forEach(x => { const key = String(x?.name || x?.id || '').toLowerCase(); if (key) map.set(key, Number(x?.weight || 0)); });
      let simSum = 0;
      const names = artists.map(a => (typeof a === 'object' ? (a.name || a.id || a) : a)).map(String).map(s => s.toLowerCase());
      names.forEach(n => {
        if (map.has(n)) simSum += map.get(n);
        else {
          for (const [k,w] of map.entries()) { if (n === k || n.includes(k) || k.includes(n)) { simSum += w * 0.6; break; } }
        }
      });
      if (simSum > 0) {
        const v = Math.min(10, Math.round(simSum * 10));
        if (v !== 0) { score += v; breakdown.push(['similar-artist-proximity', v]); }
      }
    }
  } catch {}

  // Proxy similar-artist boost using (user artist genres ∩ event genres) and audio vibe
  try {
    const uArtistGenres = Array.isArray(userPrefs?.artistGenres) ? userPrefs.artistGenres.map(g => String(g).toLowerCase()) : [];
    if (uArtistGenres.length && genres.length) {
      const overlap = genres.map(g => String(g).toLowerCase()).filter(g => uArtistGenres.includes(g));
      if (overlap.length) {
        // scale by audio vibe if available
        let mult = 1.0;
        try {
          const usp = userPrefs?.audioProfile;
          if (usp) {
            const vm = computeVibeMatch({
              energy: clamp01(Number(usp.energy ?? 0.6)),
              danceability: clamp01(Number(usp.danceability ?? 0.6)),
              valence: clamp01(Number(usp.valence ?? 0.5))
            }, deriveSoundProfile(event));
            if (vm >= 70) mult = 1.3; else if (vm >= 60) mult = 1.15; else if (vm <= 40) mult = 0.8;
          }
        } catch {}
        const base = Math.min(10, overlap.length * 4);
        const v = Math.round(base * mult);
        if (v) { score += v; breakdown.push(['similar-proxy-genre+audio', v]); }
      }
    }
  } catch {}
  // Remove generic venue-type bump; only user-driven venue prefs apply
  if (hasNonMusic && !hasMusicHint && !knownMusicProvider && artists.length === 0 && genres.length === 0) { score -= 20; breakdown.push(['non-music-penalty', -20]); }

  // Strongly prefer EDM when user has no explicit non-EDM preferences
  const preferredGenres = Array.isArray(userPrefs?.preferredGenres)
    ? userPrefs.preferredGenres.map(g => String(g).toLowerCase()).filter(g => g !== 'edm')
    : [];
  const userAllowsNonEdm = (userPrefs && userPrefs.userAllowsNonEdm === true)
    || preferredGenres.some(g => nonEdmKeywords.some(k => g.includes(k)));
  let hardCap = 96; // default max
  const isMixedGenre = hasEDMGenre && hasNonEDMGenre;
  // Preference-aware and generic penalties (tighten high non-EDM scores)
  if (!userAllowsNonEdm) {
    if (hasNonEDMGenre && !hasEDMGenre) {
      score -= 30; breakdown.push(['non-edm-penalty', -30]);
      hardCap = Math.min(hardCap, 52); breakdown.push(['cap-non-edm', 52]);
    } else if (!hasEDMGenre && !textEDMMatch && !hasMusicHint && !knownMusicProvider) {
      // Unknown + no music signal => lower exploratory cap
      hardCap = Math.min(hardCap, 58); breakdown.push(['cap-unknown-genre', 58]);
      score -= 5; breakdown.push(['unknown-minor-penalty', -5]);
    }
    // Mixed-genre (EDM + non-EDM) penalty and softer boost
    if (isMixedGenre) {
      score -= 12; breakdown.push(['mixed-genre-penalty', -12]);
      hardCap = Math.min(hardCap, 85); breakdown.push(['cap-mixed-genre', 85]);
    }
    if (hasEDMGenre || textEDMMatch) {
      const boost = isMixedGenre ? 2 : 6;
      score += boost; breakdown.push(['edm-preference', boost]);
    }
  } else {
    // Even if user allows non-EDM, mildly curb pure non-EDM dominating results
    if (hasNonEDMGenre && !hasEDMGenre && score > 65) {
      hardCap = Math.min(hardCap, 70); breakdown.push(['soft-cap-non-edm', 70]);
    }
  }

  // Structural penalty: no genres & no artists & not EDM => likely generic listing
  if (!hasEDMGenre && !textEDMMatch && artists.length === 0 && genres.length === 0) {
    score -= 10; breakdown.push(['sparse-metadata-penalty', -10]);
  }

  // Post-rule guard: if still non-EDM and score remains high without strong music signals, enforce safety cap
  if (!hasEDMGenre && !textEDMMatch && !hasMusicHint && !knownMusicProvider && score > 60) {
    hardCap = Math.min(hardCap, 57); breakdown.push(['safety-cap-non-edm', 57]);
  }

  // Timing (no longer contributes to match score in unified mode) — retained below only when UNIFIED_SCORING is false

  // Preferences influence (lightweight)
  if (preferredGenres.length > 0 && genres.length > 0) {
    const overlap = genres.map(g => g.toLowerCase()).filter(g => preferredGenres.includes(g));
    if (overlap.length > 0) { const v = Math.min(15, overlap.length * 5); score += v; breakdown.push(['pref-genre-overlap', v]); } // Increased from 10/4 to 15/5
  }
  const preferredVenues = Array.isArray(userPrefs?.preferredVenues) ? userPrefs.preferredVenues.map(String) : [];
  if (preferredVenues.length > 0 && venueName) {
    if (preferredVenues.some(v => venueName.includes(v.toLowerCase()))) { score += 6; breakdown.push(['pref-venue', 6]); }
  }

  // 7-day recency boosts: genre ups from weekly deltas (strictly last 7 days liked tracks)
  try {
    const recentGenreUps = Array.isArray(userPrefs?.recentGenreUps)
      ? userPrefs.recentGenreUps.map(g => String(g).toLowerCase()).filter(g => g !== 'edm')
      : [];
    if (recentGenreUps.length && genres.length) {
      const matchCount = genres.map(g => String(g).toLowerCase()).filter(g => recentGenreUps.includes(g)).length;
      if (matchCount > 0) {
        const v = Math.min(8, matchCount * 4);
        score += v; breakdown.push(['recency-genre-boost', v]);
      }
    }
  } catch {}

  // NEW: Vibe match based on user audio profile vs event audio
  try {
    const usp = userPrefs?.audioProfile;
    if (usp && (usp.energy!=null || usp.danceability!=null || usp.valence!=null)) {
      const evSound = deriveSoundProfile(event);
      const vm = computeVibeMatch({
        energy: clamp01(Number(usp.energy ?? 0.6)),
        danceability: clamp01(Number(usp.danceability ?? 0.6)),
        valence: clamp01(Number(usp.valence ?? 0.5))
      }, evSound);
      // Center at 50: translate to -10..+10 influence
      const v = Math.max(-10, Math.min(10, Math.round((vm - 50) / 5)));
      if (v !== 0) { score += v; breakdown.push(['vibe-match', v]); }
    }
  } catch {}

  // High-level OR-style elevation: if ANY of (direct artist match, strong audio vibe, genre match)
  // then ensure a noticeable boost so promising events rise even without stacking every signal.
  try {
    // Gather signals freshly to avoid relying on prior local variables
    const eventArtistNames = Array.isArray(artists) ? artists.map(a => (typeof a === 'object' ? (a.name || a.id || '') : String(a))).map(s => s.toLowerCase()) : [];
    const userTopArtists = Array.isArray(userPrefs?.topArtists)
      ? userPrefs.topArtists.map(a => String(typeof a === 'object' ? (a.name || a.id || '') : a).toLowerCase())
      : [];
    const directArtistHits = userTopArtists.length && eventArtistNames.length
      ? eventArtistNames.filter(n => userTopArtists.some(u => u === n || n.includes(u) || u.includes(n))).length
      : 0;
    const preferredGenres = Array.isArray(userPrefs?.preferredGenres)
      ? userPrefs.preferredGenres.map(g => String(g).toLowerCase()).filter(g => g !== 'edm')
      : [];
    const recentUps = Array.isArray(userPrefs?.recentGenreUps)
      ? userPrefs.recentGenreUps.map(g => String(g).toLowerCase()).filter(g => g !== 'edm')
      : [];
    const genreOverlap = genres.filter(g => preferredGenres.includes(String(g).toLowerCase())).length;
    const recentOverlap = genres.filter(g => recentUps.includes(String(g).toLowerCase())).length;
    // Compute vibe again against event audio
    let vibeBoost = 0;
    try {
      const usp = userPrefs?.audioProfile;
      if (usp && (usp.energy!=null || usp.danceability!=null || usp.valence!=null)) {
        const evSound = deriveSoundProfile(event);
        const vm = computeVibeMatch({
          energy: clamp01(Number(usp.energy ?? 0.6)),
          danceability: clamp01(Number(usp.danceability ?? 0.6)),
          valence: clamp01(Number(usp.valence ?? 0.5))
        }, evSound);
        if (vm >= 70) vibeBoost = Math.round((vm - 65) / 3); // 2..12 typical
      }
    } catch {}

    const hasAudio = vibeBoost >= 4; // at least modestly strong
    const hasGenre = (genreOverlap + recentOverlap) > 0;
    const hasArtist = directArtistHits > 0;
    const orApplied = { key: '', val: 0 };
    if (hasArtist) { orApplied.key = 'or-boost:artist'; orApplied.val = Math.max(10, 16 + Math.min(6, directArtistHits * 3)); }
    else if (hasGenre && hasAudio) { orApplied.key = 'or-boost:genre+audio'; orApplied.val = Math.max(8, Math.min(16, 8 + Math.round(vibeBoost/2))); }
    else if (hasGenre || hasAudio) { orApplied.key = 'or-boost'; orApplied.val = Math.max(6, Math.min(12, 6 + Math.round(vibeBoost/3))); }
    // Avoid double-counting if similar-proxy already fired strongly
    const hasSimProxy = breakdown.some(([k]) => k === 'similar-proxy-genre+audio');
    if (!hasSimProxy && orApplied.val > 0) { score += orApplied.val; breakdown.push([orApplied.key, orApplied.val]); }
  } catch {}

  // Venue-type preferences now treated as labels (non-sound), not contributing to score in unified mode
  const vType = classifyVenueType(event);

  // Saved event boost
  try {
    const savedIds = Array.isArray(userPrefs?.savedEventIds) ? userPrefs.savedEventIds.map(String) : [];
    if (eventIdStr && savedIds.includes(eventIdStr)) { score += 15; breakdown.push(['saved-event', 15]); }
  } catch {}

  // NEW: Penalty for events with no user preference indicators
  try {
    const hasUserArtistMatch = breakdown.some(([key]) => key === 'artist-overlap');
    const hasUserGenreMatch = breakdown.some(([key]) => key === 'pref-genre-overlap');
    const hasUserVenueMatch = breakdown.some(([key]) => key.includes('venue-bonus'));
    const hasUserSavedMatch = breakdown.some(([key]) => key === 'saved-event');
    const hasRecentGenreMatch = breakdown.some(([key]) => key === 'recency-genre-boost');
  const hasWeightedArtist = breakdown.some(([key]) => key === 'weighted-artist-overlap');
  const hasSimilarVec = breakdown.some(([key]) => key === 'similar-artist-proximity');
  const hasVibe = breakdown.some(([key,val]) => key === 'vibe-match' && val > 0);
    
    if (!hasUserArtistMatch && !hasUserGenreMatch && !hasUserVenueMatch && !hasUserSavedMatch && !hasRecentGenreMatch && !hasWeightedArtist && !hasSimilarVec && !hasVibe) {
      // No user preference indicators found - apply penalty to reduce generic high scores
      score -= 8; breakdown.push(['no-user-match-penalty', -8]);
    }
  } catch {}

  // NEW: Dynamic normalization of hard cap based on total positive signals
  try {
    const positiveKeys = new Set([
      'artist-overlap','pref-genre-overlap','venue-bonus','saved-event','recency-genre-boost','weighted-artist-overlap','similar-artist-proximity','vibe-match','music-signal','genres','artists'
    ]);
    const signals = breakdown.filter(([k,v]) => positiveKeys.has(k) && v > 0).length;
    if (signals >= 5) {
      const cap = 96; if (hardCap < cap) { hardCap = cap; breakdown.push(['cap-boost-strong-signals', cap]); }
    } else if (signals >= 3) {
      const cap = 92; if (hardCap < cap) { hardCap = cap; breakdown.push(['cap-boost-signals', cap]); }
    } else if (signals <= 1 && !hasEDMGenre && !textEDMMatch) {
      const cap = 68; hardCap = Math.min(hardCap, cap); breakdown.push(['cap-signal-low', cap]);
    }
  } catch {}

  // Final clamp with hardCap applied at the end
  const clamped = Math.max(10, Math.min(hardCap, Math.round(score)));
  const breakdownSum = breakdown.reduce((s,[,v]) => s + v, 0);
  // Provide richer classification reasoning for diagnostics
  const classificationReasons = [];
  if (hasEDMGenre) classificationReasons.push('edm-genre');
  if (textEDMMatch) classificationReasons.push('text-edm');
  if (hasMusicHint) classificationReasons.push('music-hint');
  if (knownMusicProvider) classificationReasons.push('known-provider');
  if (hasNonEDMGenre) classificationReasons.push('non-edm-genre');
  if (hasNonMusic) classificationReasons.push('non-music-text');
  if (vType?.type) classificationReasons.push(`venue:${vType.type}`);

  return {
    score: clamped,
    rawScore: score,
    breakdown,
    breakdownSum,
    hardCap,
    classification: {
      provider: (event?.source || event?.provider || null),
      // Keep raw provider genres for reference, but also surface normalized
      genres: Array.isArray(event?.genres) ? event.genres : [],
      normalizedGenres: Array.isArray(genres) ? genres : [],
      displayGenres: (Array.isArray(genres) && genres.length)
        ? genres
        : (Array.isArray(event?.genres) ? event.genres : []),
      hasMusicHint,
      hasNonMusic,
      knownMusicProvider,
      hasEDMGenre,
      hasNonEDMGenre,
      isEDM: hasEDMGenre || textEDMMatch,
      reasons: classificationReasons,
      venueType: vType?.type || 'unknown',
      venueTypeConfidence: vType?.confidence || 0.0
    }
  };
}

// Compute 3D vibe match between user and event sound profiles (0-100)
function computeVibeMatch(user, ev) {
  try {
    const dims = ['energy','danceability','valence'];
    const useDims = dims.filter(k => Number.isFinite(Number(user[k])) && Number.isFinite(Number(ev[k])));
    if (useDims.length === 0) return 50; // no shared dims -> neutral
    const u = useDims.map(k => Number(user[k]));
    const v = useDims.map(k => Number(ev[k]));
    const dot = u.reduce((s,ui,idx)=> s + ui * v[idx], 0);
    const nu = Math.sqrt(u.reduce((s,ui)=> s + ui*ui, 0));
    const nv = Math.sqrt(v.reduce((s,vi)=> s + vi*vi, 0));
    let sim = (nu>0 && nv>0) ? (dot / (nu*nv)) : 0.0; // [-1,1]
    if (!Number.isFinite(sim)) sim = 0.0;
    const pct = Math.round(((sim + 1) / 2) * 100);
    return Math.max(0, Math.min(100, pct));
  } catch { return 50; }
}

// Resolve a human-friendly venue name from multiple possible fields
export function resolveVenueName(ev) {
  try {
    if (!ev) return '';
    if (typeof ev.venue === 'string') return ev.venue;
    if (typeof ev.venue === 'object' && ev.venue) {
      const cand = ev.venue.name || ev.venue.title || ev.venue.venue || ev.venue.address || ev.venue.city || ev.venue.state;
      if (cand) return cand;
    }
    const loc = ev.location || ev.venue?.location || {};
    if (typeof loc === 'object') {
      return loc.name || loc.venue || loc.address || loc.city || loc.region || '';
    }
    return '';
  } catch { return ''; }
}

// Detect sold-out status using common provider fields or textual hints
export function detectSoldOut(ev) {
  const flags = [
    String(ev?.status || '').toLowerCase(),
    String(ev?.ticketStatus || '').toLowerCase(),
    String(ev?.availability || '').toLowerCase(),
    String(ev?.tickets || '').toLowerCase(),
    String(ev?.notes || '').toLowerCase(),
    String(ev?.name || '').toLowerCase(),
    String(ev?.description || '').toLowerCase(),
  ].join(' ');
  return /sold\s*out|no\s*tickets|at\s*capacity|wait\s*list/.test(flags);
}

export default async function handler(req, res) {
  if (req.method !== 'GET') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  try {
    const { 
      lat = '43.6532', 
      lon = '-79.3832', 
      city = 'Toronto',
      radius = '50',
      scope = 'local',
      enhance = 'true',
      edmFocus = 'true',
      userId = 'default',
      limit = '250',
      max = '50',
      vibeMatch = '0',
      background = 'false'
    } = req.query;

    console.log(`🎵 Enhanced events API called for ${city} with music API enhancement: ${enhance}`);

    // FIXED: Query database directly instead of calling authenticated API
    const { db } = await connectToDatabase();
  const eventsCollection = db.collection('events_unified');
    
    // Build query for upcoming events; prefer city match first, then geo proximity
    const numLat = parseFloat(lat);
    const numLon = parseFloat(lon);
    const numRadius = parseInt(radius);
    const now = new Date();

    // Bound the time window to avoid scanning far-future docs unnecessarily
    const maxDays = Math.min(Math.max(parseInt(req.query.maxDays || '180', 10) || 180, 7), 365);
    const end = new Date(now.getTime() + maxDays * 24 * 60 * 60 * 1000);

    const upcomingFilter = {
      $or: [
        { date: { $gte: now, $lte: end } },
        { startUtc: { $gte: now, $lte: end } },
        { startLocal: { $gte: now, $lte: end } }
      ]
    };

    // Utility to escape regex special characters in city input
    const escapeRegExp = (s) => String(s || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const cityRegexExact = new RegExp(`^${escapeRegExp(city)}$`, 'i');
    const cityRegexPrefix = new RegExp(`^${escapeRegExp(city)}(,|\\b)`, 'i');
    // Tokenize city by first segment (before comma) to allow matching variants like "Toronto, ON"
    const cityToken = String(city || '').split(',')[0].trim();
    const tokenRegexExact = cityToken ? new RegExp(`^${escapeRegExp(cityToken)}$`, 'i') : null;
    const tokenRegexPrefix = cityToken ? new RegExp(`^${escapeRegExp(cityToken)}(,|\\b)`, 'i') : null;
    const tokenRegexContains = cityToken ? new RegExp(`${escapeRegExp(cityToken)}`, 'i') : null;

    // City-first OR conditions (robust: exact, prefix, token exact/prefix/contains)
    const cityOr = [
      { 'venue.city': cityRegexExact },
      { city: cityRegexExact },
      { 'venue.city': cityRegexPrefix },
      { city: cityRegexPrefix },
      ...(tokenRegexExact ? [ { 'venue.city': tokenRegexExact }, { city: tokenRegexExact } ] : []),
      ...(tokenRegexPrefix ? [ { 'venue.city': tokenRegexPrefix }, { city: tokenRegexPrefix } ] : []),
      ...(tokenRegexContains ? [ { 'venue.city': tokenRegexContains }, { city: tokenRegexContains } ] : [])
    ];
    // Normalized city equality fast-path
    const toNorm = (s) => String(s||'').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g,'').replace(/[^a-z0-9]+/g,' ').trim().replace(/\s+/g,' ');
    const cityNorm = toNorm(city);

    let baseEvents = [];
    try {
      if (String(scope).toLowerCase() === 'national') {
        console.log('🔍 Enhanced API MongoDB Query (national):', JSON.stringify(upcomingFilter, null, 2));
        baseEvents = await eventsCollection
          .find(upcomingFilter, { projection: { _id:1, name:1, date:1, startUtc:1, startLocal:1, venue:1, city:1, cityNorm:1, urls:1, url:1, artists:1, artistList:1, provider:1, source:1, location:1 } })
          .hint({ date: 1 })
          .sort({ date: 1 })
          .limit(parseInt(limit) || 100)
          .toArray();
      } else {
        // 1) City-first queries WITHOUT $or to keep query fully indexable
        // 1a) New schema path: venue.cityNorm + date
        const q1a = { 'venue.cityNorm': cityNorm, date: { $gte: now, $lte: end } };
        console.log('🔍 Enhanced API MongoDB Query (venue.cityNorm eq & date>=now):', JSON.stringify(q1a, null, 2));
        baseEvents = await eventsCollection
          .find(q1a, { projection: { _id:1, name:1, date:1, startUtc:1, startLocal:1, venue:1, city:1, cityNorm:1, urls:1, url:1, artists:1, artistList:1, provider:1, source:1, location:1 } })
          .hint({ 'venue.cityNorm': 1, date: 1 })
          .sort({ date: 1 })
          .limit(parseInt(limit) || 100)
          .maxTimeMS(1500)
          .toArray();

        // 1b) Legacy schema path: top-level cityNorm + date
        if ((!baseEvents || baseEvents.length === 0) && eventsCollection) {
          const q1b = { cityNorm: cityNorm, date: { $gte: now, $lte: end } };
          console.log('ℹ️ Fallback (top-level cityNorm eq & date>=now):', JSON.stringify(q1b, null, 2));
          baseEvents = await eventsCollection
            .find(q1b, { projection: { _id:1, name:1, date:1, startUtc:1, startLocal:1, venue:1, city:1, cityNorm:1, urls:1, url:1, artists:1, artistList:1, provider:1, source:1, location:1 } })
            .hint({ cityNorm: 1, date: 1 })
            .sort({ date: 1 })
            .limit(parseInt(limit) || 100)
            .maxTimeMS(1500)
            .toArray();
        }

        if ((!baseEvents || baseEvents.length === 0) && eventsCollection) {
          // 2a) venue.cityNorm + startUtc
          const q2a = { 'venue.cityNorm': cityNorm, startUtc: { $gte: now, $lte: end } };
          console.log('ℹ️ Fallback (venue.cityNorm eq & startUtc>=now):', JSON.stringify(q2a, null, 2));
          baseEvents = await eventsCollection
            .find(q2a, { projection: { _id:1, name:1, date:1, startUtc:1, startLocal:1, venue:1, city:1, cityNorm:1, urls:1, url:1, artists:1, artistList:1, provider:1, source:1, location:1 } })
            .hint({ 'venue.cityNorm': 1, startUtc: 1 })
            .sort({ startUtc: 1 })
            .limit(parseInt(limit) || 100)
            .maxTimeMS(1500)
            .toArray();

          // 2b) top-level cityNorm + startUtc
          if ((!baseEvents || baseEvents.length === 0) && eventsCollection) {
            const q2b = { cityNorm: cityNorm, startUtc: { $gte: now, $lte: end } };
            console.log('ℹ️ Fallback (top-level cityNorm eq & startUtc>=now):', JSON.stringify(q2b, null, 2));
            baseEvents = await eventsCollection
              .find(q2b, { projection: { _id:1, name:1, date:1, startUtc:1, startLocal:1, venue:1, city:1, cityNorm:1, urls:1, url:1, artists:1, artistList:1, provider:1, source:1, location:1 } })
              .hint({ cityNorm: 1, startUtc: 1 })
              .sort({ startUtc: 1 })
              .limit(parseInt(limit) || 100)
              .maxTimeMS(1500)
              .toArray();
          }
        }

        if ((!baseEvents || baseEvents.length === 0) && eventsCollection) {
          // 3a) venue.cityNorm + startLocal
          const q3a = { 'venue.cityNorm': cityNorm, startLocal: { $gte: now, $lte: end } };
          console.log('ℹ️ Fallback (venue.cityNorm eq & startLocal>=now):', JSON.stringify(q3a, null, 2));
          baseEvents = await eventsCollection
            .find(q3a, { projection: { _id:1, name:1, date:1, startUtc:1, startLocal:1, venue:1, city:1, cityNorm:1, urls:1, url:1, artists:1, artistList:1, provider:1, source:1, location:1 } })
            .hint({ 'venue.cityNorm': 1, startLocal: 1 })
            .sort({ startLocal: 1 })
            .limit(parseInt(limit) || 100)
            .maxTimeMS(1500)
            .toArray();

          // 3b) top-level cityNorm + startLocal
          if ((!baseEvents || baseEvents.length === 0) && eventsCollection) {
            const q3b = { cityNorm: cityNorm, startLocal: { $gte: now, $lte: end } };
            console.log('ℹ️ Fallback (top-level cityNorm eq & startLocal>=now):', JSON.stringify(q3b, null, 2));
            baseEvents = await eventsCollection
              .find(q3b, { projection: { _id:1, name:1, date:1, startUtc:1, startLocal:1, venue:1, city:1, cityNorm:1, urls:1, url:1, artists:1, artistList:1, provider:1, source:1, location:1 } })
              .hint({ cityNorm: 1, startLocal: 1 })
              .sort({ startLocal: 1 })
              .limit(parseInt(limit) || 100)
              .maxTimeMS(1500)
              .toArray();
          }
        }

        // 2) If still empty, attempt regex city matching (slow path)
        if (!baseEvents || baseEvents.length === 0) {
          const cityQuery = { $and: [ upcomingFilter, { $or: cityOr } ] };
          console.log('ℹ️ City-eq returned 0; trying regex city match:', JSON.stringify(cityQuery, null, 2));
          baseEvents = await eventsCollection
            .find(cityQuery, { projection: { _id:1, name:1, date:1, startUtc:1, startLocal:1, venue:1, city:1, cityNorm:1, urls:1, url:1, artists:1, artistList:1, provider:1, source:1, location:1 } })
            .sort({ date: 1 })
            .limit(parseInt(limit) || 100)
            .maxTimeMS(1500)
            .toArray();
        }

        // 2) If still empty, attempt geo-near queries sequentially (avoid $near in $or)
        if (!baseEvents || baseEvents.length === 0 && Number.isFinite(numLat) && Number.isFinite(numLon) && Number.isFinite(numRadius) && numRadius > 0) {
          const maxDist = numRadius * 1609.34;
          const nearOpts = { $geometry: { type: 'Point', coordinates: [numLon, numLat] }, $maxDistance: maxDist };
          try {
            const nearQuery1 = { $and: [ upcomingFilter, { location: { $near: nearOpts } } ] };
            console.log('ℹ️ City returned 0; trying geo $near on location:', JSON.stringify(nearQuery1, null, 2));
            baseEvents = await eventsCollection
              .find(nearQuery1, { projection: { _id:1, name:1, date:1, startUtc:1, startLocal:1, venue:1, city:1, cityNorm:1, urls:1, url:1, artists:1, artistList:1, provider:1, source:1, location:1 } })
              .sort({ date: 1 })
              .limit(parseInt(limit) || 100)
              .toArray();
          } catch (e1) {
            console.warn('⚠️ Geo $near on location failed:', e1.message);
          }
          if (!baseEvents || baseEvents.length === 0) {
            try {
              const nearQuery2 = { $and: [ upcomingFilter, { 'venue.location': { $near: nearOpts } } ] };
              console.log('ℹ️ Trying geo $near on venue.location:', JSON.stringify(nearQuery2, null, 2));
              baseEvents = await eventsCollection
                .find(nearQuery2, { projection: { _id:1, name:1, date:1, startUtc:1, startLocal:1, venue:1, city:1, cityNorm:1, urls:1, url:1, artists:1, artistList:1, provider:1, source:1, location:1 } })
                .sort({ date: 1 })
                .limit(parseInt(limit) || 100)
                .toArray();
            } catch (e2) {
              console.warn('⚠️ Geo $near on venue.location failed:', e2.message);
            }
          }
        }
      }
    } catch (err) {
      console.warn('⚠️ Query error, falling back to city-only filter:', err.message);
      const fallbackQuery = String(scope).toLowerCase() === 'national'
        ? upcomingFilter
        : { $and: [ upcomingFilter, { $or: cityOr } ] };
      console.log('🔍 Enhanced API MongoDB Query (fallback):', JSON.stringify(fallbackQuery, null, 2));
      baseEvents = await eventsCollection
        .find(fallbackQuery, { projection: { _id:1, name:1, date:1, startUtc:1, startLocal:1, venue:1, city:1, cityNorm:1, urls:1, url:1, artists:1, artistList:1, provider:1, source:1, location:1 } })
        .hint({ date: 1 })
        .sort({ date: 1 })
        .limit(parseInt(limit) || 100)
        .toArray();
    }
    
    console.log(`✅ Found ${baseEvents.length} events from MongoDB events_unified collection`);
    
    if (!baseEvents || baseEvents.length === 0) {
      return res.status(200).json({
        events: [],
        enhanced: false,
        message: 'No base events found to enhance',
        timestamp: new Date().toISOString()
      });
    }

    console.log(`🎵 Enhancing ${baseEvents.length} base events with music APIs...`);

    // Prepare score fallbacks early using heuristic when missing
    // Optionally read user preferences (best-effort)
    let userPrefs = {};
    try {
      if (req.query.userEmail) {
        const { db } = await connectToDatabase();
        const userEmail = String(req.query.userEmail).toLowerCase();
        const profile = await db.collection('userProfiles').findOne({ email: userEmail });
        userPrefs = profile?.preferences || {};
        // Also read cached sound profile for richer preferences
        try {
          const cached = await db.collection('user_sound_profiles').findOne({ $or: [ { userId: userEmail }, { email: userEmail } ] });
          if (cached) {
            // preferredGenres from topGenres
            if (!Array.isArray(userPrefs.preferredGenres) || userPrefs.preferredGenres.length === 0) {
              const tg = Array.isArray(cached.topGenres) ? cached.topGenres : [];
              userPrefs.preferredGenres = tg.slice(0, 12).map(g => String(g.genre || g.name || '').toLowerCase()).filter(Boolean);
            }
            // topArtists for artist-overlap scoring
            if (Array.isArray(cached.topArtists) && cached.topArtists.length) {
              userPrefs.topArtists = cached.topArtists;
            }
            // weightedArtists for weighted artist overlap (recency-aware)
            if (Array.isArray(cached.weightedArtists) && cached.weightedArtists.length) {
              userPrefs.weightedArtists = cached.weightedArtists;
            }
            // edm/non-EDM affinity via weightedArtists + gather artist-derived genres for user
            try {
              const genreSet = new Set();
              const collectGenres = (doc) => {
                const raw = Array.isArray(doc?.genres) ? doc.genres : [];
                const norm = Array.isArray(doc?.normalizedGenres) ? doc.normalizedGenres : [];
                [...raw, ...norm].forEach(g => { const k = String(g||'').trim().toLowerCase(); if (k && k !== 'edm') genreSet.add(k); });
              };
              // Weighted artists first (also used for edmAffinity)
              if (userPrefs.weightedArtists && userPrefs.weightedArtists.length) {
                const wa = userPrefs.weightedArtists.slice(0, 50);
                const names = wa.map(a => String(a.name || '').trim()).filter(Boolean);
                if (names.length) {
                  const { db } = await connectToDatabase();
                  const esc = s => String(s).replace(/[.*+?^${}()|[\\]\\]/g, '\\$&');
                  const ors = [];
                  names.forEach(n => {
                    const e = esc(n);
                    ors.push({ artistName: { $regex: new RegExp(`^${e}$`, 'i') } });
                    ors.push({ originalName: { $regex: new RegExp(`^${e}$`, 'i') } });
                    ors.push({ name: { $regex: new RegExp(`^${e}$`, 'i') } });
                  });
                  const cursor = db.collection('artistGenres').find({ $or: ors }).project({ artistName:1, name:1, originalName:1, edmWeight:1, genres:1, normalizedGenres:1 });
                  const edmMap = new Map();
                  while (await cursor.hasNext()) {
                    const m = await cursor.next();
                    const key = String(m.artistName || m.originalName || m.name || '').toLowerCase();
                    if (key) edmMap.set(key, Number.isFinite(m.edmWeight) ? Number(m.edmWeight) : null);
                    collectGenres(m);
                  }
                  let wSum = 0, edmSum = 0;
                  wa.forEach(a => {
                    const key = String(a.name || '').toLowerCase();
                    const ew = edmMap.get(key);
                    if (ew != null && Number.isFinite(a.weight)) { wSum += a.weight; edmSum += a.weight * ew; }
                  });
                  if (wSum > 0) {
                    const edmAffinity = Math.max(0, Math.min(1, edmSum / wSum));
                    const nonEdmAffinity = 1 - edmAffinity;
                    userPrefs.edmAffinity = edmAffinity;
                    userPrefs.nonEdmAffinity = nonEdmAffinity;
                    if (nonEdmAffinity >= 0.4) userPrefs.userAllowsNonEdm = true;
                  }
                }
              }
              // Also include topArtists into user artist genre set
              if (Array.isArray(userPrefs.topArtists) && userPrefs.topArtists.length) {
                const taNames = userPrefs.topArtists.map(a => String(a?.name || a?.id || '').trim()).filter(Boolean);
                if (taNames.length) {
                  const { db } = await connectToDatabase();
                  const esc = s => String(s).replace(/[.*+?^${}()|[\\]\\]/g, '\\$&');
                  const ors = [];
                  taNames.forEach(n => {
                    const e = esc(n);
                    ors.push({ artistName: { $regex: new RegExp(`^${e}$`, 'i') } });
                    ors.push({ originalName: { $regex: new RegExp(`^${e}$`, 'i') } });
                    ors.push({ name: { $regex: new RegExp(`^${e}$`, 'i') } });
                  });
                  const cursor = db.collection('artistGenres').find({ $or: ors }).project({ genres:1, normalizedGenres:1 });
                  while (await cursor.hasNext()) { collectGenres(await cursor.next()); }
                }
              }
              if (genreSet.size) userPrefs.artistGenres = Array.from(genreSet);
            } catch {}
            // similar artist vector for cross-artist proximity boosts
            if (Array.isArray(cached.similarArtistVector) && cached.similarArtistVector.length) {
              userPrefs.similarArtistVector = cached.similarArtistVector;
            }
            // recentGenreUps from weeklyDeltas (if available)
            if (cached.weeklyDeltas?.genres) {
              const ups = Object.entries(cached.weeklyDeltas.genres)
                .filter(([_,v]) => v && typeof v.change === 'number' && v.change > 0)
                .sort((a,b)=>Math.abs(b[1].change) - Math.abs(a[1].change))
                .slice(0,5)
                .map(([g]) => String(g).toLowerCase());
              if (ups.length) userPrefs.recentGenreUps = ups;
            }
            // saved event ids mirror
            if (Array.isArray(cached.savedEventIds)) {
              userPrefs.savedEventIds = cached.savedEventIds.map(String);
            }
            // venue type preferences snapshot
            if (!userPrefs.venueTypeWeights && cached.preferredVenueTypes) {
              const map = {}; cached.preferredVenueTypes.forEach(t => map[t] = 1.0);
              userPrefs.venueTypeWeights = map; userPrefs.preferredVenueTypes = cached.preferredVenueTypes;
            }
            // user audio profile synthesized from Spotify signals
            if (cached.soundCharacteristics && (cached.soundCharacteristics.energy!=null || cached.soundCharacteristics.danceability!=null || cached.soundCharacteristics.valence!=null)) {
              userPrefs.audioProfile = {
                energy: Number(cached.soundCharacteristics.energy),
                danceability: Number(cached.soundCharacteristics.danceability),
                valence: Number(cached.soundCharacteristics.valence)
              };
            }
          }
        } catch {}
        // Saved events for boost
        if (Array.isArray(profile?.savedEventIds)) {
          userPrefs.savedEventIds = profile.savedEventIds.map(String);
        }
        // Weekly deltas (7d liked tracks) to compute recent genre ups
        try {
          const since = new Date(Date.now() - 24 * 60 * 60 * 1000);
          const cache = await db.collection('weekly_deltas_cache').findOne({ userId: userEmail, createdAt: { $gte: since } });
          if (cache?.deltas?.genres) {
            const ups = Object.entries(cache.deltas.genres)
              .filter(([_,v]) => v && typeof v.change === 'number' && v.change > 0)
              .sort((a,b)=>Math.abs(b[1].change) - Math.abs(a[1].change))
              .slice(0,5)
              .map(([g]) => String(g).toLowerCase());
            userPrefs.recentGenreUps = ups;
          }
        } catch {}
        // Venue preference weights (optional)
        if (profile?.preferences?.venueTypeWeights) {
          userPrefs.venueTypeWeights = profile.preferences.venueTypeWeights;
        } else if (Array.isArray(profile?.preferences?.venueTypes)) {
          // Convert array to weights map (1.0 for preferred types)
          const map = {};
          profile.preferences.venueTypes.forEach(t => { map[t] = 1.0; });
          userPrefs.venueTypeWeights = map;
          userPrefs.preferredVenueTypes = profile.preferences.venueTypes;
        }
      }
    } catch {}
    // Provide a sensible default preference profile so QA can detect genre overlap signals
    if (!Array.isArray(userPrefs.preferredGenres) || userPrefs.preferredGenres.length === 0) {
      userPrefs.preferredGenres = ['house','techno','electronic','dance'];
    }
    // Remove default venue bias: only apply venue weights when explicitly provided by user
  // Build a user sound profile to enable 3D vibe match
  let userSound = null;
  try {
    const usp = (userPrefs && userPrefs.soundProfile) ? userPrefs.soundProfile : null;
    if (usp && (usp.energy!=null || usp.danceability!=null || usp.valence!=null)) {
      userSound = { energy: clamp01(Number(usp.energy ?? 0.6)), danceability: clamp01(Number(usp.danceability ?? 0.6)), valence: clamp01(Number(usp.valence ?? 0.5)) };
    } else if (userPrefs && userPrefs.audioProfile) {
      const ap = userPrefs.audioProfile;
      userSound = { energy: clamp01(Number(ap.energy ?? 0.6)), danceability: clamp01(Number(ap.danceability ?? 0.6)), valence: clamp01(Number(ap.valence ?? 0.5)) };
    }
  } catch {}

  // Build base scored list
  let withScores = baseEvents.map(ev => {
      // Always recompute details; ignore stale legacy personalizedScore in DB so new logic applies
      const legacy = Number.isFinite(ev.personalizedScore) ? ev.personalizedScore : (Number.isFinite(ev.matchScore) ? ev.matchScore : null);
      const details = computeFallbackScoreDetailed(ev, userPrefs);
      const fallback = details.score; // override legacy score to enforce new EDM prioritization

      // Normalize venue
      const resolvedVenue = resolveVenueName(ev);
      const venueObj = typeof ev.venue === 'object' && ev.venue ? { ...ev.venue } : {};
      if (!venueObj.name && resolvedVenue) venueObj.name = resolvedVenue;

      const normalizedGenres = deriveNormalizedGenres(ev);
      const seasonalVibes = deriveSeasonalVibes(ev);
      const soundProfile = deriveSoundProfile(ev);
      const vType = classifyVenueType(ev);

      const eventSound = soundProfile;
      const vibeMatch = userSound ? computeVibeMatch(userSound, eventSound) : undefined;
      return {
        ...ev,
        venue: venueObj,
        displayVenue: resolvedVenue || venueObj?.name || 'TBD',
        isSoldOut: detectSoldOut(ev),
        personalizedScore: fallback,
        normalizedGenres,
        seasonalVibes,
        soundProfile,
        vibeMatch,
        venueType: vType.type,
        venueTypeConfidence: vType.confidence,
  classification: details.classification,
  scoreBreakdown: details.breakdown,
  hardCap: details.hardCap,
  _debugRawScore: details.rawScore,
  _debugBreakdownSum: details.breakdownSum
      };
    });

    // Helper: sanitize outbound URLs to remove edmtrain referral tags and unsafe params
    // Optional: add affiliate tags for official vendors (placeholder; returns unchanged until configured)
    function maybeAddAffiliate(u) {
      try {
        if (!u) return u;
        const url = new URL(u);
        const host = (url.hostname || '').toLowerCase();
        // Example stubs (disabled):
        // if (host.includes('ticketmaster.com')) {
        //   // Ticketmaster typically uses 'brand' or partner links; affiliate handled via LinkinBio or Rakuten; placeholder
        // }
        // if (host.includes('eventbrite.com')) {
        //   // Eventbrite affiliate example would use eb_id or affiliate param set via Partner Program; placeholder
        // }
        return url.toString();
      } catch { return u; }
    }

    function sanitizeOutboundUrl(u) {
      try {
        if (!u) return u;
        const url = new URL(maybeAddAffiliate(u));
        const host = (url.hostname || '').toLowerCase();
        // If it's an edmtrain link, drop referral/query entirely and keep canonical path
        if (host.includes('edmtrain.com')) {
          url.search = '';
          return url.toString();
        }
        // Remove only edmtrain-attributed referral/tracking params on external sellers
        const params = url.searchParams;
        const keys = Array.from(params.keys());
        let changed = false;
        for (const k of keys) {
          const v = params.get(k) || '';
          const isUTM = /^utm_/i.test(k);
          const isRef = /^(ref|referrer|src|source|via|aff|affiliate|utm_source)$/i.test(k);
          const isRefersion = /^rfsn$/i.test(k);
          if ((isUTM || isRef || isRefersion) && /edmtrain/i.test(v)) {
            params.delete(k);
            changed = true;
          }
        }
        return url.toString();
      } catch { return u; }
    }

    // Helper: pick a preferred external URL with explicit ranking (prefer get-in and direct ticketing; avoid edmtrain)
    async function pickBestUrlAsync(e, { db } = {}) {
      const urls = [];
      const push = (u) => { if (typeof u === 'string' && u.trim() && u !== '#') urls.push(u.trim()); };
      const toNorm = (s) => String(s||'').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g,'').replace(/[^a-z0-9]+/g,' ').trim();

      // 0) Ultra-specific fix: Gentlemen’s Club in Toronto should ALWAYS use get-in.com link
      try {
        const vname = toNorm(e?.venue?.name || e?.displayVenue || '');
        const vcity = toNorm(e?.venue?.city || e?.city || '');
        const nameNorm = toNorm(e?.name || '');
        const artists = Array.isArray(e?.artists) ? e.artists : [];
        const artistList = Array.isArray(e?.artistList) ? e.artistList : [];
        const urlsArr = Array.isArray(e?.urls) ? e.urls : [];
        const eventKey = toNorm(e?.eventKey || '');
        const textHasGC = (
          nameNorm.includes('gentlemens club') ||
          eventKey.includes('gentlemens club') ||
          urlsArr.some(u => /gentlemens-?club/i.test(String(u))) ||
          /gentlemens-?club/i.test(String(e?.url || '')) ||
          artistList.some(a => toNorm(a).includes('gentlemens club')) ||
          artists.some(a => toNorm(typeof a === 'object' ? a?.name : a).includes('gentlemens club'))
        );
        const inToronto = vcity === 'toronto';
        if (inToronto && textHasGC) {
          // Return immediately with the direct seller URL to avoid any later merge overriding it
      return 'https://get-in.com/en/gentlemensclub?seller_code=TMGhUYJ4pcF';
        }
      } catch {}

      // 1) Overrides for known venues/cities -> inject first so they win in ranking
      try {
        const vname = toNorm(e?.venue?.name || e?.displayVenue || '');
        const vcity = toNorm(e?.venue?.city || e?.city || '');
        const key = `${vname}|${vcity}`;
        // Venue-based exact override
        const VENUE_OVERRIDES = new Map([
          ['gentlemens club|toronto', 'https://get-in.com/en/gentlemensclub?seller_code=TMGhUYJ4pcF']
        ]);
        const venueOverride = VENUE_OVERRIDES.get(key);
        if (venueOverride) push(venueOverride);

        // Artist/Event-name based override (broader and more reliable than venue match)
        const nameNorm = toNorm(e?.name || '');
        const artists = Array.isArray(e?.artists) ? e.artists : [];
        const artistMatch = artists.some(a => toNorm(typeof a === 'object' ? a?.name : a).includes('gentlemens club'));
        const eventMatch = nameNorm.includes('gentlemens club');
        const cityMatch = vcity === 'toronto';
        if (cityMatch && (artistMatch || eventMatch)) {
          push('https://get-in.com/en/gentlemensclub?seller_code=TMGhUYJ4pcF');
        }
      } catch {}

      // 2) Consider any already present links (broadened set across fields)
      push(e.ticketUrl);
      push(e?.tickets?.ticketUrl);
      push(e?.tickets?.url);
      push(e?.tickets?.purchaseUrl);
      push(e?.tickets?.buyLink);
      push(e.url);
      push(e.sourceUrl);
      push(e.providerLink);
      push(e.eventUrl);
      push(e.purchaseUrl);
      push(e.bookingUrl);
      push(e.registrationUrl);
      push(e.listingUrl);
      if (e?.links && typeof e.links === 'object') {
        try { push(e.links.ticket); } catch {}
        try { push(e.links.primary); } catch {}
        try { push(e.links.buy); } catch {}
      }
      if (Array.isArray(e.urls)) e.urls.forEach(push);

      // 3) Rank links by desirability
      const rankUrl = (u) => {
        if (!u) return -1;
        const s = String(u).toLowerCase();
        // Highest priority: get-in.com direct seller
        if (/\bget-in\.com\b/.test(s)) return 100;
  // Primary direct ticketing
  if (/(ticketmaster|ticketweb|eventbrite|dice\.fm|axs\.com|tixr\.com|seetickets|see\.tickets|showclix|frontgatetickets|universe\.com|nightout\.com|prekindle\.com|ticketfairy\.com|showpass\.com|posh\.vip|posh\.events|etix\.com|moshtix\.com|ticketleap\.com|bigstub\.com|ticketbud\.com)\b/.test(s)) return 90;
        // Official venue or club domain (heuristic)
  if (/(club|venue|tickets?|boxoffice|buy|purchase)/.test(s) && !/edmtrain\.com/.test(s)) return 70;
        // RA direct event page
        if (/(^|\.)ra\.co\b|residentadvisor/.test(s)) return 60;
        // Socials (okay fallback)
        if (/facebook\.com\/events|instagram\.com|linktr\.ee/.test(s)) return 40;
        // EDMTrain should be last resort
        if (/edmtrain\.com/.test(s)) return 0;
        // Generic
        return 50;
      };
      let best = null;
      let bestScore = -1;
      for (const u of urls) {
        const sc = rankUrl(u);
        if (sc > bestScore) { bestScore = sc; best = u; }
      }
      // If best is an edmtrain link, attempt to resolve to a better direct seller
      try {
        if (best && /edmtrain\.com/.test(String(best).toLowerCase())) {
          const resolved = await resolveEdmtrainLink(best, { db });
          if (resolved && rankUrl(resolved) > rankUrl(best)) return sanitizeOutboundUrl(resolved);
        }
      } catch {}
      return best ? sanitizeOutboundUrl(best) : null;
    }

    // Helper: timezone-aware YYYY-MM-DD for requested city (fallback UTC)
    const cityToTz = (c) => {
      const m = String(c||'').toLowerCase();
      if (m.includes('toronto')) return 'America/Toronto';
      if (m.includes('montreal')) return 'America/Toronto';
      if (m.includes('vancouver')) return 'America/Vancouver';
      if (m.includes('new york') || m.includes('nyc')) return 'America/New_York';
      if (m.includes('los angeles') || m.includes('la')) return 'America/Los_Angeles';
      if (m.includes('london')) return 'Europe/London';
      if (m.includes('berlin')) return 'Europe/Berlin';
      return 'UTC';
    };
    const normStr = (s) => String(s||'')
      .toLowerCase()
      .normalize('NFKD')
      .replace(/[\u0300-\u036f]/g,'')
      .replace(/[^a-z0-9]+/g,' ')
      .trim()
      .replace(/\s+/g,' ');
    const localDayKey = (e) => {
      try {
        const tz = cityToTz(city || e?.venue?.city || '');
        const d = new Date(e.date || e.startUtc || e.startTime || e.endTime || Date.now());
        // en-CA yields YYYY-MM-DD
        return new Intl.DateTimeFormat('en-CA', { timeZone: tz, year:'numeric', month:'2-digit', day:'2-digit' }).format(d);
      } catch { return String(e?.date||'').slice(0,10); }
    };

    // Dedupe by normalized [day|venue|title], merge best data and select best URL
    async function dedupeEvents(list, reqCity, { db } = {}) {
      const byKey = new Map();
      for (const e of list) {
        const venueName = (typeof e.venue === 'object' ? (e.venue?.name || e.displayVenue) : e.venue) || e.displayVenue || '';
        const key = `${localDayKey(e)}|${normStr(venueName)}|${normStr(e.name)}`;
        const bestUrl = await pickBestUrlAsync(e, { db });
        const cur = byKey.get(key);
        if (!cur) {
          byKey.set(key, {
            ...e,
            url: bestUrl || e.url || null,
            ticketUrl: bestUrl || e.ticketUrl || e?.tickets?.ticketUrl || null,
            urls: Array.from(new Set([...(Array.isArray(e.urls)?e.urls:[]), bestUrl].filter(Boolean))).map(sanitizeOutboundUrl)
          });
        } else {
          // Prefer non-edmtrain URL and higher score; union artists/genres/urls
          const rankUrl = (u) => {
            if (!u) return 0;
            const s = String(u).toLowerCase();
            if (/\bget-in\.com\b/.test(s)) return 5;
            if (/(ticketmaster|ticketweb|eventbrite|dice\.fm|frontgatetickets|axs\.com|tixr\.com|seetickets|showclix|universe\.com|ra\.co|residentadvisor)/.test(s)) return 4;
            if (/edmtrain\.com/.test(s)) return 1;
            if (/(club|venue|tickets?)/.test(s)) return 3;
            return 2;
          };
          const candUrl = bestUrl;
          const curUrl = cur.url || cur.ticketUrl;
          const pickUrl = rankUrl(candUrl) > rankUrl(curUrl) ? candUrl : curUrl;
          const mergedArtists = Array.from(new Set([...(Array.isArray(cur.artists)?cur.artists:[]), ...(Array.isArray(e.artists)?e.artists:[])].map(a=>typeof a==='object'? (a.name||'') : a).filter(Boolean)));
          const mergedGenres = Array.from(new Set([...(Array.isArray(cur.normalizedGenres)?cur.normalizedGenres:[]), ...(Array.isArray(e.normalizedGenres)?e.normalizedGenres:[]), ...(Array.isArray(cur.genres)?cur.genres:[]), ...(Array.isArray(e.genres)?e.genres:[])]));
          const mergedUrls = Array.from(new Set([...(Array.isArray(cur.urls)?cur.urls:[]), ...(Array.isArray(e.urls)?e.urls:[]), candUrl].filter(Boolean))).map(sanitizeOutboundUrl);
          const betterScore = (e.personalizedScore||0) > (cur.personalizedScore||0) ? e.personalizedScore : cur.personalizedScore;
          byKey.set(key, {
            ...( (e.personalizedScore||0) > (cur.personalizedScore||0) ? e : cur ),
            artists: mergedArtists,
            genres: mergedGenres,
            normalizedGenres: mergedGenres,
            urls: mergedUrls,
            url: pickUrl ? sanitizeOutboundUrl(pickUrl) : (cur.url ? sanitizeOutboundUrl(cur.url) : null),
            ticketUrl: pickUrl ? sanitizeOutboundUrl(pickUrl) : (cur.ticketUrl ? sanitizeOutboundUrl(cur.ticketUrl) : null),
            personalizedScore: betterScore,
            classification: (cur.classification?.isEDM === true || e.classification?.isEDM === true) ? { ...(cur.classification||{}), ...(e.classification||{}), isEDM: true } : (cur.classification || e.classification)
          });
        }
      }
      return Array.from(byKey.values());
    }

    // Apply dedupe before any further processing
  withScores = await dedupeEvents(withScores, city, { db });

    // Cross-event harmonization: if multiple events share the same day and venue,
    // prefer a direct seller link for all of them (avoid edmtrain where a sibling has a better link).
    try {
      // Ranker consistent with pickBestUrlAsync global ranking
      const rank = (u) => {
        if (!u) return -1;
        const s = String(u).toLowerCase();
        if (/\bget-in\.com\b/.test(s)) return 100;
        if (/(ticketmaster|ticketweb|eventbrite|dice\.fm|axs\.com|tixr\.com|seetickets|see\.tickets|showclix|frontgatetickets|universe\.com|nightout\.com|prekindle\.com|ticketfairy\.com|showpass\.com|posh\.vip|posh\.events|etix\.com|moshtix\.com|ticketleap\.com|bigstub\.com|ticketbud\.com)\b/.test(s)) return 90;
        if (/(^|\.)ra\.co\b|residentadvisor/.test(s)) return 60;
        if (/edmtrain\.com/.test(s)) return 0;
        return 50;
      };
      const normStr = (s) => String(s||'')
        .toLowerCase()
        .normalize('NFKD')
        .replace(/[\u0300-\u036f]/g,'')
        .replace(/[^a-z0-9]+/g,' ')
        .trim()
        .replace(/\s+/g,' ');
      const venueNameOf = (e) => {
        try {
          const v = typeof e.venue === 'object' ? (e.venue?.name || e.displayVenue || e.venue?.venue) : (e.venue || e.displayVenue);
          return v || '';
        } catch { return ''; }
      };
      const keyOf = (e) => `${localDayKey(e)}|${normStr(venueNameOf(e))}`;
      // Build best non-edmtrain link per (day,venue)
      const bestLinkByKey = new Map();
      for (const ev of withScores) {
        try {
          const best = await pickBestUrlAsync(ev, { db });
          if (!best) continue;
          const r = rank(best);
          if (r <= 0) continue; // skip edmtrain-only
          const k = keyOf(ev);
          const cur = bestLinkByKey.get(k);
          if (!cur || r > cur.rank) bestLinkByKey.set(k, { url: best, rank: r });
        } catch {}
      }
      // Apply to edmtrain-only events to harmonize outbound link
      let harmonized = 0;
      withScores = await Promise.all(withScores.map(async (ev) => {
        try {
          const k = keyOf(ev);
          const candidate = bestLinkByKey.get(k);
          if (!candidate) return ev;
          const cur = ev.url || ev.ticketUrl || null;
          const curRank = rank(cur);
          if (curRank >= candidate.rank) return ev; // already good or better
          // Only replace if current is edmtrain or clearly worse
          if (curRank <= 0 || candidate.rank - curRank >= 10) {
            harmonized++;
            const newUrl = sanitizeOutboundUrl(candidate.url);
            const newUrls = Array.from(new Set([newUrl, ...(Array.isArray(ev.urls)? ev.urls : [])])).map(sanitizeOutboundUrl);
            return { ...ev, url: newUrl, ticketUrl: newUrl, urls: newUrls };
          }
          return ev;
        } catch { return ev; }
      }));
      if (harmonized) console.log(`🔗 Cross-event link harmonization applied to ${harmonized} event(s) (day+venue).`);
    } catch {}

    // Global safety: after dedupe merge, recompute best outbound link and prefer it if current is edmtrain or worse
    try {
      let adjusted = 0;
      const resolvedList = [];
      for (const ev of withScores) {
        try {
          const best = await pickBestUrlAsync(ev, { db });
          if (!best) return ev;
          const cur = ev.url || ev.ticketUrl || null;
          const rank = (u) => {
            if (!u) return -1;
            const s = String(u).toLowerCase();
            if (/\bget-in\.com\b/.test(s)) return 100;
            if (/(ticketmaster|ticketweb|eventbrite|dice\.fm|axs\.com|tixr\.com|seetickets|see\.tickets|showclix|frontgatetickets|universe\.com|nightout\.com|prekindle\.com|ticketfairy\.com|showpass\.com|posh\.vip|posh\.events|etix\.com|moshtix\.com|ticketleap\.com|bigstub\.com|ticketbud\.com)\b/.test(s)) return 90;
            if (/(^|\.)ra\.co\b|residentadvisor/.test(s)) return 60;
            if (/edmtrain\.com/.test(s)) return 0;
            return 50;
          };
          if (rank(best) > rank(cur)) {
            adjusted++;
            const clean = sanitizeOutboundUrl(best);
            resolvedList.push({ ...ev, url: clean, ticketUrl: clean, urls: Array.from(new Set([clean, ...(Array.isArray(ev.urls)?ev.urls:[])])).map(sanitizeOutboundUrl) });
          } else {
            resolvedList.push(ev);
          }
        } catch { resolvedList.push(ev); }
      }
      withScores = resolvedList;
      if (adjusted) console.log(`🔗 Post-merge URL normalization updated ${adjusted} event link(s) to a better non-edmtrain candidate.`);
    } catch {}

    // Safety net: enforce hard URL overrides post-dedupe (e.g., Gentlemen’s Club in Toronto -> get-in.com)
    try {
      const toNorm = (s) => String(s||'')
        .toLowerCase()
        .normalize('NFKD')
        .replace(/[\u0300-\u036f]/g,'')
        .replace(/[^a-z0-9]+/g,' ')
        .trim();
      const GETIN_GC = 'https://get-in.com/en/gentlemensclub?seller_code=TMGhUYJ4pcF';
      let overrideCount = 0;
      withScores = withScores.map(e => {
        try {
          const vcity = toNorm(e?.venue?.city || e?.city || '');
          if (vcity !== 'toronto') return e;
          const nameNorm = toNorm(e?.name || '');
          const eventKey = toNorm(e?.eventKey || '');
          const artists = Array.isArray(e?.artists) ? e.artists : [];
          const artistList = Array.isArray(e?.artistList) ? e.artistList : [];
          const urlsArr = Array.isArray(e?.urls) ? e.urls : [];
          const hasGC = (
            nameNorm.includes('gentlemens club') ||
            eventKey.includes('gentlemens club') ||
            /gentlemens-?club/i.test(String(e?.url || '')) ||
            urlsArr.some(u => /gentlemens-?club/i.test(String(u))) ||
            artistList.some(a => toNorm(a).includes('gentlemens club')) ||
            artists.some(a => toNorm(typeof a === 'object' ? a?.name : a).includes('gentlemens club'))
          );
          if (!hasGC) return e;
          const newUrls = Array.from(new Set([GETIN_GC, ...(Array.isArray(e.urls) ? e.urls : [])])).map(sanitizeOutboundUrl);
          overrideCount += 1;
          return { ...e, url: sanitizeOutboundUrl(GETIN_GC), ticketUrl: sanitizeOutboundUrl(GETIN_GC), urls: newUrls, _linkOverride: 'gentlemensclub-getin' };
        } catch { return e; }
      });
      if (overrideCount > 0) {
        console.log(`🔗 Applied ${overrideCount} get-in.com override(s) for Gentlemen’s Club in Toronto (post-dedupe).`);
      }
    } catch {}

    // Inject synthetic Marsh sample for QA if requested and missing
    try {
      if (req.query.qaEdmtrainSamples === 'true') {
        const hasMarsh = withScores.some(e => {
          const name = String(e.name||'').toLowerCase();
          if (name.includes('marsh ' ) || name === 'marsh') return true;
          const arts = Array.isArray(e.artists)? e.artists: [];
          return arts.some(a => String(typeof a==='object'? a.name : a).toLowerCase().includes('marsh'));
        });
        if (!hasMarsh) {
          const marshEvent = {
            _id: 'qa-marsh-sample-1',
            name: 'Marsh (Progressive House Showcase)',
            date: new Date(Date.now() + 9*24*60*60*1000).toISOString(),
            source: 'qa-sample',
            venue: { name: 'Progressive House Club', city: city || 'Toronto' },
            genres: ['progressive house','deep house','electronic'],
            artists: [{ name: 'Marsh' }],
            description: 'Synthetic QA sample to validate Marsh EDM artist presence.',
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString()
          };
          const details = computeFallbackScoreDetailed(marshEvent, userPrefs);
          withScores.push({
            ...marshEvent,
            personalizedScore: details.score,
            classification: { ...details.classification, isEDM: true },
            scoreBreakdown: details.breakdown,
            hardCap: details.hardCap,
            displayVenue: marshEvent.venue.name,
            seasonalVibes: deriveSeasonalVibes(marshEvent),
            normalizedGenres: deriveNormalizedGenres(marshEvent),
            soundProfile: deriveSoundProfile(marshEvent),
            vibeMatch: userSound ? computeVibeMatch(userSound, deriveSoundProfile(marshEvent)) : undefined,
            isSoldOut: false,
            synthetic: true
          });
        }
      }
    } catch {}

    // When enhancement is disabled or running in background mode, return fast without external API calls
    const enhanceB = parseBool(enhance, true);
    const backgroundB = parseBool(background, false);
    const edmFocusB = parseBool(edmFocus, true);

    if (!enhanceB || backgroundB) {
  const minVibe = parseInt(vibeMatch) || 0;
      let filtered = withScores;
      // Strict EDM-only gating when requested
      let edmFocusApplied = false;
      if (edmFocusB) {
        const gated = filtered.filter(e => e.classification?.isEDM === true);
        if (gated.length >= 5) {
          filtered = gated;
          edmFocusApplied = true;
        } else {
          console.log(`ℹ️ EDM-only gating would leave ${gated.length} events (<5); skipping gating to preserve results.`);
          edmFocusApplied = false;
        }
      }
      // Always include recent user-approved submissions (source: 'user') so they appear in main feed
      try {
        const userEvents = withScores
          .filter(e => String(e?.source || e?.provider || '').toLowerCase() === 'user')
          .sort((a,b) => (b.personalizedScore||0) - (a.personalizedScore||0))
          .slice(0, 5);
        if (userEvents.length) {
          const byId = new Set();
          const keyOf = (e) => String(e?._id || e.id || e.eventKey || `${e.source||''}|${e.name||''}|${(e.date||'').slice(0,10)}`);
          filtered.forEach(e => byId.add(keyOf(e)));
          userEvents.forEach(e => { const k = keyOf(e); if (!byId.has(k)) { filtered.push(e); byId.add(k); } });
        }
      } catch {}
      // Unified threshold against the same combined score used for display
      if (minVibe > 0) {
        filtered = filtered.filter(e => {
          const shown = Number.isFinite(e?.personalizedScore)
            ? e.personalizedScore
            : (Number.isFinite(e?.matchScore)
                ? e.matchScore
                : computeFallbackScore(e, userPrefs));
          return (shown || 0) >= minVibe;
        });
      }
      // Map legacy matchScore and sort
      filtered = filtered
        .map(e => ({
          ...e,
          matchScore: Number.isFinite(e.personalizedScore)
            ? e.personalizedScore
            : (Number.isFinite(e.matchScore) ? e.matchScore : computeFallbackScore(e, userPrefs))
        }))
        .sort((a, b) => (b.personalizedScore || 0) - (a.personalizedScore || 0));

      // Dynamic cap to 'max' events by raising threshold if needed
      const maxEvents = parseInt(max) || 50;
      if (filtered.length > maxEvents) {
        let lo = 0, hi = 100, threshold = minVibe;
        for (let i = 0; i < 8; i++) {
          const mid = Math.round((lo + hi) / 2);
          const cnt = filtered.filter(e => (e.personalizedScore || 0) >= mid).length;
          if (cnt >= maxEvents) { lo = mid; threshold = mid; } else { hi = mid - 1; }
        }
        filtered = filtered.filter(e => (e.personalizedScore || 0) >= threshold).slice(0, maxEvents);
      }

      // Build lightweight classification stats & user profile (needed by dashboard even when enhancement disabled)
      const classificationStats = {
        total: filtered.length,
        edm: filtered.filter(e => e.classification?.isEDM).length,
        nonEdm: filtered.filter(e => e.classification && !e.classification.isEDM && e.classification.hasNonEDMGenre).length,
        unknown: filtered.filter(e => e.classification && !e.classification.isEDM && !e.classification.hasNonEDMGenre).length,
      };

      // Local lightweight user profile builder (avoid duplication)
      const buildUserProfile = (events) => {
        const genreCounts = new Map();
        const artistCounts = new Map();
        events.forEach(e => {
          (Array.isArray(e.normalizedGenres) ? e.normalizedGenres : []).forEach(g => {
            genreCounts.set(g, (genreCounts.get(g) || 0) + 1);
          });
          (Array.isArray(e.artists) ? e.artists : []).forEach(a => {
            const name = String(typeof a === 'object' ? (a?.name || '') : a).trim();
            if (name) artistCounts.set(name, (artistCounts.get(name) || 0) + 1);
          });
        });
        const totalGenres = Array.from(genreCounts.values()).reduce((a,b)=>a+b,1);
        const topGenres = Array.from(genreCounts.entries())
          .sort((a,b)=>b[1]-a[1])
          .slice(0,5)
          .map(([label,count]) => ({ label, pct: Math.round((count/totalGenres)*100) }));
        const topArtists = Array.from(artistCounts.entries())
          .sort((a,b)=>b[1]-a[1])
          .slice(0,5)
          .map(([name,count]) => ({ name, count }));
        // Seasonal aggregate
        const agg = { spring:0, summer:0, autumn:0, winter:0 };
        events.forEach(e => {
          const sv = e.seasonalVibes || { spring:0, summer:0, autumn:0, winter:0 };
            agg.spring += sv.spring||0; agg.summer += sv.summer||0; agg.autumn += sv.autumn||0; agg.winter += sv.winter||0;
        });
        const seasonTotal = agg.spring+agg.summer+agg.autumn+agg.winter || 1;
        const seasonalProfile = {
          spring: Math.round((agg.spring/seasonTotal)*100),
          summer: Math.round((agg.summer/seasonTotal)*100),
          autumn: Math.round((agg.autumn/seasonTotal)*100),
          winter: Math.round((agg.winter/seasonTotal)*100)
        };
  return { topGenres, topArtists, seasonalProfile };
      };

  return res.status(200).json({
  events: filtered.sort((a,b)=>(b.personalizedScore||0)-(a.personalizedScore||0)),
        enhanced: false,
        message: background === 'true' ? 'Background mode - enhancement skipped' : 'Music API enhancement disabled',
        totalEvents: baseEvents.length,
        city,
        classificationStats,
        userProfile: buildUserProfile(filtered),
  userSoundProfile: userSound || null,
  edmFocusApplied,
  vibeFilterApplied: Boolean(minVibe > 0),
        timestamp: new Date().toISOString()
      });
    }

  // Get user preferences (would typically come from user profile)
  const userPreferences = await musicApiService.getUserMusicPreferences(userId).catch(() => userPrefs);

    // Enhance events with music API data (process top events first)
  const enhancedEvents = [];
  const maxEventsToEnhance = 10; // Limit to avoid rate limits and timeouts
    
  // Sort by existing or derived score to enhance the most promising events first
  const sortedEvents = withScores
      .sort((a, b) => (b.personalizedScore || 0) - (a.personalizedScore || 0))
      .slice(0, maxEventsToEnhance);

    for (const event of sortedEvents) {
      try {
        console.log(`🎵 Enhancing event: "${event.name}"`);
        
        const enhancement = await musicApiService.analyzeEventWithMusicApis(event, userPreferences);
        
        // Merge enhancement data with original event
        // Recompute classification/caps and clamp enhanced score to safety caps
        const postDetails = computeFallbackScoreDetailed(event, userPreferences || userPrefs || {});
        const cappedEnhanced = Math.min(
          Number(enhancement.enhancedScore) || (event.personalizedScore || 0),
          Number(postDetails.hardCap) || (Number(enhancement.enhancedScore) || (event.personalizedScore || 0))
        );

        const enhancedEvent = {
          ...event,
          originalScore: event.personalizedScore || 0,
          personalizedScore: cappedEnhanced,
          // Refresh derived fields when we have richer music data
          normalizedGenres: deriveNormalizedGenres({ ...event, musicApiData: { dominantGenres: enhancement.combinedInsights.dominantGenres } }),
          seasonalVibes: deriveSeasonalVibes(event),
          soundProfile: deriveSoundProfile({ ...event, musicApiData: { audioProfile: enhancement.combinedInsights.audioProfile } }),
          musicApiData: {
            confidence: enhancement.confidence,
            artistsAnalyzed: enhancement.artistsAnalyzed,
            dominantGenres: enhancement.combinedInsights.dominantGenres,
            audioProfile: enhancement.combinedInsights.audioProfile,
            popularityTier: enhancement.combinedInsights.popularityTier,
            recommendations: enhancement.recommendations,
            scoreBoosts: enhancement.scoreBoosts || [],
            totalBoost: enhancement.totalBoost || 0,
            processingTime: enhancement.processingTime
          },
          // Ensure classification and caps reflect latest rules post enhancement
          classification: postDetails.classification,
          scoreBreakdown: postDetails.breakdown,
          hardCap: postDetails.hardCap,
          enhanced: true
        };

        enhancedEvents.push(enhancedEvent);

        // Add small delay to respect API rate limits
        await new Promise(resolve => setTimeout(resolve, 300));

      } catch (error) {
        console.error(`❌ Failed to enhance event "${event.name}":`, error.message);
        
        // Include original event if enhancement fails
        enhancedEvents.push({
          ...event,
          enhanced: false,
          enhancementError: error.message
        });
      }
    }

    // Add remaining unenhanced events
  const remainingEvents = withScores.slice(maxEventsToEnhance).map(event => ({
      ...event,
      enhanced: false,
      reason: 'Rate limit - not enhanced'
    }));

    let allEvents = [...enhancedEvents, ...remainingEvents];

    // QA-only: optionally inject a couple of EDMTrain sample events if none exist
    const qaEdmtrainSamples = String(req.query.qaEdmtrainSamples || 'false').toLowerCase() === 'true';
    const hasEdmtrain = allEvents.some(e => String(e.source || e.provider || '').toLowerCase().includes('edmtrain'));
    if (qaEdmtrainSamples && !hasEdmtrain) {
      const now = new Date();
      const addDays = (d) => new Date(now.getTime() + d*24*60*60*1000).toISOString();
      const samples = [
        {
          _id: 'edmtrain-sample-1',
          name: 'Armin van Buuren',
          venue: { name: 'Rebel', city: city },
          displayVenue: 'Rebel',
          city,
          date: addDays(10),
          source: 'edmtrain_sample',
          url: 'https://edmtrain.com/toronto/armin-van-buuren-12345',
          genres: ['Trance','Progressive'],
          artists: ['Armin van Buuren'],
          personalizedScore: 82,
          classification: { provider: 'edmtrain_sample', genres: ['Trance','Progressive'], hasMusicHint: true, hasNonMusic: false, knownMusicProvider: true, hasEDMGenre: true, hasNonEDMGenre: false, isEDM: true },
          seasonalVibes: deriveSeasonalVibes({ date: addDays(10) }),
          normalizedGenres: ['trance','progressive'],
          soundProfile: deriveSoundProfile({ genres: ['Trance','Progressive'], name: 'Armin van Buuren' }),
          scoreBreakdown: [['base',35],['music-signal',20],['genres',6],['artists',4],['timing-8-30d',4]],
          hardCap: 96
        }
      ];
      allEvents = [...samples, ...allEvents];
    }

    // Build a normalized user profile for UI cards (Top 5 chart, Seasonal, Sound)
  function normalizeUserProfile(profile, events) {
      const out = { ...profile };

      // Top genres from profile or aggregate from events
      if (!Array.isArray(out.topGenres) || out.topGenres.length === 0) {
        const counts = new Map();
        (events || []).forEach(e => {
          const gs = (e.musicApiData?.dominantGenres && Array.isArray(e.musicApiData.dominantGenres))
            ? e.musicApiData.dominantGenres
            : (Array.isArray(e.genres) ? e.genres : []);
          gs.forEach(g => {
            const key = String(g).toLowerCase();
            counts.set(key, (counts.get(key) || 0) + 1);
          });
        });
        const total = Array.from(counts.values()).reduce((a,b) => a+b, 0) || 1;
        out.topGenres = Array.from(counts.entries())
          .sort((a,b) => b[1]-a[1])
          .slice(0,5)
          .map(([label, count]) => ({ label, pct: Math.round((count/total)*100) }));
      }

      // Seasonal profile normalization: prefer profile, else aggregate from events, else current-season default
      if (!out.seasonalProfile) {
        if (out.seasonalPreferences) {
          out.seasonalProfile = out.seasonalPreferences;
        } else {
          const agg = { spring: 0, summer: 0, autumn: 0, winter: 0 };
          let seen = 0;
          (events || []).forEach(e => {
            const sv = (e && e.seasonalVibes && typeof e.seasonalVibes === 'object') ? e.seasonalVibes : deriveSeasonalVibes(e);
            if (sv) {
              agg.spring += Number(sv.spring || 0);
              agg.summer += Number(sv.summer || 0);
              agg.autumn += Number(sv.autumn || 0);
              agg.winter += Number(sv.winter || 0);
              seen += 1;
            }
          });
          const total = agg.spring + agg.summer + agg.autumn + agg.winter;
          if (total > 0) {
            out.seasonalProfile = {
              spring: Math.round((agg.spring / total) * 100),
              summer: Math.round((agg.summer / total) * 100),
              autumn: Math.round((agg.autumn / total) * 100),
              winter: Math.round((agg.winter / total) * 100)
            };
          } else {
            // Fallback: current month -> 100 to that season
            const m = (new Date()).getUTCMonth() + 1;
            out.seasonalProfile = { spring: 0, summer: 0, autumn: 0, winter: 0 };
            if (m >= 3 && m <= 5) out.seasonalProfile.spring = 100;
            else if (m >= 6 && m <= 8) out.seasonalProfile.summer = 100;
            else if (m >= 9 && m <= 11) out.seasonalProfile.autumn = 100;
            else out.seasonalProfile.winter = 100;
          }
        }
      }

      // Sound characteristics: average from enhanced events if missing
      if (!out.audioProfile) {
        const feats = ['valence','acousticness','energy','danceability'];
        const acc = { count: 0 };
        allEvents.forEach(e => {
          const ap = e.musicApiData?.audioProfile;
          if (ap) {
            acc.count += 1;
            feats.forEach(k => {
              const v = Number(ap[k]);
              if (Number.isFinite(v)) acc[k] = (acc[k] || 0) + v;
            });
          }
        });
        if (acc.count > 0) {
          out.audioProfile = {};
          ['valence','acousticness','energy','danceability'].forEach(k => {
            if (acc[k] != null) out.audioProfile[k] = acc[k] / acc.count;
          });
        }
      }

      // Top artists aggregated from events if missing
      if (!Array.isArray(out.topArtists) || out.topArtists.length === 0) {
        const counts = new Map();
        (events || []).forEach(e => {
          (Array.isArray(e.artists) ? e.artists : []).forEach(a => {
            const name = String(typeof a === 'object' ? (a?.name || '') : a).trim();
            if (name) counts.set(name, (counts.get(name) || 0) + 1);
          });
        });
        out.topArtists = Array.from(counts.entries())
          .sort((a,b)=>b[1]-a[1])
          .slice(0,5)
          .map(([name,count]) => ({ name, count }));
      }

      return out;
    }

    // Optional: apply vibeMatch threshold filtering if requested
    const minVibe = parseInt(vibeMatch) || 0;
    let filtered = allEvents;
    // Optional EDM focus: if enabled and we have enough EDM events, filter out low-scoring non-EDM
    let edmFocusApplied = false;
    if (parseBool(edmFocus, true)) {
      const gated = filtered.filter(e => e.classification?.isEDM === true);
      if (gated.length >= 5) {
        filtered = gated;
        edmFocusApplied = true;
      } else {
        console.log(`ℹ️ [enhanced] EDM-only gating would leave ${gated.length} events (<5); skipping gating to preserve results.`);
      }
    }
    // Always include recent user-approved submissions (source: 'user') so they appear in main feed
    try {
      const userEvents = allEvents
        .filter(e => String(e?.source || e?.provider || '').toLowerCase() === 'user')
        .sort((a,b) => (b.personalizedScore||0) - (a.personalizedScore||0))
        .slice(0, 5);
      if (userEvents.length) {
        const byId = new Set();
        const keyOf = (e) => String(e?._id || e.id || e.eventKey || `${e.source||''}|${e.name||''}|${(e.date||'').slice(0,10)}`);
        filtered.forEach(e => byId.add(keyOf(e)));
        userEvents.forEach(e => { const k = keyOf(e); if (!byId.has(k)) { filtered.push(e); byId.add(k); } });
      }
    } catch {}
    if (minVibe > 0 && userSound) {
      filtered = filtered.filter(e => (e.vibeMatch || 0) >= minVibe);
    }

    // Ensure legacy consumers can use matchScore
    filtered = filtered.map(e => ({
      ...e,
      matchScore: Number.isFinite(e.personalizedScore) ? e.personalizedScore : (Number.isFinite(e.matchScore) ? e.matchScore : computeFallbackScore(e, userPrefs))
    }));

    // Re-sort by final scores
    filtered.sort((a, b) => (b.personalizedScore || 0) - (a.personalizedScore || 0));

    // Dynamic cap to 'max' events by raising threshold if needed
    const maxEvents = parseInt(max) || 50;
    if (filtered.length > maxEvents) {
      let lo = 0, hi = 100, threshold = minVibe;
      for (let i = 0; i < 8; i++) {
        const mid = Math.round((lo + hi) / 2);
        const cnt = filtered.filter(e => (e.personalizedScore || 0) >= mid).length;
        if (cnt >= maxEvents) { lo = mid; threshold = mid; } else { hi = mid - 1; }
      }
      filtered = filtered.filter(e => (e.personalizedScore || 0) >= threshold).slice(0, maxEvents);
    }

  const response = {
      events: filtered,
      enhanced: true,
      enhancementStats: {
        totalEvents: baseEvents.length,
        enhancedEvents: enhancedEvents.length,
        failedEnhancements: enhancedEvents.filter(e => e.enhancementError).length,
        averageBoost: enhancedEvents.reduce((sum, e) => 
          sum + (e.musicApiData?.totalBoost || 0), 0) / Math.max(enhancedEvents.length, 1)
      },
      userPreferences,
      userProfile: normalizeUserProfile(userPreferences, allEvents),
      userSoundProfile: userSound || null,
      classificationStats: {
        total: allEvents.length,
        edm: allEvents.filter(e => e.classification?.isEDM).length,
        nonEdm: allEvents.filter(e => e.classification && !e.classification.isEDM && e.classification.hasNonEDMGenre).length,
        unknown: allEvents.filter(e => e.classification && !e.classification.isEDM && !e.classification.hasNonEDMGenre).length,
      },
  edmFocusApplied,
  vibeFilterApplied: Boolean(minVibe > 0 && userSound),
  timestamp: new Date().toISOString()
    };

    console.log(`✅ Enhanced events API complete: ${enhancedEvents.length}/${baseEvents.length} events enhanced`);
    console.log(`📊 Average score boost: +${response.enhancementStats.averageBoost.toFixed(1)} points`);

    res.status(200).json(response);

  } catch (error) {
    console.error('❌ Enhanced events API error:', error.message);
    res.status(500).json({
      error: 'Enhanced events API failed',
      message: error.message,
      enhanced: false,
      timestamp: new Date().toISOString()
    });
  }
}

// Utility function to check API key configuration
export function checkMusicApiConfiguration() {
  const config = {
    spotify: {
      configured: !!(process.env.SPOTIFY_CLIENT_ID && process.env.SPOTIFY_CLIENT_SECRET),
      clientId: process.env.SPOTIFY_CLIENT_ID ? 'Set' : 'Missing',
      clientSecret: process.env.SPOTIFY_CLIENT_SECRET ? 'Set' : 'Missing'
    },
    appleMusic: {
      configured: !!process.env.APPLE_MUSIC_API_KEY,
      apiKey: process.env.APPLE_MUSIC_API_KEY ? 'Set' : 'Missing'
    }
  };

  console.log('🎵 Music API Configuration Check:');
  console.log('   Spotify:', config.spotify.configured ? '✅ Configured' : '❌ Not configured');
  console.log('   Apple Music:', config.appleMusic.configured ? '✅ Configured' : '❌ Not configured');

  return config;
}
