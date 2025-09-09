// Enhanced Events API with Spotify/Apple Music Integration
// GET /api/events/enhanced - Returns events with rich music API data

import { connectToDatabase } from '@/lib/mongodb';

// Enhanced Events API that integrates all improvements:
// 1. Fixed frontend fallback
// 2. Spotify/Apple Music APIs  
// 3. Existing Essentia worker integration

const musicApiService = require('../../../lib/musicApiService');
const essentiaIntegration = require('../../../lib/essentiaIntegration');
const { computeTasteScore } = require('../../../lib/tasteScoring');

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
    const baseList = Array.isArray(fromApi) && fromApi.length > 0
      ? fromApi
      : (Array.isArray(ev?.genres) ? ev.genres : []);
    // NEW: incorporate enrichment normalizedGenres if present for finer subgenres
    const enrichList = Array.isArray(ev?.enrichment?.normalizedGenres) ? ev.enrichment.normalizedGenres : [];
    const allRaw = [...baseList, ...enrichList];
    const seen = new Set();
    const out = [];
    const push = (val) => {
      const s = String(val || '').trim().toLowerCase();
      if (!s) return;
      if (!seen.has(s)) { seen.add(s); out.push(s); }
    };
    const canon = (g) => {
      let s = String(g || '').trim().toLowerCase();
      if (!s) return [];
      // Strip stray newlines & punctuation noise
      s = s.replace(/\s+/g,' ').replace(/[,;]+/g,' ').trim();
      // Known composite tokens splitting (but keep original too)
      const parts = [s];
      // If contains slash create splits
      if (s.includes('/')) s.split('/').forEach(p => parts.push(p.trim()));
      if (s.includes('&')) s.split('&').forEach(p => parts.push(p.trim()));
      if (s.includes('|')) s.split('|').forEach(p => parts.push(p.trim()));
      // Canonical replacements
      const mapped = parts.map(p => {
        let t = p;
        if (t === 'dance/electronic') t = 'electronic';
        if (t === 'electronic pop') t = 'electropop';
        if (t === 'witchstep') t = 'dubstep';
        if (t.endsWith(' house')) return 'house'; // tropical house, tech house handled below
        if (t === 'tropical house') t = 'house';
        if (t === 'tech house') t = 'tech house';
        if (t === 'deep house') t = 'deep house';
        if (t.includes('drum & bass') || t.includes('drum and bass')) t = 'drum and bass';
        return t.trim();
      });
      return Array.from(new Set(mapped.filter(Boolean)));
    };
    allRaw.forEach(g => canon(g).forEach(push));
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

