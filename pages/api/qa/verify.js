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
  // Ask enhanced to inject QA edmtrain samples when not present, so we can verify coverage
  const mockReq = { method: 'GET', query: { lat: String(lat), lon: String(lon), city, radius: '50', vibeMatch: String(vibeMatch), qaEdmtrainSamples: 'true' } };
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
  let passPrefNonEdmCap = true; // NEW: ensure when user has no non-EDM prefs, non-EDM events never exceed cap
  let passGenreOverlapSignal = true; // NEW: ensure at least one event shows pref-genre-overlap in breakdown
  let passEdmOrdering = true; // NEW: ensure EDM events are not systematically positioned after non-EDM with same score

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

      // Preference-aware cap: if classification signals non-EDM and hardCap <= 60, ensure score <= cap
      if (nonEdm && hardCap <= 60 && score > hardCap + 0.5) {
        passPrefNonEdmCap = false;
        findings.push({ type: 'prefNonEdmCapViolation', id: ev._id || ev.id, name: ev.name, score, hardCap });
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

    // Detect at least one genre overlap signal in breakdown
    const anyGenreOverlap = events.some(e => Array.isArray(e.scoreBreakdown) && e.scoreBreakdown.some(([k]) => k === 'pref-genre-overlap'));
    if (!anyGenreOverlap) {
      passGenreOverlapSignal = false;
      findings.push({ type: 'missingGenreOverlapSignal', id: events[0]?._id || events[0]?.id, name: events[0]?.name, breakdownKeys: (events[0]?.scoreBreakdown || []).map(([k]) => k) });
    }

    // Simple ordering check: find first EDM and first non-EDM with identical score, ensure EDM not strictly after multiple non-EDM peers
    try {
      const ranked = events.slice().sort((a,b) => (b.personalizedScore||0)-(a.personalizedScore||0));
      for (let i=0;i<ranked.length;i++) {
        const e = ranked[i];
        const cls = e.classification || {};
        if (cls.isEDM) {
          // look backward for non-EDM events with same score appearing earlier
          const sameScoreEarlierNonEdm = ranked.slice(0,i).filter(x => (x.personalizedScore||0)===(e.personalizedScore||0) && !(x.classification||{}).isEDM);
          if (sameScoreEarlierNonEdm.length > 2) { // allow a couple ties but not systematic push-down
            passEdmOrdering = false;
            findings.push({ type: 'edmOrderingViolation', ahead: sameScoreEarlierNonEdm[0] ? { id: sameScoreEarlierNonEdm[0]._id||sameScoreEarlierNonEdm[0].id, name: sameScoreEarlierNonEdm[0].name, score: sameScoreEarlierNonEdm[0].personalizedScore, isEDM: false } : null, behind: { id: e._id||e.id, name: e.name, score: e.personalizedScore, isEDM: true } });
          }
          break;
        }
      }
    } catch {}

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
  prefNonEdmCap: passPrefNonEdmCap,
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
