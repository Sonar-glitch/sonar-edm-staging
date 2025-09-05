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
    const mockReq = { method: 'GET', query: { lat: String(lat), lon: String(lon), city, radius: '50', vibeMatch: String(vibeMatch) } };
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
      if (!genresOk || !seasonalOk || !soundOk) {
        passTasteData = false;
        findings.push({ type: 'tasteDataMissing', id: ev._id || ev.id, name: ev.name, genresOk, seasonalOk, soundOk });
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

    // Summary
    const summary = {
      request: { lat, lon, city, vibeMatch },
      totals: { scanned: events.length },
      checks: {
        nonEdmCap: passNonEdmCap,
        venueResolved: passVenues,
        soldOutBoolean: passSoldOutShape,
        tasteDataPresent: passTasteData,
        userProfileNormalized: passUserProfile
      },
      findings
    };

    return res.status(200).json(summary);
  } catch (err) {
    return res.status(500).json({ error: 'QA_VERIFY_FAILED', message: err?.message || String(err) });
  }
}
