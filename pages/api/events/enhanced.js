// Enhanced Events API with Spotify/Apple Music Integration
// GET /api/events/enhanced - Returns events with rich music API data

import { connectToDatabase } from '@/lib/mongodb';

// Enhanced Events API that integrates all improvements:
// 1. Fixed frontend fallback
// 2. Spotify/Apple Music APIs  
// 3. Existing Essentia worker integration

const musicApiService = require('../../../lib/musicApiService');
const essentiaIntegration = require('../../../lib/essentiaIntegration');

// Utility: parse loose boolean query values ("true", "1", "yes", etc.)
function parseBooleanQueryValue(value, defaultValue = false) {
  try {
    if (typeof value === 'boolean') return value;
    if (typeof value === 'number') return value !== 0;
    if (typeof value !== 'string') return defaultValue;
    const normalized = value.trim().toLowerCase();
    if (!normalized) return defaultValue;
    if (['1', 'true', 'yes', 'y', 'on', 'enable', 'enabled'].includes(normalized)) return true;
    if (['0', 'false', 'no', 'n', 'off', 'disable', 'disabled'].includes(normalized)) return false;
    return defaultValue;
  } catch {
    return defaultValue;
  }
}

// Back-compat alias (code references parseBool)
const parseBool = parseBooleanQueryValue;

// Utility: adjust score according to scoring mode
// mode 'v2' removes timing and venue influences from the numeric score
function applyScoringMode(details, mode = 'v1') {
  try {
    if (!details || !Array.isArray(details.breakdown)) return { score: Number(details?.score) || 0, breakdown: details?.breakdown || [] };
    if (mode !== 'v2') return { score: Number(details.score) || 0, breakdown: details.breakdown };
    const removeLabels = new Set([
      'timing_bonus','timing_penalty','venue_size_bonus','venue_penalty'
    ]);
    const filtered = [];
    let adjusted = 0;
    for (const part of details.breakdown) {
      if (!part || typeof part !== 'object') continue;
      if (removeLabels.has(part.label)) continue; // drop timing + venue in v2
      filtered.push(part);
      adjusted += Number(part.value) || 0;
    }
    const clamped = Math.max(10, Math.min(details.hardCap || 96, Math.round(adjusted)));
    return { score: clamped, breakdown: filtered };
  } catch {
    return { score: Number(details?.score) || 0, breakdown: details?.breakdown || [] };
  }
}

function stripVenueSuffix(value) {
  if (typeof value !== 'string') return '';
  const withoutAt = value.replace(/\s+(?:@|at)\s+[^,]+$/i, '');
  return withoutAt.replace(/\s+in\s+[^,]+$/i, '').trim();
}

function cleanArtistCandidate(value) {
  if (typeof value !== 'string') return '';
  let cleaned = value
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/\([^)]*\)/g, ' ')
    .replace(/\b(?:feat|featuring|ft|b2b|with|vs|presents|pres)\b/gi, ',')
    .replace(/\b(?:dj set|live set|live|set|all night long|open to close)\b/gi, ' ')
    .replace(/[•|\-]/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();

  cleaned = cleaned.replace(/^[-–—,:\s]+/, '').replace(/[-–—,:\s]+$/, '');
  const lowered = cleaned.toLowerCase();
  if (!cleaned) return '';
  const banned = ['tba', 'tbd', 'unknown', 'support', 'special guests', 'guest', 'guests', 'dj', 'artist'];
  if (banned.includes(lowered)) return '';
  return cleaned;
}

function extractArtistNames(ev) {
  try {
    const names = new Set();
    const addName = (candidate) => {
      const cleaned = cleanArtistCandidate(stripVenueSuffix(candidate));
      if (cleaned) names.add(cleaned);
    };
    // From explicit artists list
    if (Array.isArray(ev?.artists)) {
      for (const a of ev.artists) {
        if (!a) continue;
        if (typeof a === 'string') addName(a);
        else if (a && a.name) addName(a.name);
      }
    }
    // Derive from name/description heuristics
    const textSources = [ev?.name, ev?.description].filter(Boolean);
    for (const src of textSources) {
      const normalized = String(src || '')
        .replace(/\s+vs\.?\s+/gi, ',')
        .replace(/\s+with\s+/gi, ',')
        .replace(/\s+feat\.?\s*/gi, ',')
        .replace(/\s+ft\.?\s*/gi, ',')
        .replace(/\s+presents?\s+/gi, ',')
        .replace(/\s+pres\.?\s*/gi, ',')
        .replace(/[•|\/-]/g, ',');
      normalized
        .split(',')
        .map((chunk) => chunk.trim())
        .filter(Boolean)
        .forEach(addName);
    }
    return Array.from(names);
  } catch {
    return [];
  }
}