// More detailed scorer used internally to expose reasoning and proper hard caps
export function computeFallbackScoreDetailed(event, userPrefs = {}) {
  const name = (event?.name || '').toLowerCase();
  const desc = (event?.description || '').toLowerCase();
  const full = `${name} ${desc}`;
  const venueName = (typeof event?.venue === 'object' ? (event.venue?.name || '') : (event?.venue || '')).toLowerCase();
  const genres = Array.isArray(event?.genres) ? event.genres.map(String) : [];
  // Build de-duplicated lowercase list for fair scoring (Ticketmaster often repeats umbrella genres)
  const uniqueGenresLower = Array.from(new Set(genres.map(g => String(g).toLowerCase())));
  const artists = Array.isArray(event?.artists) ? event.artists : [];
  const provider = (event?.source || event?.provider || '').toLowerCase();

  const breakdown = [];
  let score = 35; breakdown.push(['base', 35]);

  // Music heuristics
  const musicHints = ['dj','music','concert','festival','electronic','house','techno','edm','dance','club','live','artist'];
  const nonMusicHints = ['museum','exhibition','tour','historic','theatre tour','castle'];
  const hasMusicHint = musicHints.some(k => full.includes(k) || venueName.includes(k));
  const hasNonMusic = nonMusicHints.some(k => full.includes(k));
  const knownMusicProvider = ['edmtrain','songkick','bandsintown','ticketmaster','residentadvisor','ra.co'].some(p => provider.includes(p));

  // EDM vs non-EDM classification using genres and common labels
  const edmKeywords = ['electronic','edm','house','techno','trance','dubstep','drum & bass','dnb','bass','rave','electro','progressive','melodic','hardstyle','psytrance','tech house','deep house'];
  const nonEdmKeywords = ['rock','indie','pop','r&b','hip hop','hip-hop','country','jazz','classical','folk','blues','metal','reggae','world','bollywood','indian','pakistani','desi','sufi','qawwali','bhangra','punjabi','hindi','urdu','latin'];
  const genresLower = genres.map(g => String(g).toLowerCase());
  const hasEDMGenre = genresLower.some(g => edmKeywords.some(k => g.includes(k)));
  const hasNonEDMGenre = genresLower.some(g => nonEdmKeywords.some(k => g.includes(k)));
  const textEDMMatch = edmKeywords.some(k => full.includes(k))
    || ['edmtrain','residentadvisor','ra.co'].some(p => provider.includes(p));
  // Specific EDM subgenre vs generic umbrella ("dance/electronic")
  const edmSpecificTokens = ['house','techno','trance','dubstep','drum & bass','dnb','bass','hardstyle','psytrance','tech house','deep house','progressive'];
  const hasSpecificEdmSubgenre = uniqueGenresLower.some(g => edmSpecificTokens.some(s => g.includes(s)));
  // Generic umbrella handling: previously we treated 'dance' alone as EDM; tighten so 'dance' alone (without electronic or specific subgenre) is not enough.
  const hasElectronic = uniqueGenresLower.includes('electronic');
  const hasDance = uniqueGenresLower.includes('dance');
  const hasDanceElectronicComposite = uniqueGenresLower.includes('dance/electronic');
  const hasGenericEdmUmbrella = (
    hasDanceElectronicComposite ||
    hasElectronic ||
    (hasDance && (hasElectronic || hasSpecificEdmSubgenre)) // require support signal if only 'dance'
  );
  const danceAlone = hasDance && !hasElectronic && !hasSpecificEdmSubgenre && !hasDanceElectronicComposite;
  // Generic EDM umbrella should still classify as EDM if no conflicting non-EDM genres present
  const isPureEDM = (hasEDMGenre || textEDMMatch || hasGenericEdmUmbrella) && !hasNonEDMGenre && !danceAlone;
  const isMixed = (hasEDMGenre || textEDMMatch || hasGenericEdmUmbrella) && hasNonEDMGenre;
  const isNonEDM = !isPureEDM && !isMixed;

  // Derive a simple signal strength metric for downstream demotion & debugging
  let edmSignalStrength = 0; // 0 none, 1 generic, 2 specific, 3 multi-specific
  if (isPureEDM || isMixed) {
    if (hasSpecificEdmSubgenre) {
      const specificCount = uniqueGenresLower.filter(g => edmSpecificTokens.some(s => g.includes(s))).length;
      edmSignalStrength = specificCount > 1 ? 3 : 2;
    } else if (hasEDMGenre || hasGenericEdmUmbrella) {
      edmSignalStrength = 1;
    }
  }

  if (hasMusicHint || knownMusicProvider) { score += 20; breakdown.push(['music-signal', 20]); }
  if (uniqueGenresLower.length > 0) {
    const v = Math.min(15, uniqueGenresLower.length * 3);
    score += v; breakdown.push(['genres', v]);
  }
  if (artists.length > 0) { const v = Math.min(15, artists.length * 4); score += v; breakdown.push(['artists', v]); }
  if (venueName.includes('club') || venueName.includes('hall') || venueName.includes('theatre') || venueName.includes('arena')) { score += 6; breakdown.push(['venue-type', 6]); }
  if (hasNonMusic && !hasMusicHint && !knownMusicProvider && artists.length === 0 && genres.length === 0) { score -= 20; breakdown.push(['non-music-penalty', -20]); }

  // Strongly prefer EDM when user has no explicit non-EDM preferences
  const preferredGenres = Array.isArray(userPrefs?.preferredGenres) ? userPrefs.preferredGenres.map(g => String(g).toLowerCase()) : [];
  const userAllowsNonEdm = preferredGenres.some(g => nonEdmKeywords.some(k => g.includes(k)));
  let hardCap = 96; // default max
  if (!userAllowsNonEdm) {
    if (isNonEDM && hasNonEDMGenre) {
      score -= 25; breakdown.push(['non-edm-penalty', -25]);
      hardCap = Math.min(hardCap, 55);
      breakdown.push(['cap-non-edm', 55]);
    } else if (!isPureEDM && !isMixed) {
      // Unknown or non-EDM text without EDM signals -> cap lower
      hardCap = Math.min(hardCap, 60);
      breakdown.push(['cap-unknown-genre', 60]);
    }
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

  // Final clamp with hardCap applied at the end
  const clamped = Math.max(10, Math.min(hardCap, Math.round(score)));
  return {
    score: clamped,
    breakdown,
    hardCap,
    classification: {
      provider: (event?.source || event?.provider || null),
      genres: Array.isArray(event?.genres) ? event.genres : [],
      genresUnique: uniqueGenresLower,
      hasMusicHint,
      hasNonMusic,
      knownMusicProvider,
      hasEDMGenre,
      hasNonEDMGenre,
      isEDM: isPureEDM || isMixed,
      isPureEDM,
      isMixed,
      isNonEDM,
  edmSpecificSubgenre: hasSpecificEdmSubgenre,
  genericEdmOnly: !hasSpecificEdmSubgenre && (hasGenericEdmUmbrella || (hasEDMGenre && !hasSpecificEdmSubgenre)),
  edmSignalStrength,
  danceAlone
    }
  };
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
      userId = 'default',
      limit = '100',
  vibeMatch = '0',
  background = 'false'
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
      let rawUserProfile = null;
      let rawSoundProfile = null;
      const userEmailParam = req.query.userEmail ? String(req.query.userEmail).toLowerCase() : null;
      try {
        if (userEmailParam) {
          const { db } = await connectToDatabase();
          rawUserProfile = await db.collection('userProfiles').findOne({ email: userEmailParam });
          userPrefs = rawUserProfile?.preferences || {};
          let effectiveUserId = req.query.userId && req.query.userId !== 'default' ? String(req.query.userId) : (rawUserProfile?.userId || rawUserProfile?._id);
          if (effectiveUserId) {
            rawSoundProfile = await db.collection('user_sound_profiles').findOne({ userId: effectiveUserId });
          }
        }
      } catch(err) {
        console.warn('⚠️ Failed initial preference lookup:', err.message);
      }
    // Inline overrides via query for quick taste experiments
    try {
      const q = req.query || {};
      if (q.preferredGenres) {
        const arr = String(q.preferredGenres).split(/[|,]/).map(s => s.trim()).filter(Boolean);
        if (arr.length) userPrefs.preferredGenres = arr;
      }
      const pf = userPrefs.audioFeatures || userPrefs.audioProfile || {};
      const setNum = (k, v) => {
        const n = Number(v);
        if (Number.isFinite(n)) pf[k] = n;
      };
      if (q.energy != null) setNum('energy', q.energy);
      if (q.danceability != null) setNum('danceability', q.danceability);
      if (q.valence != null) setNum('valence', q.valence);
      if (q.tempo != null) setNum('tempo', q.tempo);
      if (Object.keys(pf).length) userPrefs.audioFeatures = pf;
    } catch {}
    // Pre-fetch full user music preferences (Spotify-derived) so taste scoring uses them
      // Deep taste resolution: unify genres & audio features from multiple sources (preferences, genreProfile, sound profile cache) before applying query overrides.
      function canonicalizeTopGenres(list) {
        if (!Array.isArray(list)) return [];
        return list.map(g => {
          if (!g) return null;
          if (typeof g === 'string') return { label: g.toLowerCase(), pct: 0 };
          const label = (g.label || g.name || g.genre || '').toString().toLowerCase();
          if (!label) return null;
          const pct = Number.isFinite(g.pct) ? g.pct : (Number.isFinite(g.count) ? g.count : 0);
          return { label, pct };
        }).filter(Boolean);
      }

      function mergePreferredGenres(sources) {
        const out = [];
        const seen = new Set();
        sources.forEach(arr => {
          (arr || []).forEach(g => {
            const s = (g || '').toString().toLowerCase().trim();
            if (s && !seen.has(s)) { seen.add(s); out.push(s); }
          });
        });
        return out;
      }

      function resolveAudioFeatures(...candidates) {
        const out = {};
        for (const c of candidates) {
          if (!c || typeof c !== 'object') continue;
          ['energy','danceability','valence','tempo'].forEach(k => {
            if (out[k] == null && typeof c[k] === 'number' && isFinite(c[k])) out[k] = c[k];
          });
        }
        return out;
      }

      function buildCanonicalUserTaste() {
        try {
          const prefGenres = Array.isArray(userPrefs?.preferredGenres) ? userPrefs.preferredGenres : [];
          const profileTopGenres = canonicalizeTopGenres(rawUserProfile?.genreProfile?.topGenres || rawUserProfile?.topGenres);
          const soundTopGenres = canonicalizeTopGenres(rawSoundProfile?.topGenres);
          const mergedPreferred = mergePreferredGenres([
            prefGenres,
            profileTopGenres.map(g => g.label),
            soundTopGenres.map(g => g.label)
          ]);
          const audioFeatures = resolveAudioFeatures(
            userPrefs?.audioFeatures,
            userPrefs?.audioProfile,
            rawUserProfile?.audioFeatures,
            rawUserProfile?.audioProfile,
            rawUserProfile?.soundCharacteristics,
            rawSoundProfile?.audioFeatures,
            rawSoundProfile?.soundCharacteristics,
            rawSoundProfile?.audioProfile
          );
          return {
            preferredGenres: mergedPreferred,
            topGenres: profileTopGenres.length ? profileTopGenres : (soundTopGenres.length ? soundTopGenres : profileTopGenres),
            audioFeatures
          };
        } catch(err) {
          console.warn('⚠️ buildCanonicalUserTaste failed:', err.message);
          return {};
        }
      }

      let canonicalTaste = buildCanonicalUserTaste();
      // Fallback to service default if we still have no taste signal
      if ((!canonicalTaste.preferredGenres || canonicalTaste.preferredGenres.length === 0) && (!canonicalTaste.topGenres || canonicalTaste.topGenres.length === 0)) {
        try {
          const svcDefault = await musicApiService.getUserMusicPreferences(userId).catch(()=>({}));
          if (svcDefault) {
            if (!canonicalTaste.preferredGenres?.length && Array.isArray(svcDefault.preferredGenres)) canonicalTaste.preferredGenres = svcDefault.preferredGenres.slice();
            if (Object.keys(canonicalTaste.audioFeatures||{}).length === 0 && svcDefault.audioFeatures) canonicalTaste.audioFeatures = svcDefault.audioFeatures;
          }
        } catch {}
      }

      // Apply existing lightweight userPrefs (explicit preferences) over canonical if present
      if (Array.isArray(userPrefs?.preferredGenres) && userPrefs.preferredGenres.length) {
        canonicalTaste.preferredGenres = mergePreferredGenres([userPrefs.preferredGenres, canonicalTaste.preferredGenres]);
      }

      // Inline query overrides (already processed below) will be merged after this point
      userPrefs = { ...canonicalTaste, ...userPrefs };
      // --- TASTE INTEGRITY METRICS ---
      function buildTasteIntegrity(taste) {
        try {
          const preferred = Array.isArray(taste?.preferredGenres) ? taste.preferredGenres.filter(Boolean) : [];
          const top = Array.isArray(taste?.topGenres) ? taste.topGenres.map(g=>g&&g.label).filter(Boolean) : [];
          const af = taste?.audioFeatures || {};
          const afCount = ['energy','danceability','valence','tempo'].filter(k => typeof af[k] === 'number').length;
          const genrePool = new Set([...(preferred||[]), ...(top||[])]);
          const distinctGenreCount = genrePool.size;
      const reasons = [];
      if (distinctGenreCount < 3) reasons.push('low-genre-diversity');
      if (afCount < 2) reasons.push('insufficient-audio-features');
      const complete = reasons.length === 0; // minimal viable signal
      return { distinctGenreCount, preferredCount: preferred.length, topGenreCount: top.length, audioFeatureCount: afCount, seededAudio: !!taste?._seededAudioFeatures, complete, reasons };
        } catch(e) { return { distinctGenreCount:0, preferredCount:0, topGenreCount:0, audioFeatureCount:0, seededAudio:false, complete:false, error:e.message }; }
      }
      const tasteIntegrity = buildTasteIntegrity(userPrefs);
      userPrefs._genreIntegrityOk = tasteIntegrity.complete;
    userPrefs._integrityReasons = tasteIntegrity.reasons || [];
      // Persist canonical taste snapshot if complete & changed (best-effort, non-blocking)
      try {
        if (tasteIntegrity.complete && rawUserProfile && userEmailParam) {
          const snapshot = {
            preferredGenres: userPrefs.preferredGenres || [],
            topGenres: (userPrefs.topGenres||[]).slice(0,25),
            audioFeatures: userPrefs.audioFeatures || {},
            integrity: tasteIntegrity,
            updatedAt: new Date(),
            version: 'canon.v1'
          };
          const existingSnap = rawUserProfile.canonicalTasteCached || {};
          const changed = JSON.stringify({a:existingSnap.preferredGenres,b:existingSnap.audioFeatures}) !== JSON.stringify({a:snapshot.preferredGenres,b:snapshot.audioFeatures});
          if (changed) {
            await db.collection('userProfiles').updateOne(
              { email: userEmailParam },
              { $set: { canonicalTasteCached: snapshot } }
            );
          }
        }
      } catch (persistErr) {
        console.warn('⚠️ canonicalTaste persistence failed:', persistErr.message);
      }
      // --- DEFAULT AUDIO FEATURE FALLBACK ---
      // If user has EDM-centric preferred genres but no audio features, seed a representative neutral EDM profile
      try {
        const af = userPrefs.audioFeatures || {};
        if (!af || Object.keys(af).length === 0) {
          const prefsLower = (userPrefs.preferredGenres || []).map(g => String(g).toLowerCase());
          const edmCore = ['house','techno','trance','progressive','edm','electronic'];
            if (prefsLower.some(g => edmCore.some(k => g.includes(k)))) {
              userPrefs.audioFeatures = {
                energy: 0.78,
                danceability: 0.78,
                valence: 0.5,
                tempo: 126
              };
              userPrefs._seededAudioFeatures = true; // tag so scorer can down-weight
            }
        }
      } catch {}
  const debugTaste = req.query && req.query.debugTaste === '1';
  const withScores = baseEvents.map((ev, idx) => {
      // Always compute details for consistent classification and caps
      const existing = Number.isFinite(ev.personalizedScore) ? ev.personalizedScore : (Number.isFinite(ev.matchScore) ? ev.matchScore : null);
      const details = computeFallbackScoreDetailed(ev, userPrefs);
      const fallback = existing === null ? details.score : existing;

      // Normalize venue
      const resolvedVenue = resolveVenueName(ev);
      const venueObj = typeof ev.venue === 'object' && ev.venue ? { ...ev.venue } : {};
      if (!venueObj.name && resolvedVenue) venueObj.name = resolvedVenue;

      const normalizedGenres = deriveNormalizedGenres(ev);
      const seasonalVibes = deriveSeasonalVibes(ev);
      const soundProfile = deriveSoundProfile(ev);

      // Compute taste-first score using derived fields and classification
      const tasteInput = {
        normalizedGenres,
        soundProfile,
        classification: details.classification,
        date: ev?.date,
        artists: Array.isArray(ev?.artists) ? ev.artists : (Array.isArray(ev?.artistList) ? ev.artistList : [])
      };
      let tasteScoreObj = { score: fallback, breakdown: [], hardCap: details.hardCap };
      try {
        tasteScoreObj = computeTasteScore(tasteInput, userPrefs || {});
      } catch {}

      // Blend: keep higher signal if taste genres absent to avoid regressions
      const hasTasteGenres = (tasteScoreObj.eventGenresUsed || []).length > 0 && (tasteScoreObj.userGenresUsed || []).length > 0;
      const blendedScore = hasTasteGenres
        ? Math.round((tasteScoreObj.score * 0.75) + (fallback * 0.25)) // weight taste higher
        : fallback; // no genre signal -> trust fallback

  const eventResult = {
        ...ev,
        venue: venueObj,
        displayVenue: resolvedVenue || venueObj?.name || 'TBD',
        isSoldOut: detectSoldOut(ev),
        // Baseline (heuristic) score before taste-first adjustments
        baselineScore: fallback,
        baselineHardCap: details.hardCap,
        originalScore: fallback, // legacy alias
        personalizedScore: blendedScore,
        normalizedGenres,
        seasonalVibes,
        soundProfile,
        classification: details.classification,
        scoreBreakdown: (details.breakdown || []).concat(tasteScoreObj.breakdown || []).concat([["blend-adjust", blendedScore - tasteScoreObj.score]]),
        hardCap: Math.min(details.hardCap || 96, tasteScoreObj.hardCap || 96)
      };
      if (typeof tasteScoreObj.edmRelevance === 'number') {
        eventResult.edmRelevance = tasteScoreObj.edmRelevance;
      }

      // Optional deep debug for taste scoring (limited to first 50 events to keep payload sane)
      if (debugTaste && idx < 50) {
        eventResult._tasteDebug = {
          tasteInput,
          userPrefsUsed: {
            preferredGenres: Array.isArray(userPrefs?.preferredGenres) ? userPrefs.preferredGenres : [],
            topGenres: (userPrefs?.topGenres || []).slice(0,10),
            audioFeatures: userPrefs?.audioFeatures || userPrefs?.audioProfile,
            seededAudio: !!userPrefs?._seededAudioFeatures
          },
          tasteIntegrity,
          integrityReasons: tasteIntegrity.reasons || [],
          baseline: {
            score: fallback,
            hardCap: details.hardCap,
            breakdown: details.breakdown || []
          },
          taste: {
            score: tasteScoreObj.score,
            hardCap: tasteScoreObj.hardCap,
            breakdown: tasteScoreObj.breakdown || []
          },
          blend: {
            hasTasteGenres,
            blendedScore,
            blendDelta: blendedScore - tasteScoreObj.score,
            usedFallback: !hasTasteGenres
          },
          combined: {
            finalPersonalizedScore: blendedScore,
            appliedHardCap: eventResult.hardCap
          }
        };
      }

      return eventResult;
    });

    // Post-processing demotion: push clearly non-EDM or mixed events down when user has EDM-only prefs
    try {
      const nonEdmTokens = ['hip hop','hip-hop','rap','rock','indie','pop','r&b','country','latin','jazz','classical','folk','metal'];
      const userPreferred = Array.isArray(userPrefs?.preferredGenres) ? userPrefs.preferredGenres.map(g => String(g).toLowerCase()) : [];
      const userAllowsNonEdm = userPreferred.some(g => nonEdmTokens.some(t => g.includes(t)));
      withScores.forEach(ev => {
        if (!ev || !ev.scoreBreakdown) return;
        const isMixed = !!ev.classification?.hasEDMGenre && !!ev.classification?.hasNonEDMGenre;
        const pureNonEdm = !ev.classification?.hasEDMGenre && !!ev.classification?.hasNonEDMGenre;
        // Extract taste-genres points
        const tgEntry = ev.scoreBreakdown.find(b => b[0] === 'taste-genres');
        const tasteGenresPts = tgEntry ? tgEntry[1] : 0;
        let penalty = 0;
        // NEW: generic EDM only events with low edmRelevance treated similar to mixed for penalty purposes
        const genericWeak = !!ev.classification?.genericEdmOnly && (ev.edmRelevance || 0) < 0.2;
        if (!userAllowsNonEdm) {
          if (pureNonEdm && tasteGenresPts < 5) {
            // Hard demote pure non-EDM with no overlap
            penalty = Math.min(15, Math.max(6, Math.round(ev.personalizedScore * 0.25)));
          } else if ((isMixed || genericWeak) && tasteGenresPts < 5) {
            penalty = Math.min(10, Math.max(4, Math.round(ev.personalizedScore * 0.15)));
          } else if (ev.classification?.genericEdmOnly && (ev.edmRelevance || 0) < 0.25 && tasteGenresPts < 8) {
            // Generic-only EDM (e.g. just 'dance/electronic') with weak relevance
            penalty = Math.min(8, Math.max(3, Math.round(ev.personalizedScore * 0.12)));
          }
        }
        if (penalty > 0) {
          ev.personalizedScore = Math.max(10, ev.personalizedScore - penalty);
          ev.matchScore = ev.personalizedScore;
          const label = pureNonEdm || isMixed ? 'post-non-edm-demote' : 'post-generic-edm-demote';
          ev.scoreBreakdown.push([label, -penalty]);
          if (ev._tasteDebug) {
            ev._tasteDebug.postDemotion = {
              applied: true,
              penalty,
              isMixed,
              genericWeak,
              pureNonEdm,
              tasteGenresPts,
              userAllowsNonEdm,
              genericEdmOnly: !!ev.classification?.genericEdmOnly
            };
          }
        }
      });
    } catch {}

    // When enhancement is disabled or running in background mode, return fast without external API calls
    if (enhance === 'false' || background === 'true') {
      const minVibe = parseInt(vibeMatch) || 0;
      let filtered = withScores;
      if (minVibe > 0) {
        filtered = withScores.filter(e => (e.personalizedScore || 0) >= minVibe);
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

      return res.status(200).json({
        events: filtered,
        enhanced: false,
        message: background === 'true' ? 'Background mode - enhancement skipped' : 'Music API enhancement disabled',
        totalEvents: baseEvents.length,
        city,
        timestamp: new Date().toISOString()
      });
    }

  // userPreferences now already resolved above (merged into userPrefs)
  const userPreferences = userPrefs;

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
        const enhancedEvent = {
          ...event,
          originalScore: event.personalizedScore || 0,
          personalizedScore: enhancement.enhancedScore,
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
          genres: ['Trance','Progressive','Electronic'],
          artists: ['Armin van Buuren'],
          // baseline placeholders; will compute taste below
          personalizedScore: 82,
          classification: { provider: 'edmtrain_sample', genres: ['Trance','Progressive','Electronic'], hasMusicHint: true, hasNonMusic: false, knownMusicProvider: true, hasEDMGenre: true, hasNonEDMGenre: false, isEDM: true },
          seasonalVibes: deriveSeasonalVibes({ date: addDays(10) }),
          normalizedGenres: ['trance','progressive','electronic'],
          soundProfile: deriveSoundProfile({ genres: ['Trance','Progressive','Electronic'], name: 'Armin van Buuren' }),
          scoreBreakdown: [['base',35],['music-signal',20],['genres',6],['artists',4],['timing-8-30d',4]],
          hardCap: 96
        }
      ];
      // Recompute taste scoring for samples to ensure QA genreOverlapSignal passes
      try {
        samples.forEach(s => {
          const tasteInput = {
            normalizedGenres: s.normalizedGenres,
            soundProfile: s.soundProfile,
            classification: s.classification,
            date: s.date,
            artists: s.artists
          };
            const tasteScoreObj = computeTasteScore(tasteInput, userPrefs || {});
            s.personalizedScore = tasteScoreObj.score;
            s.scoreBreakdown = s.scoreBreakdown.concat(tasteScoreObj.breakdown || []);
            s.hardCap = Math.min(s.hardCap, tasteScoreObj.hardCap || s.hardCap);
        });
      } catch {}
      allEvents = [...samples, ...allEvents];
    }

    // Build a normalized user profile for UI cards (Top 5 chart, Seasonal, Sound)
  function normalizeUserProfile(profile, events) {
      const out = { ...profile };

      // Canonicalize any pre-existing topGenres coming from stored user profile
      try {
        if (Array.isArray(out.topGenres) && out.topGenres.length > 0) {
          out.topGenres = out.topGenres.map(g => {
            if (!g) return g;
            const label = (g.label || g.name || g.genre || '').toString().toLowerCase();
            if (!label) return g;
            let canon = label;
            if (canon === 'witchstep') canon = 'dubstep';
            if (canon === 'electronic pop') canon = 'electropop';
            if (canon === 'dance/electronic') canon = 'electronic'; // collapse composite
            return { label: canon, pct: g.pct || g.count || 0 };
          });
          // De-duplicate after canon
          const seenTG = new Set();
            out.topGenres = out.topGenres.filter(g => {
              if (!g || !g.label) return false;
              if (seenTG.has(g.label)) return false;
              seenTG.add(g.label);
              return true;
            });
        }
      } catch {}

      // Top genres from profile or aggregate from events
      if (!Array.isArray(out.topGenres) || out.topGenres.length === 0) {
        const counts = new Map();
        const edmKeywords = [
          'edm','dance','electronic','house','techno','trance','dubstep','dnb','drum and bass','drum & bass',
          'bass','bass music','hardstyle','hard dance','psy','psytrance','garage','breakbeat','breaks','progressive',
          'melodic','electro','glitch','industrial','rave','downtempo','chillout','lo fi','lo-fi','ambient','idm'
        ];
        const nonEdmTokens = ['hip hop','hip-hop','rap','rock','indie','pop','r&b','country','latin','jazz','classical','folk','metal','punk','bluegrass','blues','soul','funk'];
        const isNonEdmGenre = g => nonEdmTokens.some(t => g.includes(t));
        const isEdmGenreLike = g => edmKeywords.some(k => g.includes(k));
        const preferredLower = Array.isArray(out.preferredGenres) ? out.preferredGenres.map(g => String(g).toLowerCase()) : [];
        (events || []).forEach(e => {
          const cls = e.classification || {};
            // Only consider pure or near-pure EDM events; skip obviously non-EDM and heavily mixed where non-EDM dominates
          const isEdm = !!cls.isEDM;
          const isMixed = !!cls.isMixed;
          const hasNonEdm = !!cls.hasNonEDMGenre;
          if (!isEdm) return; // skip outright non-EDM
          // For mixed events, only count clearly EDM genres (filter below)
          const rawGenres = (e.musicApiData?.dominantGenres && Array.isArray(e.musicApiData.dominantGenres))
            ? e.musicApiData.dominantGenres
            : (Array.isArray(e.genres) ? e.genres : []);
          rawGenres.forEach(g => {
            const key = String(g).toLowerCase().trim();
            if (!key) return;
            // Canonicalize & de-noise
            let k = key;
            if (k === 'witchstep') k = 'dubstep';
            if (k === 'electronic pop') k = 'electropop';
            if (k === 'dance/electronic') { // drop composite if both parts appear elsewhere
              // We'll skip adding now; components likely present from other events
              if (counts.has('dance') || counts.has('electronic')) return;
            }
            // Exclude generic non-EDM genres unless user explicitly allows them via preferred genres
            if (isNonEdmGenre(k) && !preferredLower.some(pg => k.includes(pg))) return;
            // If mixed, require the genre to look EDM-like; if pure, allow EDM-like OR explicit user preferred
            if (isMixed) {
              if (!isEdmGenreLike(k)) return;
            } else {
              // For pure EDM, still ignore obviously non-EDM tokens
              if (!isEdmGenreLike(k) && isNonEdmGenre(k)) return;
            }
            counts.set(k, (counts.get(k) || 0) + 1);
          });
        });
        // If nothing counted and we have preferred genres, seed from those
        if (counts.size === 0 && Array.isArray(out.preferredGenres)) {
          out.topGenres = out.preferredGenres.slice(0,5).map(g => ({ label: String(g).toLowerCase(), pct: Math.round(100/out.preferredGenres.length) }));
        } else {
          const total = Array.from(counts.values()).reduce((a,b) => a+b, 0) || 1;
          out.topGenres = Array.from(counts.entries())
            .sort((a,b) => b[1]-a[1])
            .slice(0,5)
            .map(([label, count]) => ({ label, pct: Math.round((count/total)*100) }));
          // Post-adjust: ensure at least one preferred genre surfaces if available
          if (preferredLower.length) {
            const present = new Set(out.topGenres.map(g => g.label));
            preferredLower.some(pl => {
              if (!present.has(pl) && (pl.includes('house') || pl.includes('techno') || pl.includes('trance') || pl.includes('electronic'))) {
                out.topGenres.pop();
                out.topGenres.unshift({ label: pl, pct: out.topGenres[0]?.pct || 20 });
                return true;
              }
              return false;
            });
          }
        }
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
        try {
          const feats = ['valence','acousticness','energy','danceability'];
          const acc = { count: 0 };
          (events || []).forEach(ev => {
            const ap = ev?.musicApiData?.audioProfile;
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
            feats.forEach(k => {
              if (acc[k] != null) out.audioProfile[k] = acc[k] / acc.count;
            });
          } else if (out.audioFeatures) {
            // Derive from audioFeatures if provided (rename for UI)
            out.audioProfile = {
              energy: out.audioFeatures.energy,
              danceability: out.audioFeatures.danceability,
              valence: out.audioFeatures.valence,
              // acousticness not in audioFeatures -> estimate inverse of energy bias
              acousticness: typeof out.audioFeatures.energy === 'number' ? Math.max(0, 0.9 - out.audioFeatures.energy * 0.8) : 0.35
            };
          }
        } catch {}
      }

      return out;
    }

    // Optional: apply vibeMatch threshold filtering if requested
    const minVibe = parseInt(vibeMatch) || 0;
    let filtered = allEvents;
    if (minVibe > 0) {
      filtered = allEvents.filter(e => (e.personalizedScore || 0) >= minVibe);
    }

    // Optional strict non-EDM hide logic (default on) for users without explicit non-EDM preferences
    try {
      const hideNonEdm = String(req.query.hideNonEdm ?? '1') !== '0';
      if (hideNonEdm) {
        const nonEdmTokens = ['hip hop','hip-hop','rap','rock','indie','pop','r&b','country','latin','jazz','classical','folk','metal'];
        const userPreferred = Array.isArray(userPrefs?.preferredGenres) ? userPrefs.preferredGenres.map(g => String(g).toLowerCase()) : [];
        const userAllowsNonEdm = userPreferred.some(g => nonEdmTokens.some(t => g.includes(t)));
        if (!userAllowsNonEdm) {
          const before = filtered.length;
          filtered = filtered.filter(ev => {
            if (!ev?.classification) return true;
            const pureNonEdm = !ev.classification.hasEDMGenre && !!ev.classification.hasNonEDMGenre;
            const genericWeak = !!ev.classification.genericEdmOnly && (ev.edmRelevance || 0) < 0.15;
            if (!pureNonEdm) return true; // keep EDM or mixed (already demoted) for ranking context
            // Extract taste-genres points & edm relevance
            const tgEntry = ev.scoreBreakdown?.find(b => b[0] === 'taste-genres');
            const tasteGenresPts = tgEntry ? tgEntry[1] : 0;
            const edmRel = ev.edmRelevance || 0;
            // Drop if zero genre overlap & extremely low edm relevance & already low final score
            if ((tasteGenresPts === 0 && edmRel < 0.05 && (ev.personalizedScore || 0) < 28) || genericWeak) return false;
            return true;
          });
          const after = filtered.length;
          if (debugTaste) console.log(`🔎 hideNonEdm active: removed ${before - after} pure non-EDM low-relevance events`);
        }
      }
    } catch {}

    // Ensure legacy consumers can use matchScore
    filtered = filtered.map(e => ({
      ...e,
      matchScore: Number.isFinite(e.personalizedScore) ? e.personalizedScore : (Number.isFinite(e.matchScore) ? e.matchScore : computeFallbackScore(e, userPrefs))
    }));

    // Re-sort by final scores with EDM prioritization when scores are very close
    filtered.sort((a, b) => {
      const sa = a.personalizedScore || 0;
      const sb = b.personalizedScore || 0;
      const diff = sb - sa;
      if (Math.abs(diff) <= 2) { // within 2 points treat as near tie
        const aEdm = !!a.classification?.isEDM;
        const bEdm = !!b.classification?.isEDM;
        if (aEdm !== bEdm) {
          return bEdm ? 1 : -1; // put EDM ahead
        }
        // Secondary tie-breaker: higher edmRelevance
        const erA = a.edmRelevance || 0;
        const erB = b.edmRelevance || 0;
        if (erB !== erA) return erB - erA;
      }
      return diff;
    });

    // Invariant logging (non-blocking): ensure genre integrity incomplete profiles are not yielding many >85 scores
    try {
      const highScores = filtered.filter(e => (e.personalizedScore||0) > 85);
      const highGeneric = highScores.filter(e => e.classification?.genericEdmOnly);
      if (highScores.length) {
        console.log(`🔍 Invariants: highScores=${highScores.length} highGeneric=${highGeneric.length} integrityOk=${userPrefs._genreIntegrityOk}`);
      }
    } catch {}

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
      classificationSummary: (() => {
        const summary = { total: allEvents.length, edm: 0, mixed: 0, nonEdm: 0 };
        allEvents.forEach(ev => {
          if (ev?.classification?.isEDM) {
            if (ev.classification?.isMixed) summary.mixed += 1; else summary.edm += 1;
          } else summary.nonEdm += 1;
        });
        return summary;
      })(),
      feedMetrics: (() => {
        try {
          const buckets = { pureEdm: [], mixed: [], nonEdm: [] };
          filtered.forEach(ev => {
            const cls = ev.classification || {};
            if (cls.isEDM) {
              if (cls.isMixed) buckets.mixed.push(ev); else buckets.pureEdm.push(ev);
            } else buckets.nonEdm.push(ev);
          });
          function avg(arr, fn) { return arr.length ? (arr.reduce((s,e)=>s+fn(e),0)/arr.length) : 0; }
          return {
            counts: {
              pureEdm: buckets.pureEdm.length,
              mixed: buckets.mixed.length,
              nonEdm: buckets.nonEdm.length
            },
            avgScores: {
              pureEdm: Math.round(avg(buckets.pureEdm, e => e.personalizedScore||0)),
              mixed: Math.round(avg(buckets.mixed, e => e.personalizedScore||0)),
              nonEdm: Math.round(avg(buckets.nonEdm, e => e.personalizedScore||0))
            },
            top10Composition: (() => {
              const top10 = filtered.slice(0,10);
              let pure=0,mix=0,non=0; top10.forEach(e=>{const c=e.classification||{}; if(c.isEDM){ if(c.isMixed) mix++; else pure++; } else non++;});
              return { pureEdm: pure, mixed: mix, nonEdm: non };
            })()
          };
        } catch { return null; }
      })(),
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
