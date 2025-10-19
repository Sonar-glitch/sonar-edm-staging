// /pages/api/events/recommendations.js
// This bridge file redirects requests to the correct endpoint based on what's available

import { getServerSession } from "next-auth/next";
import { authOptions } from "../auth/[...nextauth]";
import { scoreEvent } from "../../../utils/adaptiveScoring";
import { normalizeLocationObject, filterByHierarchicalLocation } from "../../../lib/locationRules";

// Set unlimited response size
export const config = {
  api: {
    responseLimit: false,
  },
};

export default async function handler(req, res) {
  try {
    // Check authentication, but allow public fallback (unauthenticated) to enhanced endpoint
    const session = await getServerSession(req, res, authOptions);
    const publicMode = !session;
    if (publicMode) {
      console.log('[recs] No session detected -> entering public fallback mode (forward to /api/events/enhanced)');
    }
    
  // Determine which API endpoint to use.
  // IMPORTANT: Prefer enhanced events for both authenticated and public users to ensure consistent, real data.
  // The experimental correlated-events endpoint can be opted into explicitly via ?experimental=1.
  let apiEndpoint = '/api/events/enhanced';
  const useExperimental = req.query?.experimental === '1';
  if (useExperimental && !publicMode) {
    try {
      require('../../api/events/correlated-events');
      apiEndpoint = '/api/events/correlated-events';
      console.log('Using experimental correlated-events API endpoint (opt-in)');
    } catch (e) {
      console.log('Experimental correlated-events not available, sticking with enhanced endpoint');
    }
  } else {
    if (publicMode) console.log('Public mode: using enhanced endpoint');
    else console.log('Authenticated: using enhanced endpoint (default)');
  }
    
    // Forward the request to the determined API endpoint
  // Derive base URL robustly (Heroku / production may not have NEXTAUTH_URL set)
  const inferredProto = req.headers['x-forwarded-proto'] || (process.env.VERCEL ? 'https' : 'http');
  const host = req.headers.host || 'localhost:3000';
  const envBase = process.env.NEXTAUTH_URL;
  // Avoid using a localhost base on production hosts
  let baseUrl = envBase && !/localhost/i.test(envBase) ? envBase.replace(/\/$/,'') : `${inferredProto}://${host}`;
  const apiUrl = `${baseUrl}${apiEndpoint}`;
  console.log(`Forwarding request to ${apiUrl} (adaptive=${req.query.adaptive})`);
    
    // Geo/local discovery: allow lat, lon, radiusKm – they'll be logged and later influence practical constraints weighting.
    const { lat, lon, radiusKm } = req.query;
    if (lat && lon) {
      console.log('Geo params received', { lat, lon, radiusKm: radiusKm || 'default' });
    }
    // Forward all query parameters, but ensure region alignment:
    // If no lat/lon provided and no explicit city, inject user's profile city
    const qs = new URLSearchParams(req.query);
    try {
      const profileBase = process.env.NEXTAUTH_URL && !/localhost/i.test(process.env.NEXTAUTH_URL)
        ? process.env.NEXTAUTH_URL.replace(/\/$/, '')
        : `${inferredProto}://${host}`;
      const prefRes = await fetch(`${profileBase}/api/user/profile`, { headers: { 'Cookie': req.headers.cookie||'' } });
      if (prefRes.ok) {
        const profile = await prefRes.json();
        const profileCity = profile?.profileLocation?.cityName || profile?.location?.city || profile?.city || '';
        if (!qs.has('lat') && !qs.has('lon') && !qs.has('city') && profileCity) {
          qs.set('city', String(profileCity));
        }
      }
    } catch(e) {
      // non-fatal; continue without injecting city
    }
    const queryString = qs.toString();
    const fullUrl = queryString ? `${apiUrl}?${queryString}` : apiUrl;
    
    // Make the request
    const response = await fetch(fullUrl, {
      method: req.method,
      headers: {
        'Content-Type': 'application/json',
        'Cookie': req.headers.cookie // Forward cookies for authentication
      },
      body: req.method !== 'GET' ? JSON.stringify(req.body) : undefined
    });
    
    // Get the response data
  const text = await response.text();
  let data;
  try { data = JSON.parse(text); } catch { data = { raw:text }; }
    console.log("API response structure:", Object.keys(data));
    
    // Check if the response has the correct event structure
    let events = [];
    
    if (data.events && Array.isArray(data.events)) {
      // If the API directly returns events array (from correlated-events.js)
      console.log(`Found ${data.events.length} events in data.events`);
      events = data.events;
    } else if (data.success && Array.isArray(data.events)) {
      // Format from index.js
      console.log(`Found ${data.events.length} events in data.success.events`);
      events = data.events;
    } else if (Array.isArray(data)) {
      // If the API returns just an array of events
      console.log(`Found ${data.length} events in direct array`);
      events = data;
    } else {
      console.log("Could not find events array in response:", data);
    }
    
  // Normalize event structure for frontend compatibility & attach location codes
    const normalizationLogs = [];
    const normalizedEvents = events.map(event => {
      const genres = Array.isArray(event.genres) ? event.genres.filter(Boolean) : [];
      const artists = Array.isArray(event.artists) ? event.artists.filter(Boolean) : (Array.isArray(event.performers) ? event.performers.map(p=>p.name||p).filter(Boolean) : []);
      // Preserve any potential ticket URLs / arrays for downstream pickBestTicketLink
      const urls = [
        event.url,
        event.ticketUrl,
        event.ticketLink,
        event.sourceUrl,
        ...(Array.isArray(event.urls)? event.urls:[]),
        event?.tickets?.url,
        event?.tickets?.purchaseUrl,
        event?.tickets?.ticketUrl
      ].filter(u=> typeof u==='string' && u.trim());
      // Build location normalization candidate (support various source shapes)
      const rawLoc = event.location || event.venue?.location || {
        city: event.city || event.venue?.city || event.venue?.cityName,
        state: event.state || event.venue?.state || event.venue?.stateCode || event.region,
        country: event.country || event.venue?.country || event.countryCode
      };
      const locCodes = normalizeLocationObject(rawLoc);
      const norm = {
        id: event.id || event._id || `evt_${Math.random().toString(36).slice(2,11)}`,
        name: event.name || event.title || 'Unnamed Event',
        artist: event.artist || event.name || event.title || null,
        venue: event.venue?.name || event.venue || 'Unknown Venue',
        location: event.venue?.location || event.location || null,
        locationCodes: locCodes,
        date: event.date || event.dateISO || event.dates?.start?.dateTime || new Date(Date.now() + 14*24*60*60*1000).toISOString(),
        dateISO: event.dateISO || event.date || event.dates?.start?.dateTime || null,
        price: event.price || (event.priceRanges ? event.priceRanges[0]?.min : 0) || 0,
        primaryGenre: event.primaryGenre || genres[0] || 'Electronic',
        genres,
        artists,
        urls,
        url: urls[0] || '',
        matchScore: event.matchScore || event.match || event.correlationScore || null, // avoid uniform artificial value
        geo: event.geo || null,
        sourceProvider: event.sourceProvider || event.provider || null
      };
      if (req.query.debug==='1') {
        normalizationLogs.push({ originalKeys:Object.keys(event), derived:{ id:norm.id, genresCount:genres.length, artistsCount:artists.length, urls:urls.length } });
      }
      return norm;
    });
    
    console.log(`Normalized ${normalizedEvents.length} events (location-coded)`);

    // Hierarchical location filtering based on user profile (if available)
    let userLocationTarget = null;
    try {
      // Lightweight user profile fetch for location codes (reuse taste-profile or dedicated endpoint if exists)
      const profileRes = await fetch(`${process.env.NEXTAUTH_URL || 'http://localhost:3000'}/api/user/profile`, { headers:{ 'Cookie': req.headers.cookie||'' } });
      if (profileRes.ok) {
        const profile = await profileRes.json();
        if (profile?.profileLocation) {
          const pl = profile.profileLocation;
          userLocationTarget = {
            cityCode: pl.cityCode || '',
            stateCode: pl.stateCode || '',
            countryCode: pl.countryCode || ''
          };
        } else if (profile?.location) {
          const locNorm = normalizeLocationObject(profile.location);
          userLocationTarget = {
            cityCode: locNorm.cityCode,
            stateCode: locNorm.stateCode,
            countryCode: locNorm.countryCode
          };
        }
      }
    } catch (e) {
      if (req.query.debug==='1') console.log('Location profile fetch failed (non-fatal):', e.message);
    }

  let locFilterMeta = null;
  let filteredEvents = normalizedEvents;
  let unclassifiedAppended = 0;
  let locationFallbackUsed = false;
    if (userLocationTarget && req.query.disableLocationCodes !== '1') {
      const { kept, tierCounts, expanded } = filterByHierarchicalLocation(normalizedEvents, userLocationTarget, 12);
      filteredEvents = kept;
      // Identify unclassified events (missing country/city codes)
      const unclassified = normalizedEvents.filter(e => !e.locationCodes?.countryCode || !e.locationCodes?.cityCode);
      // Append unclassified AFTER classified set for audit (deprioritized)
      if (unclassified.length) {
        unclassified.forEach(u => { u.locationTier = 'unclassified'; });
        filteredEvents = [...filteredEvents, ...unclassified];
        unclassifiedAppended = unclassified.length;
      }
      locFilterMeta = { target: userLocationTarget, tierCounts, expanded, totalBefore: normalizedEvents.length, classifiedAfter: kept.length, totalAfter: filteredEvents.length, unclassifiedAppended };
      if (req.query.debug==='1') console.log('Location hierarchical filtering meta:', locFilterMeta);
    }
    
    // If no events after location filtering, gracefully fall back to unfiltered normalized set
    if (filteredEvents.length === 0) {
      console.warn("No events after hierarchical location filter – falling back to normalized set");
      filteredEvents = normalizedEvents;
      locationFallbackUsed = true;
      if (locFilterMeta) locFilterMeta.fallback = true;
    }
    
    if (req.query.adaptive === '1') {
      // Fetch user taste profile lightweight (best effort)
      let userTasteProfile = {};
      try {
        const tasteRes = await fetch(`${process.env.NEXTAUTH_URL || 'http://localhost:3000'}/api/user/taste-profile`, {
          headers: { 'Cookie': req.headers.cookie || '' }
        });
        if (tasteRes.ok) userTasteProfile = await tasteRes.json();
      } catch (e) { console.log('Adaptive: taste profile fetch failed', e.message); }

  const enriched = filteredEvents.map(ev => {
        // Normalize location to text for scoring safety
        const locationText = (typeof ev.location === 'object' && ev.location)
          ? [
              ev.location.city || ev.location.town || ev.location.municipality || ev.location.name,
              ev.location.state || ev.location.stateCode || ev.location.region || ev.location.province,
              ev.location.country || ev.location.countryCode
            ].filter(Boolean).join(', ')
          : (ev.location || '');
        const scored = scoreEvent(userTasteProfile, {
          id: ev.id,
            primaryGenre: ev.primaryGenre,
            genres: ev.genres && ev.genres.length ? ev.genres : [ev.primaryGenre].filter(Boolean),
            artists: ev.artists || [],
            price: ev.price,
            location: locationText,
            date: ev.date
        });
        // Attach geo context meta if user requested geo filtering (placeholder logic for now)
        if (lat && lon) {
          if (scored?.components?.practical_constraints) {
            scored.components.practical_constraints.geo_context = { request: { lat, lon, radiusKm: radiusKm || null } };
          }
        }
        // Attach location match tier (already computed earlier) for transparency
        const locTierValue = ev.__locTier || ev.locationTier || null;
        if (locTierValue && scored?.components?.practical_constraints) {
          scored.components.practical_constraints.location_tier = locTierValue;
        }
        return { ...ev, locationTier: locTierValue, adaptiveScore: Math.round(scored.final_score * 100), adaptiveMeta: scored };
      });
      console.log(`API returning ${enriched.length} events with adaptive scoring${locationFallbackUsed ? ' (location fallback)' : ''}`);
      return res.status(200).json({
        events: enriched,
        count: enriched.length,
        source: data.source || apiEndpoint,
        localDiscovery: !!(lat && lon),
        adaptive: true,
        locationFiltering: locFilterMeta,
        locationFallbackUsed,
        debug: req.query.debug==='1'? { normalizationLogs } : undefined
      });
    }

  console.log(`API returning ${filteredEvents.length} normalized events (legacy scoring + location filter${locationFallbackUsed ? ' + fallback' : ''})`);
    // Provide a basic adaptiveScore alias so frontend filters (minMatchScore) still function, mapping legacy matchScore if present.
    const withScore = filteredEvents.map(e=> ({
      ...e,
      locationTier: e.__locTier || e.locationTier || null,
      adaptiveScore: e.adaptiveScore != null ? e.adaptiveScore : (e.matchScore != null ? e.matchScore : (e.correlationScore || 0))
    }));
    return res.status(200).json({
      events: withScore,
      count: withScore.length,
      source: data.source || apiEndpoint,
      adaptive: false,
      localDiscovery: !!(lat && lon),
      locationFiltering: locFilterMeta,
      locationFallbackUsed,
      debug: req.query.debug==='1'? { normalizationLogs } : undefined
    });
    
  } catch (error) {
  console.error("API Bridge Error:", error);
    
    // Provide fallback events even on error
    let fallbackEvents = [
      {
        id: 'fb-1',
        name: 'Techno Dreamscape',
        venue: 'Warehouse 23',
        location: 'New York',
        date: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString(),
        price: 45,
        primaryGenre: 'Techno',
        matchScore: 92
      },
      {
        id: 'fb-2',
        name: 'Deep House Journey',
        venue: 'Club Echo',
        location: 'Brooklyn',
        date: new Date(Date.now() + 14 * 24 * 60 * 60 * 1000).toISOString(),
        price: 35,
        primaryGenre: 'Deep House',
        matchScore: 85
      }
    ];

    // If adaptive requested attempt to enrich fallback so UI isn't all 0%
    try {
      if (req.query.adaptive === '1'){
        // Minimal pseudo user taste fetch (best effort)
        let userTasteProfile = {};
        try {
          const tRes = await fetch(`${process.env.NEXTAUTH_URL || `${req.headers['x-forwarded-proto']||'http'}://${req.headers.host}`}/api/user/taste-profile`, { headers:{ Cookie: req.headers.cookie||'' }});
          if (tRes.ok) userTasteProfile = await tRes.json();
        } catch {}
        fallbackEvents = fallbackEvents.map(ev => {
          const locationText = typeof ev.location === 'object' ? [ev.location?.city||ev.location?.name, ev.location?.state||ev.location?.stateCode, ev.location?.country||ev.location?.countryCode].filter(Boolean).join(', ') : (ev.location||'');
          const scored = scoreEvent(userTasteProfile, { id:ev.id, primaryGenre: ev.primaryGenre, genres:[ev.primaryGenre], artists:[], price:ev.price, location:locationText, date:ev.date });
          return { ...ev, adaptiveScore: Math.round(scored.final_score*100), adaptiveMeta: scored };
        });
      }
    } catch (enrichErr){ console.warn('Failed to enrich fallback events adaptively', enrichErr.message); }
    
    return res.status(200).json({
      events: fallbackEvents,
      count: fallbackEvents.length,
      source: 'error-fallback',
      error: error.message,
      adaptive: req.query.adaptive === '1'
    });
  }
}