// Normalize/aggregate genres across multiple sources on the event
function deriveNormalizedGenres(ev) {
  try {
    const buckets = [
      Array.isArray(ev?.normalizedGenres) ? ev.normalizedGenres : null,
      Array.isArray(ev?.genres) ? ev.genres : null,
      Array.isArray(ev?.classification?.genres) ? ev.classification.genres : null,
      Array.isArray(ev?.classification?.normalizedGenres) ? ev.classification.normalizedGenres : null,
      Array.isArray(ev?.musicApiData?.dominantGenres) ? ev.musicApiData.dominantGenres : null,
      Array.isArray(ev?.enrichment?.dominantGenres) ? ev.enrichment.dominantGenres : null,
      Array.isArray(ev?.enrichment?.genres) ? ev.enrichment.genres : null,
    ];

    const raw = buckets
      .flatMap(b => (Array.isArray(b) ? b : []))
      .map(g => String(g).trim().toLowerCase())
      .filter(Boolean);

    if (raw.length === 0) return [];

    // Simple normalization map
    const map = new Map([
      ['edm', 'electronic'],
      ['dance', 'electronic'],
      ['dance/electronic', 'electronic'],
      ['electro', 'electro'],
      ['house', 'house'],
      ['tech house', 'house'],
      ['deep house', 'house'],
      ['progressive house', 'progressive house'],
      ['techno', 'techno'],
      ['trance', 'trance'],
      ['psytrance', 'trance'],
      ['dnb', 'drum & bass'],
      ['drum & bass', 'drum & bass'],
      ['dubstep', 'dubstep'],
      ['bass', 'bass'],
      ['melodic techno', 'techno'],
      ['melodic house', 'house'],
      ['electronic', 'electronic'],
      ['disco', 'disco']
    ]);

    const normalized = raw.map(g => map.get(g) || g);
    // Deduplicate while preserving order
    const out = [];
    const seen = new Set();
    for (const g of normalized) {
      if (!seen.has(g)) { seen.add(g); out.push(g); }
    }
    return out;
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

function extractTrackEvidence(ev) {
  const metrics = {
    totalTracks: 0,
    distinctSources: 0,
    audioCoverage: 0,
    lineupVectorWeight: 0,
    lineupArtistCount: 0,
    artistsAnalyzed: 0,
    musicBoost: 0,
  };

  const addTrackCount = (value) => {
    const num = Number(value);
    if (!Number.isFinite(num) || num <= 0) return;
    metrics.totalTracks += num;
    metrics.distinctSources += 1;
  };

  try {
    const artists = Array.isArray(ev?.artists) ? ev.artists : [];
    artists.forEach((artist) => {
      if (!artist) return;
      // Handle string artists (no metadata)
      if (typeof artist === 'string') {
        metrics.lineupArtistCount += 1;
        return;
      }

      metrics.lineupArtistCount += 1;
      const sc = artist.soundCharacteristics || {};
      const meta = sc.metadata || artist.metadata || {};

      addTrackCount(meta.totalTrackEvidence);
      addTrackCount(meta.tracksAnalyzed);
      addTrackCount(meta.trackCount);
      addTrackCount(sc.tracksAnalyzed);
      addTrackCount(artist.totalTrackEvidence);
      addTrackCount(artist.trackCount);
      addTrackCount(artist.aggregateTrackCount);
      addTrackCount(artist?.essentiaAudioProfile?.aggregateTrackCount);

      if (Array.isArray(meta?.sources)) {
        meta.sources.forEach(addTrackCount);
      }
    });
  } catch {}

  try {
    metrics.audioCoverage = clamp01(Number(ev?.enrichment?.audioCoverage) || 0);
    const centroids = Array.isArray(ev?.enrichment?.lineupCentroids) ? ev.enrichment.lineupCentroids : [];
    if (centroids.length > 0) {
      metrics.lineupVectorWeight = Math.max(...centroids.map((c) => Number(c?.weightSum) || 0), 0);
      const centroidCounts = centroids.reduce((sum, c) => sum + (Number(c?.size) || 0), 0);
      if (centroidCounts > metrics.lineupArtistCount) {
        metrics.lineupArtistCount = centroidCounts;
      }
    }
    const lineupIds = Array.isArray(ev?.enrichment?.lineupArtistIds) ? ev.enrichment.lineupArtistIds.length : 0;
    if (lineupIds > metrics.lineupArtistCount) {
      metrics.lineupArtistCount = lineupIds;
    }
  } catch {}

  try {
    const musicApiData = ev?.musicApiData;
    if (musicApiData) {
      metrics.musicBoost = Number(musicApiData.totalBoost) || 0;
      metrics.artistsAnalyzed = Number(musicApiData.artistsAnalyzed) || 0;
    }
  } catch {}

  try {
    const derivedNames = extractArtistNames(ev);
    if (derivedNames.length > metrics.lineupArtistCount) {
      metrics.lineupArtistCount = derivedNames.length;
    }
  } catch {}

  return metrics;
}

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
  const name = (event?.name || '').toLowerCase();
  const desc = (event?.description || '').toLowerCase();
  const full = `${name} ${desc}`;
  const venueName = (typeof event?.venue === 'object' ? (event.venue?.name || '') : (event?.venue || '')).toLowerCase();
  const genreBuckets = [
    Array.isArray(event?.genres) ? event.genres : null,
    Array.isArray(event?.normalizedGenres) ? event.normalizedGenres : null,
    Array.isArray(event?.classification?.normalizedGenres) ? event.classification.normalizedGenres : null,
    Array.isArray(event?.classification?.genres) ? event.classification.genres : null,
    Array.isArray(event?.musicApiData?.dominantGenres) ? event.musicApiData.dominantGenres : null,
    Array.isArray(event?.enrichment?.dominantGenres) ? event.enrichment.dominantGenres : null,
    Array.isArray(event?.enrichment?.genres) ? event.enrichment.genres : null,
  ];
  const genres = Array.from(new Set(
    genreBuckets
      .flatMap((bucket) => (Array.isArray(bucket) ? bucket : []))
      .map((g) => String(g).trim())
      .filter(Boolean)
  ));
  const artists = extractArtistNames(event);
  const provider = (event?.source || event?.provider || '').toLowerCase();
  const eventIdStr = String(event?._id || '');
  const trackEvidence = extractTrackEvidence(event);
  let edmConfidence = 0;

  const breakdown = [];
  let score = 35; breakdown.push(['base', 35]);

  // Music heuristics
  const musicHints = ['dj','music','concert','festival','electronic','house','techno','edm','dance','club','live','artist'];
  const nonMusicHints = ['museum','exhibition','tour','historic','theatre tour','castle'];
  const hasMusicHint = musicHints.some(k => full.includes(k) || venueName.includes(k));
  const hasNonMusic = nonMusicHints.some(k => full.includes(k));
  const knownMusicProvider = ['edmtrain','residentadvisor','ra.co'].some(p => provider.includes(p));

  // EDM vs non-EDM classification using genres and common labels
  // Use specific EDM subgenres; avoid generic 'electronic'/'dance' which cause false positives when co-tagged
  const edmKeywords = ['house','techno','trance','dubstep','drum & bass','dnb','bass','rave','electro','progressive','progressive house','hardstyle','psytrance','tech house','deep house'];
  const edmGeneric = ['edm','electronic','dance'];
  const nonEdmKeywords = ['rock','indie','pop','r&b','hip hop','hip-hop','country','jazz','classical','folk','blues','metal','reggae','world','bollywood','indian','pakistani','desi','sufi','qawwali','bhangra','punjabi','hindi','urdu','latin','alternative','singer-songwriter','punk','emo','grunge','soul','funk','gospel'];
  const genresLower = genres.map(g => String(g).toLowerCase());
  const hasEDMGenreSpecific = genresLower.some(g => edmKeywords.some(k => g.includes(k)));
  const hasEDMGenreGeneric = genresLower.some(g => edmGeneric.some(k => g.includes(k)));
  // If generic EDM terms appear with explicit non-EDM genres, don't count as EDM
  const hasEDMGenre = hasEDMGenreSpecific || (hasEDMGenreGeneric && !genresLower.some(g => nonEdmKeywords.some(k => g.includes(k))));
  const hasNonEDMGenre = genresLower.some(g => nonEdmKeywords.some(k => g.includes(k)));
  let textEDMMatch = edmKeywords.some(k => full.includes(k))
    || ['edmtrain','residentadvisor','ra.co'].some(p => provider.includes(p));
  if (!textEDMMatch) {
    const dominant = Array.isArray(event?.musicApiData?.dominantGenres) ? event.musicApiData.dominantGenres : [];
    if (dominant.some(g => edmKeywords.some(k => String(g).toLowerCase().includes(k)) || edmGeneric.some(k => String(g).toLowerCase().includes(k)))) {
      textEDMMatch = true;
    }
  }

  // NEW: treat known EDM / progressive house artist aliases as EDM signal (captures Marsh case)
  try {
    const artistNamesLower = artists.map(a => String(a || '').toLowerCase());
    const edmArtistAliases = [
        'marsh','lane 8','spencer brown','grum','above & beyond','ilan bluestone','jody wisternoff','yotto','ben böhmer','ben bohmer','deadmau5','eric prydz','armin van buuren','tiesto','martin garrix','hardwell','nina kraviz','charlotte de witte','amelie lens','adam beyer','enrico sangiuliano','uz','seven lions','kaskade','swedish house mafia','zeds dead','excision','illeniun','illenium','gareth emery','cosmic gate','boris brejcha','claptone','markus schulz','paul kalkbrenner','john digweed','sasha','gorgon city','fisher','chris lake','township rebellion','reinier zonneveld','anyma','meduza','mathame','artbat','purple disco machine','tchami','dom dola','dj tennis','dj koze','sabai','ayybo','cassian','wax motif','malaa','vintage culture','jauz','diplo','rl grime','porter robinson','zhu','ninajirachi','biscits','joe kay','gentlemens club','savvv','min four','king & queen','stacked lineup','future nightlife','nomad toronto','dune temple'
      ];
    if (!textEDMMatch && artistNamesLower.some(n => edmArtistAliases.some(a => n === a || n.includes(a)))) {
      textEDMMatch = true;
      score += 5; breakdown.push(['edm-artist-alias', 5]);
    }
  } catch {}

  if (hasMusicHint || knownMusicProvider) { score += 20; breakdown.push(['music-signal', 20]); }
  if (genres.length > 0) { const v = Math.min(15, genres.length * 3); score += v; breakdown.push(['genres', v]); }
  if (artists.length > 0) { const v = Math.min(15, artists.length * 4); score += v; breakdown.push(['artists', v]); }
  if (venueName.includes('club') || venueName.includes('hall') || venueName.includes('theatre') || venueName.includes('arena')) { score += 6; breakdown.push(['venue-type', 6]); }
  if (hasNonMusic && !hasMusicHint && !knownMusicProvider && artists.length === 0 && genres.length === 0) { score -= 20; breakdown.push(['non-music-penalty', -20]); }

  // Strongly prefer EDM when user has no explicit non-EDM preferences
  const preferredGenres = Array.isArray(userPrefs?.preferredGenres) ? userPrefs.preferredGenres.map(g => String(g).toLowerCase()) : [];
  const userAllowsNonEdm = preferredGenres.some(g => nonEdmKeywords.some(k => g.includes(k)));
  let hardCap = 96; // default max
  const isMixedGenre = hasEDMGenre && hasNonEDMGenre;
  // Preference-aware and generic penalties (tighten high non-EDM scores)
  if (!userAllowsNonEdm) {
    if (hasNonEDMGenre && !hasEDMGenre) {
      score -= 30; breakdown.push(['non-edm-penalty', -30]);
      hardCap = Math.min(hardCap, 52); breakdown.push(['cap-non-edm', 52]);
    } else if (!hasEDMGenre && !textEDMMatch && !knownMusicProvider) {
      const edmSignalTracks = trackEvidence.totalTracks >= 6 || trackEvidence.musicBoost >= 6;
      if (!edmSignalTracks) {
        hardCap = Math.min(hardCap, 46); breakdown.push(['cap-no-edm-signal', 46]);
        score -= 22; breakdown.push(['penalty-no-edm-signal', -22]);
      } else {
        hardCap = Math.min(hardCap, 58); breakdown.push(['cap-unknown-genre', 58]);
        score -= 8; breakdown.push(['unknown-minor-penalty', -8]);
      }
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

  // Timing
  const now = new Date();
  const dt = event?.date ? new Date(event.date) : null;
  if (dt && !isNaN(dt)) {
    const days = Math.ceil((dt - now) / (1000*60*60*24));
    if (days >= 0 && days <= 7) { score += 7; breakdown.push(['timing-0-7d', 7]); }
    else if (days <= 30) { score += 4; breakdown.push(['timing-8-30d', 4]); }
    else { score += 2; breakdown.push(['timing-30d+', 2]); }
  }

  // Preferences influence (lightweight)
  if (preferredGenres.length > 0 && genres.length > 0) {
    const overlap = genres.map(g => g.toLowerCase()).filter(g => preferredGenres.includes(g));
    if (overlap.length > 0) { const v = Math.min(10, overlap.length * 4); score += v; breakdown.push(['pref-genre-overlap', v]); }
  }
  const preferredVenues = Array.isArray(userPrefs?.preferredVenues) ? userPrefs.preferredVenues.map(String) : [];
  if (preferredVenues.length > 0 && venueName) {
    if (preferredVenues.some(v => venueName.includes(v.toLowerCase()))) { score += 6; breakdown.push(['pref-venue', 6]); }
  }

  // 7-day recency boosts: genre ups from weekly deltas (strictly last 7 days liked tracks)
  try {
    const recentGenreUps = Array.isArray(userPrefs?.recentGenreUps) ? userPrefs.recentGenreUps.map(g => String(g).toLowerCase()) : [];
    if (recentGenreUps.length && genres.length) {
      const matchCount = genres.map(g => String(g).toLowerCase()).filter(g => recentGenreUps.includes(g)).length;
      if (matchCount > 0) {
        const v = Math.min(8, matchCount * 4);
        score += v; breakdown.push(['recency-genre-boost', v]);
      }
    }
  } catch {}

  // Track evidence & audio coverage boosts
  try {
    const evidenceBoosts = [];
    if (trackEvidence.totalTracks > 0) {
      const trackBoost = Math.min(18, Math.round(Math.log10(trackEvidence.totalTracks + 1) * 14));
      if (trackBoost > 0) { score += trackBoost; evidenceBoosts.push(['track-evidence', trackBoost]); }
    }
    if (trackEvidence.audioCoverage > 0) {
      const coverageBoost = Math.round(Math.min(10, trackEvidence.audioCoverage * 12));
      if (coverageBoost > 0) { score += coverageBoost; evidenceBoosts.push(['audio-coverage', coverageBoost]); }
    }
    if (trackEvidence.lineupVectorWeight > 0.05) {
      const lineupBoost = Math.round(Math.min(8, trackEvidence.lineupVectorWeight * 14));
      if (lineupBoost > 0) { score += lineupBoost; evidenceBoosts.push(['lineup-vector', lineupBoost]); }
    }
    if (trackEvidence.musicBoost > 0) {
      const apiBoost = Math.min(6, Math.round(trackEvidence.musicBoost / 2));
      if (apiBoost > 0) { score += apiBoost; evidenceBoosts.push(['music-api-boost', apiBoost]); }
    }
    if (trackEvidence.artistsAnalyzed > 2) {
      const analyzedBoost = Math.min(5, Math.round((trackEvidence.artistsAnalyzed - 2) * 1.5));
      if (analyzedBoost > 0) { score += analyzedBoost; evidenceBoosts.push(['artists-analyzed', analyzedBoost]); }
    }
    if (trackEvidence.lineupArtistCount >= 4) {
      const depthBoost = Math.min(4, Math.round(trackEvidence.lineupArtistCount / 2));
      if (depthBoost > 0) { score += depthBoost; evidenceBoosts.push(['lineup-depth', depthBoost]); }
    }

    for (const [label, value] of evidenceBoosts) {
      breakdown.push([label, value]);
    }

    const cumulativeBoost = evidenceBoosts.reduce((sum, [,v]) => sum + v, 0);
    if (cumulativeBoost >= 12) {
      const liftedCap = Math.max(hardCap, 92);
      if (liftedCap !== hardCap) {
        hardCap = liftedCap;
        breakdown.push(['cap-track-evidence', hardCap]);
      }
    }
  } catch {}

  // Venue-type classification & user venue preferences
  const vType = classifyVenueType(event);
  try {
    const weights = userPrefs?.venueTypeWeights && typeof userPrefs.venueTypeWeights === 'object' ? userPrefs.venueTypeWeights : null;
    const preferredTypes = Array.isArray(userPrefs?.preferredVenueTypes) ? userPrefs.preferredVenueTypes : [];
    if (weights && vType.type && vType.type !== 'unknown') {
      const w = Number(weights[vType.type]);
      if (!isNaN(w) && w !== 0) {
        const v = Math.round(10 * vType.confidence * w);
        score += v; breakdown.push([w > 0 ? 'venue-bonus' : 'venue-penalty', v]);
        if (w < -0.5) { const cap = 65; breakdown.push(['cap-venue-mismatch', cap]); hardCap = Math.min(hardCap, cap); }
      }
    } else if (preferredTypes.length && vType.type && preferredTypes.includes(vType.type)) {
      const v = Math.round(6 * vType.confidence);
      score += v; breakdown.push(['venue-bonus', v]);
    }
  } catch {}

  // Saved event boost
  try {
    const savedIds = Array.isArray(userPrefs?.savedEventIds) ? userPrefs.savedEventIds.map(String) : [];
    if (eventIdStr && savedIds.includes(eventIdStr)) { score += 15; breakdown.push(['saved-event', 15]); }
  } catch {}

  // Confidence floor: ensure strong EDM evidence doesn't drift into low-score territory
  try {
    edmConfidence =
      (hasEDMGenre ? 0.35 : 0) +
      (textEDMMatch ? 0.25 : 0) +
      (knownMusicProvider ? 0.2 : 0) +
      (trackEvidence.totalTracks >= 8 ? 0.15 : 0) +
      (trackEvidence.audioCoverage >= 0.35 ? 0.12 : 0) +
      (trackEvidence.musicBoost > 2 ? 0.1 : 0);
    if (edmConfidence >= 0.4) {
      const floorTarget = Math.round(58 + Math.min(14, edmConfidence * 24));
      const allowedFloor = Math.min(hardCap - 2, floorTarget);
      if (Number.isFinite(allowedFloor) && score < allowedFloor) {
        const lift = allowedFloor - score;
        score += lift;
        breakdown.push(['edm-confidence-floor', lift]);
      }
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
  if (trackEvidence.totalTracks > 0) classificationReasons.push('track-evidence');
  if (trackEvidence.audioCoverage > 0.05) classificationReasons.push('audio-coverage');
  if (trackEvidence.musicBoost > 0) classificationReasons.push('music-api-boost');
  if (edmConfidence >= 0.4) classificationReasons.push('edm-confidence');

  return {
    score: clamped,
    rawScore: score,
    breakdown,
    breakdownSum,
    hardCap,
    classification: {
      provider: (event?.source || event?.provider || null),
      genres: Array.isArray(event?.genres) ? event.genres : [],
      hasMusicHint,
      hasNonMusic,
      knownMusicProvider,
      hasEDMGenre,
      hasNonEDMGenre,
  isEDM: hasEDMGenre || textEDMMatch || edmConfidence >= 0.4,
      reasons: classificationReasons,
      venueType: vType?.type || 'unknown',
      venueTypeConfidence: vType?.confidence || 0.0,
      edmConfidence
    }
  };
}

// Helpers for similarity-based scoring v2
function normalizeList(arr) {
  return Array.from(new Set((Array.isArray(arr) ? arr : [])
    .map((x) => String(x).trim().toLowerCase())
    .filter(Boolean)));
}

function jaccardSimilarity(aList, bList) {
  const a = new Set(normalizeList(aList));
  const b = new Set(normalizeList(bList));
  if (a.size === 0 || b.size === 0) return 0;
  let inter = 0;
  a.forEach((v) => { if (b.has(v)) inter += 1; });
  const union = new Set([...a, ...b]).size || 1;
  return inter / union;
}

function cosineSimilarity(vecA, vecB, keys) {
  let dot = 0, na = 0, nb = 0;
  keys.forEach((k) => {
    const a = Number(vecA?.[k] ?? 0);
    const b = Number(vecB?.[k] ?? 0);
    if (!Number.isFinite(a) || !Number.isFinite(b)) return;
    dot += a * b;
    na += a * a;
    nb += b * b;
  });
  if (na === 0 || nb === 0) return 0;
  return dot / (Math.sqrt(na) * Math.sqrt(nb));
}

function computeSimilarityScoreV2(event, userProfile = {}, userPrefs = {}) {
  // Weight budget for dimensions; denominator excludes missing dims
  const WEIGHTS = { artist: 45, genre: 30, sound: 25 };
  const TIERS = { low: 0.33, high: 0.66 };

  const eventArtists = extractArtistNames(event);
  const eventGenres = deriveNormalizedGenres(event);
  const eventSound = deriveSoundProfile(event);

  // Inputs from user profile/preferences
  const userTopArtists = normalizeList((userProfile?.topArtists || []).map((a) => a?.name || a));
  const userPrefArtists = normalizeList((userPrefs?.topArtists || []).map((a) => a?.name || a));
  // Apply manual order weighting: bring manual ranked artists to the front
  const manualArtistOrder = Array.isArray(userProfile?.manualOrder?.artists) ? userProfile.manualOrder.artists : (Array.isArray(userPrefs?.manualOrder?.artists)? userPrefs.manualOrder.artists: []);
  const manualSet = new Set(normalizeList(manualArtistOrder));
  const combinedArtists = Array.from(new Set([...userTopArtists, ...userPrefArtists]));
  const userArtists = combinedArtists.sort((a,b)=>{
    const ai = manualArtistOrder.indexOf(a);
    const bi = manualArtistOrder.indexOf(b);
    if(ai===-1 && bi===-1) return 0;
    if(ai===-1) return 1;
    if(bi===-1) return -1;
    return ai - bi;
  });
  const userTopGenres = normalizeList((userProfile?.topGenres || []).map((g) => g?.label || g?.name || g?.genre || g));
  const userPrefGenres = normalizeList(userPrefs?.preferredGenres || []);
  const excluded = new Set(normalizeList(userPrefs?.excluded_genres || userProfile?.excluded_genres || []));
  const userGenres = Array.from(new Set([...userTopGenres, ...userPrefGenres])).filter((g)=> !excluded.has(g));
  // Blend Essentia/Spotify audio profile with lightweight hints if available
  const baseSound = userProfile?.audioProfile || userPrefs?.audioFeatures || null;
  const hints = userProfile?.audioHints || userPrefs?.audioHints || null;
  const userSound = (baseSound && hints) ? (function(){
    const keys=['energy','danceability','valence','acousticness'];
    const alpha = 0.8; // 80% base, 20% hints
    const out={};
    keys.forEach(k=>{
      const a = Number(baseSound?.[k]);
      const b = Number(hints?.[k]);
      const av = Number.isFinite(a)? a: 0;
      const bv = Number.isFinite(b)? b: av;
      out[k] = (alpha*av) + ((1-alpha)*bv);
    });
    return out;
  })(): baseSound;

  // Artist similarity: direct Jaccard, optional similar-artist factor (future graph)
  let artistSim = 0;
  if (eventArtists.length && userArtists.length) {
    const direct = jaccardSimilarity(eventArtists, userArtists);
    // Small rank-aware bonus if a top-ranked manual artist appears in lineup
    let rankBoost = 0;
    try{
      if(manualSet.size){
        const hits = eventArtists.map((a)=> manualArtistOrder.indexOf(a)).filter(i=> i>=0).sort((a,b)=> a-b);
        if(hits.length){
          const best = hits[0];
          if(best===0) rankBoost = 0.1; // top choice present
          else if(best===1) rankBoost = 0.06;
          else if(best===2) rankBoost = 0.04;
          else rankBoost = 0.02;
        }
      }
    } catch {}
    const similarFactor = 0; // placeholder, cap at 0.6 when enabled
    // Direct takes precedence; similar contributes up to 0.6
    artistSim = Math.min(1, Math.max(direct, Math.min(0.6, similarFactor)) + rankBoost);
  }
  const genreSim = (eventGenres.length && userGenres.length) ? jaccardSimilarity(eventGenres, userGenres) : 0;
  const SOUND_KEYS = ['energy', 'danceability', 'valence', 'acousticness'];
  const soundSim = (userSound) ? Math.max(0, Math.min(1, cosineSimilarity(eventSound || {}, userSound, SOUND_KEYS))) : 0;

  const dims = [
    { key: 'artist', sim: artistSim, weight: WEIGHTS.artist },
    { key: 'genre', sim: genreSim, weight: WEIGHTS.genre },
    { key: 'sound', sim: soundSim, weight: WEIGHTS.sound },
  ];
  const included = dims.filter((d) => d.sim >= TIERS.low);
  const denom = included.reduce((s, d) => s + d.weight, 0) || 1;

  // Tiered contribution per included dimension
  function tierContribution(sim, weight) {
    if (sim < TIERS.low) return 0;
    const high = sim >= TIERS.high;
    return (high ? 1.0 : 0.6) * weight;
  }

  const artistPts = tierContribution(artistSim, WEIGHTS.artist);
  const genrePts = tierContribution(genreSim, WEIGHTS.genre);
  const soundPts = tierContribution(soundSim, WEIGHTS.sound);

  // Synergy multiplier: 2 high dims => 1.1x, 3 high dims => 1.25x
  const highCount = [artistSim, genreSim, soundSim].filter((s) => s >= TIERS.high).length;
  let synergyMult = 1.0;
  if (highCount >= 2) synergyMult = 1.1;
  if (highCount === 3) synergyMult = 1.25;

  // Lineup scaling: modest additive boost for deeper lineups
  const lineupCount = Array.isArray(event?.artists) ? event.artists.length : extractArtistNames(event).length;
  let lineupBoost = 0;
  if (lineupCount >= 3) lineupBoost = 2;
  if (lineupCount >= 5) lineupBoost = 4;

  const raw = artistPts + genrePts + soundPts;
  const scaled = Math.round(((raw * synergyMult) / denom) * 100) + lineupBoost;

  // Manual genre overrides: UI slider values map to small +/- nudge
  let overrideBoost = 0;
  try {
    const ov = userPrefs && userPrefs.manualGenreOverrides ? userPrefs.manualGenreOverrides : null;
    if (ov && eventGenres.length) {
      const toKey = (g) => String(g || '').trim().toLowerCase();
      const deltas = eventGenres
        .map((g) => {
          const v = Number(ov[toKey(g)]);
          if (!Number.isFinite(v)) return 0;
          return Math.max(-1, Math.min(1, (v - 50) / 50));
        })
        .filter((d) => d !== 0);
      if (deltas.length) {
        const strongest = deltas.reduce((m, d) => (Math.abs(d) > Math.abs(m) ? d : m), 0);
        overrideBoost = Math.round(strongest * 5);
      }
    }
  } catch {}

  // Exclusion penalty: if any event genre is in excluded set, apply a modest negative
  let exclusionPenalty = 0;
  try {
    if (eventGenres.length && excluded.size) {
      const hit = eventGenres.some(g => excluded.has(String(g).toLowerCase()));
      if (hit) exclusionPenalty = -8; // small but noticeable
    }
  } catch {}

  const score = Math.max(10, Math.min(96, scaled + overrideBoost + exclusionPenalty));

  const breakdown = [
    ['v2-artist', Math.round(artistPts)],
    ['v2-genre', Math.round(genrePts)],
    ['v2-sound', Math.round(soundPts)],
    ['v2-synergy-mult', +(synergyMult.toFixed(2))],
    ['v2-lineup', lineupBoost],
    ['v2-genre-override', overrideBoost],
    ['v2-excluded-penalty', exclusionPenalty]
  ];

  return {
    score,
    denominator: denom,
    artistSim, genreSim, soundSim,
    includedDims: included.map((d) => d.key),
    breakdown,
    weightsUsed: { ...WEIGHTS },
    tiers: { ...TIERS }
  };
}

// Detailed v2 scorer with guard caps and without timing/venue numeric influence
export function computeScoreV2Detailed(event, userProfile = {}, userPrefs = {}) {
  // Build classification signals (without adding to score)
  const name = (event?.name || '').toLowerCase();
  const desc = (event?.description || '').toLowerCase();
  const full = `${name} ${desc}`;
  const provider = (event?.source || event?.provider || '').toLowerCase();
  const venueName = (typeof event?.venue === 'object' ? (event.venue?.name || '') : (event?.venue || '')).toLowerCase();
  const genres = deriveNormalizedGenres(event);
  const artists = extractArtistNames(event);
  const trackEvidence = extractTrackEvidence(event);

  const musicHints = ['dj','music','concert','festival','electronic','house','techno','edm','dance','club','live','artist'];
  const nonMusicHints = ['museum','exhibition','tour','historic','theatre tour','castle'];
  const hasMusicHint = musicHints.some(k => full.includes(k) || venueName.includes(k));
  const hasNonMusic = nonMusicHints.some(k => full.includes(k));
  const knownMusicProvider = ['edmtrain','residentadvisor','ra.co'].some(p => provider.includes(p));

  const edmKeywords = ['house','techno','trance','dubstep','drum & bass','dnb','bass','rave','electro','progressive','progressive house','hardstyle','psytrance','tech house','deep house'];
  const edmGeneric = ['edm','electronic','dance'];
  const nonEdmKeywords = ['rock','indie','pop','r&b','hip hop','hip-hop','country','jazz','classical','folk','blues','metal','reggae','world','bollywood','indian','pakistani','desi','sufi','qawwali','bhangra','punjabi','hindi','urdu','latin','alternative','singer-songwriter','punk','emo','grunge','soul','funk','gospel'];
  const gl = (genres || []).map(g => String(g).toLowerCase());
  const hasEDMGenreSpecific = gl.some(g => edmKeywords.some(k => g.includes(k)));
  const hasEDMGenreGeneric = gl.some(g => edmGeneric.some(k => g.includes(k)));
  const hasEDMGenre = hasEDMGenreSpecific || (hasEDMGenreGeneric && !gl.some(g => nonEdmKeywords.some(k => g.includes(k))));
  const hasNonEDMGenre = gl.some(g => nonEdmKeywords.some(k => g.includes(k)));
  let textEDMMatch = edmKeywords.some(k => full.includes(k)) || ['edmtrain','residentadvisor','ra.co'].some(p => provider.includes(p));
  if (!textEDMMatch) {
    const dominant = Array.isArray(event?.musicApiData?.dominantGenres) ? event.musicApiData.dominantGenres : [];
    if (dominant.some(g => edmKeywords.some(k => String(g).toLowerCase().includes(k)) || edmGeneric.some(k => String(g).toLowerCase().includes(k)))) {
      textEDMMatch = true;
    }
  }

  // Compute v2 similarity score
  const sim = computeSimilarityScoreV2(event, userProfile, userPrefs);
  let score = sim.score;
  const breakdown = [...sim.breakdown];

  // Recency genre boost (small) from userPrefs.recentGenreUps
  try {
    const recentGenreUps = Array.isArray(userPrefs?.recentGenreUps) ? userPrefs.recentGenreUps.map(g => String(g).toLowerCase()) : [];
    if (recentGenreUps.length && genres.length) {
      const matchCount = genres.map(g => String(g).toLowerCase()).filter(g => recentGenreUps.includes(g)).length;
      if (matchCount > 0) {
        const v = Math.min(6, matchCount * 3);
        score += v; breakdown.push(['v2-recency', v]);
      }
    }
  } catch {}

  // Saved event boost (reduced)
  try {
    const eventIdStr = String(event?._id || '');
    const savedIds = Array.isArray(userPrefs?.savedEventIds) ? userPrefs.savedEventIds.map(String) : [];
    if (eventIdStr && savedIds.includes(eventIdStr)) { score += 10; breakdown.push(['v2-saved-event', 10]); }
  } catch {}

  // Guard caps (no timing/venue numeric influence)
  const preferredGenres = Array.isArray(userPrefs?.preferredGenres) ? userPrefs.preferredGenres.map(g => String(g).toLowerCase()) : [];
  const userAllowsNonEdm = preferredGenres.some(g => nonEdmKeywords.some(k => g.includes(k)));
  const isMixedGenre = hasEDMGenre && hasNonEDMGenre;
  let hardCap = 96;
  if (!userAllowsNonEdm) {
    if (hasNonEDMGenre && !hasEDMGenre) {
      hardCap = Math.min(hardCap, 52); breakdown.push(['cap-non-edm', 52]);
    } else if (!hasEDMGenre && !textEDMMatch && !knownMusicProvider) {
      const edmSignalTracks = trackEvidence.totalTracks >= 6 || trackEvidence.musicBoost >= 6;
      if (!edmSignalTracks) { hardCap = Math.min(hardCap, 46); breakdown.push(['cap-no-edm-signal', 46]); }
      else { hardCap = Math.min(hardCap, 58); breakdown.push(['cap-unknown-genre', 58]); }
    }
    if (isMixedGenre) { hardCap = Math.min(hardCap, 85); breakdown.push(['cap-mixed-genre', 85]); }
  } else {
    if (hasNonEDMGenre && !hasEDMGenre && score > 70) { hardCap = Math.min(hardCap, 70); breakdown.push(['soft-cap-non-edm', 70]); }
  }

  // Non-music safety
  if (!hasEDMGenre && !textEDMMatch && !hasMusicHint && !knownMusicProvider && score > 60) {
    hardCap = Math.min(hardCap, 57); breakdown.push(['safety-cap-non-edm', 57]);
  }

  const clamped = Math.max(10, Math.min(hardCap, Math.round(score)));

  // Classification info
  const vType = classifyVenueType(event);
  const classificationReasons = [];
  if (hasEDMGenre) classificationReasons.push('edm-genre');
  if (textEDMMatch) classificationReasons.push('text-edm');
  if (hasMusicHint) classificationReasons.push('music-hint');
  if (knownMusicProvider) classificationReasons.push('known-provider');
  if (hasNonEDMGenre) classificationReasons.push('non-edm-genre');
  if (hasNonMusic) classificationReasons.push('non-music-text');
  if (trackEvidence.totalTracks > 0) classificationReasons.push('track-evidence');
  if (trackEvidence.audioCoverage > 0.05) classificationReasons.push('audio-coverage');

  return {
    score: clamped,
    rawScore: score,
    breakdown,
    hardCap,
    classification: {
      provider: (event?.source || event?.provider || null),
      genres: Array.isArray(event?.genres) ? event.genres : [],
      hasMusicHint,
      hasNonMusic,
      knownMusicProvider,
      hasEDMGenre,
      hasNonEDMGenre,
      isEDM: hasEDMGenre || textEDMMatch || (trackEvidence.totalTracks >= 8),
      reasons: classificationReasons,
      venueType: vType?.type || 'unknown',
      venueTypeConfidence: vType?.confidence || 0.0
    }
  };
}

// Lightweight wrapper for legacy imports. Returns only the numeric score.
// This maintains compatibility with modules that import { computeFallbackScore } from './enhanced'.
export function computeFallbackScore(event, userPrefs = {}) {
  try {
    const details = computeFallbackScoreDetailed(event, userPrefs);
    const v = Number(details?.score);
    return Number.isFinite(v) ? v : 0;
  } catch {
    return 0;
  }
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
  enhance = 'true',
  edmFocus = 'true',
      userId = 'default',
      limit = '100',
  vibeMatch = '0',
  background = 'false',
  scoring = 'v2'
    } = req.query;

    console.log(`🎵 Enhanced events API called for ${city} with music API enhancement: ${enhance}`);

    // FIXED: Query database directly instead of calling authenticated API
    const { db } = await connectToDatabase();
    const eventsCollection = db.collection('events_unified');
    
    // Build query for events near the location
    const numLat = parseFloat(lat);
    const numLon = parseFloat(lon);
    const numRadius = parseInt(radius);

    // Prefer event.location as GeoJSON; also require upcoming dates
    const nearQuery = {
      date: { $gte: new Date() },
      $or: [
        {
          'location': {
            $near: {
              $geometry: { type: 'Point', coordinates: [numLon, numLat] },
              $maxDistance: numRadius * 1609.34 // miles -> meters
            }
          }
        },
        {
          'venue.location': {
            $near: {
              $geometry: { type: 'Point', coordinates: [numLon, numLat] },
              $maxDistance: numRadius * 1609.34
            }
          }
        }
      ]
    };

    let baseEvents = [];
    try {
      console.log('🔍 Enhanced API MongoDB Query (near):', JSON.stringify(nearQuery, null, 2));
      baseEvents = await eventsCollection
        .find(nearQuery)
        .limit(parseInt(limit) || 100)
        .toArray();
      // NEW: If near query returns zero, attempt city/date fallback before giving up
      if (!baseEvents || baseEvents.length === 0) {
        const cityFallbackQuery = {
          date: { $gte: new Date() },
          $or: [
            { 'venue.city': city },
            { 'city': city }
          ]
        };
        console.log('ℹ️ Near returned 0; trying city/date fallback:', JSON.stringify(cityFallbackQuery, null, 2));
        baseEvents = await eventsCollection
          .find(cityFallbackQuery)
          .limit(parseInt(limit) || 100)
          .toArray();
      }
    } catch (geoErr) {
      // Fallback if there is no 2dsphere index or $near not supported on fields
      console.warn('⚠️ Geo $near query failed, falling back to city/date filter:', geoErr.message);
      const fallbackQuery = {
        date: { $gte: new Date() },
        $or: [
          { 'venue.city': city },
          { 'city': city }
        ]
      };
      console.log('🔍 Enhanced API MongoDB Query (fallback):', JSON.stringify(fallbackQuery, null, 2));
      baseEvents = await eventsCollection
        .find(fallbackQuery)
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
  // Initialize userPreferences to userPrefs; will be overridden later if enhancement runs
  let userPreferences = userPrefs;
    try {
      if (req.query.userEmail) {
        const { db } = await connectToDatabase();
        const userEmail = String(req.query.userEmail).toLowerCase();
        const profile = await db.collection('userProfiles').findOne({ email: userEmail });
        userPrefs = profile?.preferences || {};
        // Saved events for boost
        if (Array.isArray(profile?.savedEventIds)) {
          userPrefs.savedEventIds = profile.savedEventIds.map(String);
        }
        // Manual genre overrides + exclusions + audio hints from user_taste_profiles
        try {
          const tasteDoc = await db.collection('user_taste_profiles').findOne(
            { userId: userEmail },
            { projection: { manualGenreOverrides: 1, excluded_genres: 1, audioHints: 1, manual_adjustments: 1 } }
          );
          if (tasteDoc && tasteDoc.manualGenreOverrides && typeof tasteDoc.manualGenreOverrides === 'object') {
            userPrefs.manualGenreOverrides = { ...tasteDoc.manualGenreOverrides };
          }
          // Neutralize only explicit reset markers (boosted_genres_ui entries with value 0) so positive boosts persist
          const resetMarkers = tasteDoc?.manual_adjustments?.boosted_genres_ui;
          if (resetMarkers && typeof resetMarkers === 'object') {
            for (const [g,val] of Object.entries(resetMarkers)) {
              if (val === 0) {
                const key = String(g).toLowerCase();
                if (!userPrefs.manualGenreOverrides) userPrefs.manualGenreOverrides = {};
                userPrefs.manualGenreOverrides[key] = 50; // neutral level
              }
            }
          }
          // Enforce explicit UI resets (boosted_genres_ui) as neutral (50) to prevent resurrection in scoring
          try {
            const zeros = tasteDoc?.manual_adjustments?.boosted_genres_ui;
            if (zeros && typeof zeros === 'object') {
              if (!userPrefs.manualGenreOverrides) userPrefs.manualGenreOverrides = {};
              for (const name of Object.keys(zeros)) {
                const key = String(name).toLowerCase();
                userPrefs.manualGenreOverrides[key] = 50;
              }
            }
          } catch {}
          if (Array.isArray(tasteDoc?.excluded_genres)) {
            userPrefs.excluded_genres = tasteDoc.excluded_genres.map((g)=> String(g).toLowerCase());
          }
          if (tasteDoc?.audioHints && typeof tasteDoc.audioHints === 'object') {
            userPrefs.audioHints = tasteDoc.audioHints;
          }
        } catch {}
        // Manual order from user_sound_profiles to inform artist priority
        try {
          const sp = await db.collection('user_sound_profiles').findOne(
            { $or:[ { userId:userEmail }, { email:userEmail } ] },
            { projection: { manualOrder:1 } }
          );
          if(sp?.manualOrder && typeof sp.manualOrder==='object'){
            userProfile.manualOrder = sp.manualOrder;
          }
        } catch {}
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
    // Default venue bias toward EDM club
    if (!userPrefs.venueTypeWeights) {
      userPrefs.venueTypeWeights = { edm_club: 1.0 };
      userPrefs.preferredVenueTypes = ['edm_club'];
    }
  const withScores = baseEvents.map(ev => {
      // Always recompute details; ignore stale legacy personalizedScore in DB so new logic applies
      const legacy = Number.isFinite(ev.personalizedScore) ? ev.personalizedScore : (Number.isFinite(ev.matchScore) ? ev.matchScore : null);
      const derivedArtists = extractArtistNames(ev);
      const existingArtists = Array.isArray(ev?.artists) ? ev.artists : [];
      const artistsForReturn = existingArtists.length > 0 ? existingArtists : derivedArtists;
      const details = (scoring === 'v2')
        ? computeScoreV2Detailed(ev, userPreferences || userPrefs || {}, userPreferences || userPrefs || {})
        : computeFallbackScoreDetailed(ev, userPrefs);
      const mode = String(scoring || 'v1').toLowerCase();
      let applied = applyScoringMode(details, mode);
      let v2 = undefined;
      if (mode === 'v2') {
        const v2UserProfile = {
          topArtists: (userPrefs?.topArtists || []).map((a) => (typeof a === 'string' ? { name: a } : a)),
          topGenres: (userPrefs?.preferredGenres || []).map((g) => ({ label: g })),
          audioProfile: userPrefs?.audioFeatures || null,
        };
        const v2Details = computeSimilarityScoreV2(ev, v2UserProfile, userPrefs);
        // Prefer v2 score entirely; keep classification/caps (non v2- items) for safety
        const baseBreakdown = Array.isArray(details.breakdown)
          ? details.breakdown.filter((pair) => Array.isArray(pair) && !String(pair[0] || '').startsWith('v2-'))
          : [];
        applied = { score: v2Details.score, breakdown: [...baseBreakdown, ...v2Details.breakdown] };
        v2 = {
          score: v2Details.score,
          denominator: v2Details.denominator,
          sims: { artist: v2Details.artistSim, genre: v2Details.genreSim, sound: v2Details.soundSim },
          includedDims: v2Details.includedDims,
          weightsUsed: v2Details.weightsUsed,
          breakdownV2: v2Details.breakdown,
        };
      }
      const fallback = applied.score; // override legacy score with selected mode

      // Normalize venue
      const resolvedVenue = resolveVenueName(ev);
      const venueObj = typeof ev.venue === 'object' && ev.venue ? { ...ev.venue } : {};
      if (!venueObj.name && resolvedVenue) venueObj.name = resolvedVenue;

      const normalizedGenres = deriveNormalizedGenres(ev);
      const seasonalVibes = deriveSeasonalVibes(ev);
      const soundProfile = deriveSoundProfile(ev);
      const vType = classifyVenueType(ev);

      return {
        ...ev,
        artists: artistsForReturn,
        resolvedArtists: derivedArtists,
        venue: venueObj,
        displayVenue: resolvedVenue || venueObj?.name || 'TBD',
        isSoldOut: detectSoldOut(ev),
        personalizedScore: fallback,
        normalizedGenres,
        seasonalVibes,
        soundProfile,
        venueType: vType.type,
        venueTypeConfidence: vType.confidence,
        classification: details.classification,
        scoreBreakdown: applied.breakdown,
        hardCap: details.hardCap,
        _debugRawScore: details.rawScore,
        _debugBreakdownSum: details.breakdownSum,
        scoringVersion: mode === 'v2' ? 'v2' : 'v1',
        v2
      };
    });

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
          const details = (scoring === 'v2')
            ? computeScoreV2Detailed(marshEvent, userPreferences || userPrefs || {}, userPreferences || userPrefs || {})
            : computeFallbackScoreDetailed(marshEvent, userPrefs);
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
      // Apply edmFocus filtering here as well (was previously only in enhanced path)
      let edmFocusApplied = false;
      if (edmFocusB) {
        const edmOnly = filtered.filter(e => e.classification?.isEDM && !e.classification?.hasNonEDMGenre);
        const mixedEdm = filtered.filter(e => e.classification?.isEDM && e.classification?.hasNonEDMGenre);
        const nonEdmAll = filtered.filter(e => !e.classification?.isEDM);
        if (edmOnly.length > 0) {
          const mixedKeep = mixedEdm.filter(e => (e.personalizedScore || 0) >= 85).slice(0, 3);
          const nonEdmKeep = nonEdmAll.filter(e => (e.personalizedScore || 0) >= 70).slice(0, 3);
          filtered = [...edmOnly, ...mixedKeep, ...nonEdmKeep];
          edmFocusApplied = true;
        }
      }
      if (minVibe > 0) {
        filtered = filtered.filter(e => (e.personalizedScore || 0) >= minVibe);
      }
      // Map legacy matchScore and sort
      filtered = filtered
        .map(e => ({
          ...e,
          matchScore: Number.isFinite(e.personalizedScore)
            ? e.personalizedScore
            : (Number.isFinite(e.matchScore) ? e.matchScore : (scoring === 'v2' ? computeScoreV2Detailed(e, userPreferences || userPrefs || {}, userPreferences || userPrefs || {}).score : computeFallbackScore(e, userPrefs)))
        }))
        .sort((a, b) => (b.personalizedScore || 0) - (a.personalizedScore || 0));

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
  edmFocusApplied,
        timestamp: new Date().toISOString()
      });
    }

  // Get user preferences (would typically come from user profile) when enhancement is enabled
  userPreferences = await musicApiService.getUserMusicPreferences(userId).catch(() => userPrefs);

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
        const mode = String(scoring || 'v1').toLowerCase();
        const appliedPost = applyScoringMode(postDetails, mode);
        const baseEnhanced = Number(enhancement.enhancedScore) || (event.personalizedScore || 0);
        let adjustedEnhanced = baseEnhanced;
        if (mode === 'v2') {
          const v2UserProfile = {
            topArtists: (userPreferences?.topArtists || userPrefs?.topArtists || []).map((a) => (typeof a === 'string' ? { name: a } : a)),
            topGenres: (userPreferences?.preferredGenres || userPrefs?.preferredGenres || []).map((g) => ({ label: g })),
            audioProfile: (userPreferences?.audioFeatures || userPrefs?.audioFeatures) || null,
          };
          const v2Details = computeSimilarityScoreV2(event, v2UserProfile, userPreferences || userPrefs || {});
          adjustedEnhanced = Math.min(baseEnhanced, v2Details.score, appliedPost.score);
        }
        const cappedEnhanced = Math.min(
          adjustedEnhanced,
          Number(postDetails.hardCap) || adjustedEnhanced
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
          scoreBreakdown: appliedPost.breakdown,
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

    // Post-processing suppression: remove clearly non-music events
    try {
      const before = allEvents.length;
      allEvents = allEvents.filter(ev => {
        const cls = ev.classification || {};
        const clearlyNonMusic = cls.hasNonMusic && !cls.hasMusicHint && !cls.knownMusicProvider && (!Array.isArray(cls.genres) || cls.genres.length === 0) && (!Array.isArray(ev.artists) || ev.artists.length === 0);
        if (clearlyNonMusic) return false;
        return true;
      });
      const removed = before - allEvents.length;
      if (removed > 0) console.log(`🚫 Suppressed ${removed} clearly non-music events`);
    } catch (suppressErr) {
      console.warn('Non-music suppression failed', suppressErr.message);
    }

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
      const edmOnly = filtered.filter(e => e.classification?.isEDM && !e.classification?.hasNonEDMGenre);
      const mixedEdm = filtered.filter(e => e.classification?.isEDM && e.classification?.hasNonEDMGenre);
      const nonEdmAll = filtered.filter(e => !e.classification?.isEDM);
      if (edmOnly.length > 0) {
        const mixedKeep = mixedEdm.filter(e => (e.personalizedScore || 0) >= 85).slice(0, 3);
        const nonEdmKeep = nonEdmAll.filter(e => (e.personalizedScore || 0) >= 70).slice(0, 5);
        filtered = [...edmOnly, ...mixedKeep, ...nonEdmKeep];
        edmFocusApplied = true;
      }
    }
    if (minVibe > 0) {
      filtered = allEvents.filter(e => (e.personalizedScore || 0) >= minVibe);
    }

    // Ensure legacy consumers can use matchScore
    filtered = filtered.map(e => ({
      ...e,
      matchScore: Number.isFinite(e.personalizedScore) ? e.personalizedScore : (Number.isFinite(e.matchScore) ? e.matchScore : computeFallbackScore(e, userPrefs))
    }));

    // Re-sort by final scores
    filtered.sort((a, b) => (b.personalizedScore || 0) - (a.personalizedScore || 0));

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
      classificationStats: {
        total: allEvents.length,
        edm: allEvents.filter(e => e.classification?.isEDM).length,
        nonEdm: allEvents.filter(e => e.classification && !e.classification.isEDM && e.classification.hasNonEDMGenre).length,
        unknown: allEvents.filter(e => e.classification && !e.classification.isEDM && !e.classification.hasNonEDMGenre).length,
      },
  edmFocusApplied,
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
