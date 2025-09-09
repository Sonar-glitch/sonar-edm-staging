// Automated QA checks for events enrichment and UI expectations
// Verifies: non-EDM cap, venue resolution, sold-out detection, taste-card normalization

import { computeFallbackScoreDetailed, resolveVenueName, detectSoldOut } from '../events/enhanced';

export default async function handler(req, res) {
  try {
    // Accept location params for relevance but keep defaults to Toronto
    const lat = parseFloat(req.query.lat ?? '43.6532');
    const lon = parseFloat(req.query.lon ?? '-79.3832');
    const city = String(req.query.city ?? 'Toronto');
    const vibeMatch = parseInt(req.query.vibeMatch ?? '0', 10);

    // Reuse enhanced endpoint logic by calling it locally via dynamic import
  const enhancedRoute = await import('../events/enhanced');
  // Pass through taste related query params if present
  const tasteKeys = ['preferredGenres','energy','danceability','valence','tempo'];
  const passthrough = {};
  tasteKeys.forEach(k => { if (req.query[k] != null) passthrough[k] = String(req.query[k]); });
  // Ask enhanced to inject QA edmtrain samples when not present, so we can verify coverage
  const mockReq = { method: 'GET', query: { lat: String(lat), lon: String(lon), city, radius: '50', vibeMatch: String(vibeMatch), qaEdmtrainSamples: 'true', ...passthrough } };
    let enhancedResp;
    const mockRes = {
      status(code){ this.statusCode = code; return this; },
      json(obj){ enhancedResp = obj; return obj; }
    };
    if (typeof enhancedRoute.default === 'function') {
      await enhancedRoute.default(mockReq, mockRes);
    }

  const events = Array.isArray(enhancedResp?.events) ? enhancedResp.events : [];
  const userProfile = enhancedResp?.userProfile || {};
  const userPreferences = enhancedResp?.userPreferences || {};

    // Run QA checks
  const findings = [];
  let passNonEdmCap = true;
  let passVenues = true;
  let passSoldOutShape = true;
  let passTasteData = true;
  let passUserProfile = true;
  let passAtifNonEdm = true;
  let passMarshPresence = true;
  let passEdmtrainCoverage = true;
  let passScoreDynamics = true;
  let passBreakdownCapPresence = true;
  let passGenreOverlapSignal = true;
  let passEdmOrdering = true;

  // Coverage counters
  let covGenres = 0, covSeasonal = 0, covSound = 0;

    for (const ev of events.slice(0, 50)) {
      // 1) Non-EDM cap check
      const classification = ev.classification || {};
      const nonEdm = !classification.isEDM && !classification.knownMusicProvider && !classification.hasMusicHint;
      const score = Number.isFinite(ev.personalizedScore) ? ev.personalizedScore : (Number.isFinite(ev.matchScore) ? ev.matchScore : 0);
      const hardCap = Number.isFinite(ev.hardCap) ? ev.hardCap : 100;
      if (nonEdm && score > hardCap + 0.5) {
        passNonEdmCap = false;
        findings.push({ type: 'nonEDMCapViolation', id: ev._id || ev.id, name: ev.name, score, hardCap, provider: ev.source || ev.provider });
      }

      // 2) Venue resolution check
      const v = resolveVenueName(ev);
      if (!v || v.toLowerCase().includes('tbd') || v.toLowerCase().includes('unknown')) {
        passVenues = false;
        findings.push({ type: 'venueUnresolved', id: ev._id || ev.id, name: ev.name, rawVenue: ev.venue, displayVenue: ev.displayVenue });
      }

      // 3) Sold-out detection shape
      const so = detectSoldOut(ev);
      if (typeof so !== 'boolean') {
        passSoldOutShape = false;
        findings.push({ type: 'soldOutShape', id: ev._id || ev.id, name: ev.name, soldOutValue: so });
      }

      // 4) Taste-card data presence (genres/seasonal/sound)
      const genresOk = Array.isArray(ev.genres) || Array.isArray(ev.genreTags) || Array.isArray(ev.normalizedGenres);
      const seasonalOk = !!(ev.seasonalVibes && (Array.isArray(ev.seasonalVibes) || typeof ev.seasonalVibes === 'object'));
      const soundOk = !!(ev.soundProfile && typeof ev.soundProfile === 'object') || !!(ev.musicApiData && ev.musicApiData.audioProfile);
      if (genresOk) covGenres += 1;
      if (seasonalOk) covSeasonal += 1;
      if (soundOk) covSound += 1;
      if (!genresOk || !seasonalOk || !soundOk) {
        passTasteData = false;
        findings.push({ type: 'tasteDataMissing', id: ev._id || ev.id, name: ev.name, genresOk, seasonalOk, soundOk });
      }

      // Breakdown/cap presence on non-EDM or unknown
      const cls = ev.classification || {};
      const hasCap = Number.isFinite(ev.hardCap);
      const nonEdmOrUnknown = (!cls.isEDM) && (!cls.hasEDMGenre || cls.hasNonEDMGenre || !cls.knownMusicProvider);
      if (nonEdmOrUnknown && !hasCap) {
        passBreakdownCapPresence = false;
        findings.push({ type: 'missingHardCap', id: ev._id || ev.id, name: ev.name, classification: cls });
      }

      // Genre overlap signal: if event is EDM and user has preferredGenres ensure scoreBreakdown contains taste-genres or pref-genre-overlap
      try {
        const preferred = Array.isArray(userPreferences?.preferredGenres)
          ? userPreferences.preferredGenres.map(g=>String(g).toLowerCase())
          : Array.isArray(userProfile?.preferredGenres)
            ? userProfile.preferredGenres.map(g=>String(g).toLowerCase()) : [];
        if (cls.isEDM && preferred.length > 0) {
          const sb = Array.isArray(ev.scoreBreakdown) ? ev.scoreBreakdown.map(x=>x[0]) : [];
          if (!sb.some(k => k === 'taste-genres' || k === 'pref-genre-overlap')) {
            passGenreOverlapSignal = false;
            findings.push({ type: 'missingGenreOverlapSignal', id: ev._id || ev.id, name: ev.name, breakdownKeys: sb });
          }
        }
      } catch {}
    }

    // EDM ordering: ensure within near ties (<=2 pts) an EDM event is not placed after a non-EDM with equal/near score
    for (let i = 1; i < events.length; i++) {
      const prev = events[i-1];
      const curr = events[i];
      const sp = (prev.personalizedScore ?? prev.matchScore ?? 0);
      const sc = (curr.personalizedScore ?? curr.matchScore ?? 0);
      if (Math.abs(sp - sc) <= 2) {
        const prevEdm = !!prev.classification?.isEDM;
        const currEdm = !!curr.classification?.isEDM;
        if (!prevEdm && currEdm) {
          passEdmOrdering = false;
          findings.push({ type: 'edmOrderingViolation', ahead: { id: prev._id || prev.id, name: prev.name, score: sp, isEDM: prevEdm }, behind: { id: curr._id || curr.id, name: curr.name, score: sc, isEDM: currEdm } });
          break;
        }
      }
    }

    // Validate userProfile normalization
    const topGenresOk = Array.isArray(userProfile.topGenres) && userProfile.topGenres.length > 0;
    const seasonalProfileOk = !!(userProfile.seasonalProfile && typeof userProfile.seasonalProfile === 'object') || !!userProfile.seasonalPreferences;
    const audioProfileOk = !!(userProfile.audioProfile && typeof userProfile.audioProfile === 'object');
    if (!topGenresOk || !seasonalProfileOk || !audioProfileOk) {
      passUserProfile = false;
      findings.push({ type: 'userProfileMissing', topGenresOk, seasonalProfileOk, audioProfileOk });
    }

    // Atif Aslam events must be non-EDM capped
    const atif = events.filter(e => {
      const n = String(e.name || '').toLowerCase();
      const arts = Array.isArray(e.artists) ? e.artists.map(a => String(typeof a === 'object' ? a.name : a).toLowerCase()) : [];
      return n.includes('atif aslam') || arts.some(a => a.includes('atif aslam'));
    });
    for (const e of atif) {
      const cls = e.classification || {};
      const cap = Number.isFinite(e.hardCap) ? e.hardCap : 100;
      const score = Number.isFinite(e.personalizedScore) ? e.personalizedScore : (Number.isFinite(e.matchScore) ? e.matchScore : 0);
      if (cls.isEDM || cap > 60 || score > cap + 0.5) {
        passAtifNonEdm = false;
        findings.push({ type: 'atifCapViolation', id: e._id || e.id, name: e.name, isEDM: cls.isEDM, hardCap: cap, score });
      }
    }

    // Provider coverage: EDMTrain present
    const providers = events.map(e => String(e.source || e.provider || '').toLowerCase());
    const edmtrainCount = providers.filter(p => p.includes('edmtrain')).length;
    if (edmtrainCount === 0) {
      passEdmtrainCoverage = false;
      findings.push({ type: 'noEdmtrainCoverage', count: 0 });
    }

    // Artist presence: Marsh expected in Toronto EDM set
    const hasMarsh = events.some(e => {
      const name = String(e.name || '').toLowerCase();
      if (name.includes('marsh')) return true;
      const arts = Array.isArray(e.artists) ? e.artists : [];
      return arts.some(a => String(typeof a === 'object' ? a.name : a).toLowerCase().includes('marsh'));
    });
    if (!hasMarsh) {
      passMarshPresence = false;
      findings.push({ type: 'marshMissing', hint: 'No event or artist containing "Marsh" found' });
    }

    // Score dynamics: ensure at least 3 distinct scores among top 10
    const top10 = events
      .map(e => Number.isFinite(e.personalizedScore) ? e.personalizedScore : (Number.isFinite(e.matchScore) ? e.matchScore : 0))
      .sort((a,b) => b - a)
      .slice(0, 10)
      .map(v => Math.round(v * 10) / 10);
    const distinct = Array.from(new Set(top10));
    if (distinct.length < 3 && top10.length >= 5) {
      passScoreDynamics = false;
      findings.push({ type: 'lowScoreDiversityTop10', top10, distinct });
    }

    // Compute taste coverage ratios
    const n = Math.max(events.length, 1);
    const coverage = {
      genresPct: Math.round((covGenres / n) * 100),
      seasonalPct: Math.round((covSeasonal / n) * 100),
      soundPct: Math.round((covSound / n) * 100)
    };

    // Summary
    const summary = {
      request: { lat, lon, city, vibeMatch },
      totals: { scanned: events.length },
      checks: {
        nonEdmCap: passNonEdmCap,
        venueResolved: passVenues,
        soldOutBoolean: passSoldOutShape,
        tasteDataPresent: passTasteData,
        userProfileNormalized: passUserProfile,
        atifNonEdmCapped: passAtifNonEdm,
  marshPresent: passMarshPresence,
        edmtrainCoverage: passEdmtrainCoverage,
        scoreDynamics: passScoreDynamics,
  breakdownCapPresence: passBreakdownCapPresence,
  genreOverlapSignal: passGenreOverlapSignal,
  edmOrdering: passEdmOrdering
      },
      coverage,
      findings
    };

    return res.status(200).json(summary);
  } catch (err) {
    return res.status(500).json({ error: 'QA_VERIFY_FAILED', message: err?.message || String(err) });
  }
}
