// Enhanced Events API with Spotify/Apple Music Integration
// GET /api/events/enhanced - Returns events with rich music API data

import { connectToDatabase } from '@/lib/mongodb';

// Enhanced Events API that integrates all improvements:
// 1. Fixed frontend fallback
// 2. Spotify/Apple Music APIs  
// 3. Existing Essentia worker integration

const musicApiService = require('../../../lib/musicApiService');
const essentiaIntegration = require('../../../lib/essentiaIntegration');

// Heuristic fallback scoring to ensure dynamic scores even with sparse data
export function computeFallbackScore(event, userPrefs = {}) {
  try {
    const name = (event?.name || '').toLowerCase();
    const desc = (event?.description || '').toLowerCase();
    const full = `${name} ${desc}`;
    const venueName = (typeof event?.venue === 'object' ? (event.venue?.name || '') : (event?.venue || '')).toLowerCase();
    const genres = Array.isArray(event?.genres) ? event.genres.map(String) : [];
    const artists = Array.isArray(event?.artists) ? event.artists : [];
    const provider = (event?.source || event?.provider || '').toLowerCase();

    // Music heuristics
    const musicHints = ['dj','music','concert','festival','electronic','house','techno','edm','dance','club','live','artist'];
    const nonMusicHints = ['museum','exhibition','tour','historic','theatre tour','castle'];
    const hasMusicHint = musicHints.some(k => full.includes(k) || venueName.includes(k));
    const hasNonMusic = nonMusicHints.some(k => full.includes(k));
    const knownMusicProvider = ['edmtrain','songkick','bandsintown','ticketmaster','residentadvisor','ra.co'].some(p => provider.includes(p));
    // EDM vs non-EDM classification using genres and common labels
    const edmKeywords = ['electronic','edm','house','techno','trance','dubstep','drum & bass','dnb','bass','rave','electro','progressive','melodic'];
    const nonEdmKeywords = ['rock','indie','pop','r&b','hip hop','hip-hop','country','jazz','classical','folk','blues','metal','reggae'];
    const genresLower = genres.map(g => String(g).toLowerCase());
    const hasEDMGenre = genresLower.some(g => edmKeywords.some(k => g.includes(k)));
    const hasNonEDMGenre = genresLower.some(g => nonEdmKeywords.some(k => g.includes(k)));

    // Base from event evidence
    let score = 35;
    if (hasMusicHint || knownMusicProvider) score += 20;
    if (genres.length > 0) score += Math.min(15, genres.length * 3);
    if (artists.length > 0) score += Math.min(15, artists.length * 4);
    if (venueName.includes('club') || venueName.includes('hall') || venueName.includes('theatre') || venueName.includes('arena')) score += 6;
    if (hasNonMusic && !hasMusicHint && !knownMusicProvider && artists.length === 0 && genres.length === 0) score -= 20;

    // Strongly prefer EDM when user has no explicit non-EDM preferences
    const preferredGenres = Array.isArray(userPrefs?.preferredGenres) ? userPrefs.preferredGenres.map(g => String(g).toLowerCase()) : [];
    const userAllowsNonEdm = preferredGenres.some(g => nonEdmKeywords.some(k => g.includes(k)));
    if (!userAllowsNonEdm) {
      if (hasNonEDMGenre && !hasEDMGenre) {
        // Non-EDM event with no EDM tags: heavy penalty and hard cap
        score -= 25;
        score = Math.min(score, 55);
      } else if (!hasEDMGenre && !hasMusicHint) {
        // Unknown genre and no EDM signals: softer cap
        score = Math.min(score, 60);
      }
    }

    // Timing
    const now = new Date();
    const dt = event?.date ? new Date(event.date) : null;
    if (dt && !isNaN(dt)) {
      const days = Math.ceil((dt - now) / (1000*60*60*24));
      if (days >= 0 && days <= 7) score += 7;
      else if (days <= 30) score += 4;
      else score += 2;
    }

    // Preferences influence (lightweight)
    if (preferredGenres.length > 0 && genres.length > 0) {
      const overlap = genres.map(g => g.toLowerCase()).filter(g => preferredGenres.includes(g));
      if (overlap.length > 0) score += Math.min(10, overlap.length * 4);
    }
    const preferredVenues = Array.isArray(userPrefs?.preferredVenues) ? userPrefs.preferredVenues.map(String) : [];
    if (preferredVenues.length > 0 && venueName) {
      if (preferredVenues.some(v => venueName.includes(v.toLowerCase()))) score += 6;
    }

    // Clamp
  score = Math.max(10, Math.min(96, Math.round(score)));
  return score;
  } catch {
    return 50;
  }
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
    try {
      if (req.query.userEmail) {
        const { db } = await connectToDatabase();
        const profile = await db.collection('userProfiles').findOne({ email: String(req.query.userEmail).toLowerCase() });
        userPrefs = profile?.preferences || {};
      }
    } catch {}
    const withScores = baseEvents.map(ev => {
      const existing = Number.isFinite(ev.personalizedScore) ? ev.personalizedScore : (Number.isFinite(ev.matchScore) ? ev.matchScore : null);
      const fallback = existing === null ? computeFallbackScore(ev, userPrefs) : existing;
      return {
        ...ev,
        personalizedScore: fallback,
        classification: {
          provider: (ev?.source || ev?.provider || null),
          genres: Array.isArray(ev?.genres) ? ev.genres : [],
          isEDM: Array.isArray(ev?.genres) ? ev.genres.some(g => /electronic|edm|house|techno|trance|dubstep|drum|bass|rave|electro|progressive|melodic/i.test(String(g))) : false
        }
      };
    });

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
        const enhancedEvent = {
          ...event,
          originalScore: event.personalizedScore || 0,
          personalizedScore: enhancement.enhancedScore,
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

    const allEvents = [...enhancedEvents, ...remainingEvents];

    // Optional: apply vibeMatch threshold filtering if requested
    const minVibe = parseInt(vibeMatch) || 0;
    let filtered = allEvents;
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
