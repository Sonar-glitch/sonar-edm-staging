// PRESERVES: All existing functionality and UI theme
// ADDS: Custom themed tooltips, weekly delta indicators, comprehensive data source info
// REMOVES: Redundant red section as requested

import { useState, useEffect, useCallback, useRef } from 'react';
import { normalizeDashboardPayload } from '../utils/normalizeTaste';
import { useSession, signOut } from 'next-auth/react';
import dynamic from 'next/dynamic';
import styles from '../styles/EnhancedPersonalizedDashboard.module.css';

// Dynamic imports for components (PRESERVED)
const Top5GenresSpiderChart = dynamic(() => import('./Top5GenresSpiderChart'), { ssr: false });
const CompactSeasonalVibes = dynamic(() => import('./CompactSeasonalVibes'), { ssr: false });
const SoundCharacteristics = dynamic(() => import('./SoundCharacteristics'), { ssr: false });
const EnhancedEventList = dynamic(() => import('./EnhancedEventList'), { ssr: false });
const EnhancedLocationSearch = dynamic(() => import('./EnhancedLocationSearch'), { ssr: false });
const TasteCollectionProgress = dynamic(() => import('./TasteCollectionProgress'), { ssr: false });
const ConfidenceIndicator = dynamic(() => import('./ConfidenceIndicator'), { ssr: false });
const UserProfileButton = dynamic(() => import('./UserProfileButton'), { ssr: false });
const UserEventSuggestForm = dynamic(() => import('./UserEventSuggestForm'), { ssr: false });
const KpiFreshnessPanel = dynamic(() => import('./KpiFreshnessPanel'), { ssr: false });

export default function EnhancedPersonalizedDashboard({ disableInternalAuthGate = false }) {
  const { data: session, status } = useSession();
  const [dashboardData, setDashboardData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  // 🎵 NEW: Taste collection and events loading states
  const [tasteCollectionStatus, setTasteCollectionStatus] = useState('checking');
  const [eventsLoadingStatus, setEventsLoadingStatus] = useState('pending');
  const [isDemoMode, setIsDemoMode] = useState(false); // Track if using demo data
  const [showAddEvent, setShowAddEvent] = useState(false);
  const [isAdmin, setIsAdmin] = useState(false);

  // ENHANCED: Data source tracking with weekly deltas
  const [dataSources, setDataSources] = useState({
    spotify: { isReal: false, error: 'MOCK_DATA_ACTIVE', lastFetch: null },
    soundstat: { isReal: false, error: 'ZERO_QUERIES', lastFetch: null },
    events: { isReal: false, error: 'API_ERROR', lastFetch: null },
    seasonal: { isReal: false, error: 'STATIC_DATA', lastFetch: null }
  });

  // Weekly delta tracking state with initial demo data
  const [weeklyDeltas, setWeeklyDeltas] = useState({
    genres: {
      'melodic techno': { change: 5, direction: 'up' },
      'melodic house': { change: 2, direction: 'up' },
      'progressive house': { change: 10, direction: 'up' },
      'organic house': { change: -3, direction: 'down' },
      'techno': { change: 1, direction: 'up' }
    },
    soundCharacteristics: {
      energy: { change: 3, direction: 'up' },
      danceability: { change: 2, direction: 'up' },
      positivity: { change: -1, direction: 'down' },
      acoustic: { change: 1, direction: 'up' }
    }
  });

  // NEW: Tooltip state management
  const [activeTooltip, setActiveTooltip] = useState(null);
  const [tooltipPosition, setTooltipPosition] = useState({ x: 0, y: 0 });

  // Event filter state management
  const [userLocation, setUserLocation] = useState(null);
  // Track the location shown in the search component to avoid UI vs fetch mismatch
  const [selectedLocation, setSelectedLocation] = useState(null);
  const [eventFilters, setEventFilters] = useState({
  // Default vibe match set to 50% per requirements
  vibeMatch: 50,
    location: null
  });
  // Collect debug data from EnhancedEventList for surface QA
  const [eventsDebug, setEventsDebug] = useState(null);
  // Refs for geolocation gating
  const locationInitializedRef = useRef(false);
  const geoInProgressRef = useRef(false);

  useEffect(() => {
    // 🔐 SIMPLIFIED: Only check onboarding for authenticated users
    if (session) {
      console.log('🔐 User is authenticated:', session.user.email);
  try { if (typeof window !== 'undefined') { window.tikoUserEmail = session.user.email; } } catch {}
      checkTasteCollectionStatus();
      // Basic admin detection (reuse admin status endpoint if exists)
      fetch('/api/admin/status').then(r=>r.json()).then(d=> setIsAdmin(!!d?.isAdmin)).catch(()=>setIsAdmin(false));
    } else {
      console.log('🔐 User is NOT authenticated - showing sign-in prompt');
      // For unauthenticated users, don't load any data - just show sign-in
      setLoading(false);
      setTasteCollectionStatus('completed'); // Skip onboarding entirely
    }
  }, [session]);

  // 🎵 FIXED: Check taste collection status without redirect loop
  const checkTasteCollectionStatus = async () => {
    try {
      const response = await fetch('/api/user/dashboard-status');
      if (response.ok) {
        const data = await response.json();
        const status = data.status;
        
        console.log('🎵 Dashboard status:', status);
        
        // 🎯 FIXED: Only redirect if user explicitly needs onboarding AND doesn't have any profile data
        // Prevent redirect loop by checking if we're already in demo mode or have shown onboarding
        if (status.showTasteLoader && status.isFirstLogin && !isDemoMode && !localStorage.getItem('onboarding_attempted')) {
          console.log('🔄 Redirecting first-time user to onboarding page');
          localStorage.setItem('onboarding_attempted', 'true');
          window.location.href = '/onboarding';
          return;
        }
        
        // For returning users or users who have attempted onboarding, set status to completed
        setTasteCollectionStatus('completed');
        
        // If no real profile data exists, enable demo mode
        if (!status.userHasProfile || status.userType === 'guest') {
          console.log('🎭 No real profile data found, enabling demo mode');
          setIsDemoMode(true);
        }
        
        if (status.showEventsLoader) {
          setEventsLoadingStatus('loading');
        } else {
          setEventsLoadingStatus('loaded');
        }
        
        // Load dashboard data for returning users and unauthenticated users
        await loadDashboardData();
        loadWeeklyDeltas();
        // autoDetectLocation removed (user gesture required)
        
      } else {
        // Fallback: load dashboard normally and set status to completed
        setTasteCollectionStatus('completed');
        setIsDemoMode(true); // Enable demo mode on API failure
        await loadDashboardData();
        loadWeeklyDeltas();
        // autoDetectLocation removed
      }
    } catch (error) {
      console.error('Error checking dashboard status:', error);
      // Fallback: load dashboard normally and set status to completed
      setTasteCollectionStatus('completed');
      setIsDemoMode(true); // Enable demo mode on error
      await loadDashboardData();
      loadWeeklyDeltas();
      // autoDetectLocation removed
    }
  };

  // User-initiated geolocation request (replaces autoDetectLocation)
  const requestBrowserLocation = async () => {
    if (geoInProgressRef.current) return;
    geoInProgressRef.current = true;
    try {
      if (navigator.permissions?.query) {
        try { navigator.permissions.query({ name: 'geolocation' }).then(r => console.log('🌍 Permission state:', r.state)); } catch(e) {}
      }
      if (navigator.geolocation) {
        navigator.geolocation.getCurrentPosition(
          async (position) => {
            try {
              const response = await fetch(`/api/location/reverse-geocode?lat=${position.coords.latitude}&lon=${position.coords.longitude}`);
              if (response.ok) {
                const locationData = await response.json();
                console.log('🌍 [Dashboard] Browser location detected:', locationData);
                setUserLocation(locationData);
                setEventFilters(prev => ({ ...prev, location: locationData }));
                geoInProgressRef.current = false;
                return;
              }
            } catch(err) { console.error('🌍 Reverse geocoding failed:', err); }
            const fallbackLocation = { latitude: position.coords.latitude, longitude: position.coords.longitude, city: 'Your Location', country: 'Unknown', region: 'Unknown' };
            setUserLocation(fallbackLocation);
            setEventFilters(prev => ({ ...prev, location: fallbackLocation }));
            geoInProgressRef.current = false;
          },
          (error) => {
            console.log('🌍 [Dashboard] Geolocation failed:', error.message);
            geoInProgressRef.current = false;
            tryIPLocation();
          },
          { timeout: 10000, enableHighAccuracy: false }
        );
      } else {
        console.log('🌍 [Dashboard] Geolocation unsupported, trying IP');
        tryIPLocation();
        geoInProgressRef.current = false;
      }
    } catch(error) {
      console.error('🌍 [Dashboard] Location request error:', error);
      useTorontoFallback();
      geoInProgressRef.current = false;
    }
  };

  // Method 2: IP-based location detection
  const tryIPLocation = async () => {
    try {
      const response = await fetch('/api/user/get-location');
      if (response.ok) {
        const locationData = await response.json();
        console.log('🌍 [Dashboard] IP location detected:', locationData);
        setUserLocation(locationData);
        setEventFilters(prev => ({
          ...prev,
          location: locationData
        }));
      } else {
        throw new Error('IP location API failed');
      }
    } catch (error) {
      console.log('🌍 [Dashboard] IP location failed:', error.message);
      useTorontoFallback();
    }
  };

  // Method 3: Toronto fallback
  const useTorontoFallback = () => {
    const torontoLocation = {
      city: 'Toronto',
      region: 'Ontario', 
      country: 'Canada',
      latitude: 43.6532,
      longitude: -79.3832,
      lat: 43.6532,
      lon: -79.3832
    };
    console.log('🌍 [Dashboard] Using Toronto fallback location');
    setUserLocation(torontoLocation);
    setEventFilters(prev => ({
      ...prev,
      location: torontoLocation
    }));
  };

  // ⚡ PERFORMANCE-OPTIMIZED: Load dashboard data using cached profile
  const loadDashboardData = async () => {
    try {
      setLoading(true);

      // � CLIENT CACHE (sessionStorage) to prevent refetch on tab switch within same session
      if (typeof window !== 'undefined') {
        const CACHE_KEY = 'tiko_dashboard_cache_v1';
        const raw = sessionStorage.getItem(CACHE_KEY);
        if (raw) {
            try {
              const cachedObj = JSON.parse(raw);
              // 5 min TTL client-side
              if (Date.now() - cachedObj._ts < 5 * 60 * 1000 && cachedObj.payload) {
                console.log('⚡ Using client cached dashboard payload');
                try {
                  const norm = normalizeDashboardPayload(cachedObj.payload);
                  setDashboardData(norm);
                } catch (normErr) {
                  console.warn('⚠️ Normalization (cache) failed:', normErr.message);
                  setDashboardData(cachedObj.payload);
                }
                // Re-run real data detection quickly
                const p = cachedObj.payload;
                const isRealSpotifyData = p.dataSources?.spotify?.isReal === true;
                const isRealSoundData = p.dataSources?.soundstat?.isReal === true;
                const isRealSeasonalData = p.dataSources?.seasonal?.isReal === true;
                const hasGenres = Array.isArray(p.genreProfile?.topGenres) && p.genreProfile.topGenres.length > 0;
                const tracksAnalyzed = p.genreProfile?.tracksAnalyzed || p.soundCharacteristics?.tracksAnalyzed || 0;
                const realSourcesCount = [isRealSpotifyData, isRealSoundData, isRealSeasonalData].filter(Boolean).length;
                const allSourcesNonReal = realSourcesCount === 0;
                if (!(allSourcesNonReal && (!hasGenres || tracksAnalyzed === 0))) {
                  setIsDemoMode(false);
                }
                setLoading(false);
                return; // Skip network fetch
              }
            } catch (e) {
              console.warn('Client cache parse failed', e.message);
            }
        }
      }

      // �🚀 FAST LOADING: Use cached profile data instead of live Spotify calls
      const tasteResponse = await fetch('/api/user/cached-dashboard-data');
      if (!tasteResponse.ok) {
        throw new Error(`Cached dashboard API error: ${tasteResponse.status}`);
      }

  const tasteData = await tasteResponse.json();
  // 🔧 Post-fetch normalization (quick win) — ensure dataSources flags exist
  if (tasteData && tasteData.dataSources) {
    const ds = tasteData.dataSources;
    const genreArr = Array.isArray(tasteData.genreProfile?.topGenres) ? tasteData.genreProfile.topGenres : [];
    const sc = tasteData.soundCharacteristics || {};
    let tracksAnalyzedInferred = tasteData.genreProfile?.tracksAnalyzed || sc.tracksAnalyzed || genreArr.reduce((a,g)=> a + (typeof g.count==='number'?g.count:0),0) || 0;
    if (!tracksAnalyzedInferred && genreArr.length > 0) {
      const withAltSignals = genreArr.filter(g => (
        typeof g.weight === 'number' || typeof g.pct === 'number' || typeof g.score === 'number' ||
        typeof g.plays === 'number' || typeof g.listens === 'number' || (typeof g.count === 'number' && g.count > 0)
      )).length;
      if (withAltSignals >= 3 || genreArr.length >= 3) {
        tracksAnalyzedInferred = Math.max(5, withAltSignals || (genreArr.length * 2));
      } else {
        tracksAnalyzedInferred = Math.max(2, withAltSignals || genreArr.length);
      }
    }
    if (ds.spotify && typeof ds.spotify.isReal === 'undefined') {
      ds.spotify.isReal = genreArr.length > 0 && tracksAnalyzedInferred > 0;
      ds.spotify.tracksAnalyzed = tracksAnalyzedInferred;
    }
    if (ds.soundstat && typeof ds.soundstat.isReal === 'undefined') {
      const numericSC = Object.keys(sc).filter(k => typeof sc[k] === 'number');
      ds.soundstat.isReal = numericSC.length >= 3 && tracksAnalyzedInferred > 0;
      ds.soundstat.tracksAnalyzed = tracksAnalyzedInferred;
    }
    if (ds.seasonal && typeof ds.seasonal.isReal === 'undefined') {
      const seasonalGenres = tasteData.seasonalAnalysis?.genres || {};
      ds.seasonal.isReal = Object.keys(seasonalGenres).length >= 2 && tracksAnalyzedInferred > 0;
    }
    tasteData.demoMode = !ds.spotify.isReal && !ds.soundstat.isReal && !ds.seasonal.isReal;
  }
  console.log('📥 [Dashboard] cached-dashboard-data payload keys:', Object.keys(tasteData || {}));
  console.log('📥 [Dashboard] tasteData.dataSources:', tasteData?.dataSources);
      
      // Handle onboarding states
      if (tasteData.needsOnboarding && !tasteData.softOnboarding) {
        console.log('🔄 Hard onboarding required (needsOnboarding true).');
        setLoading(false);
        return;
      }
      if (tasteData.softOnboarding) {
        console.log('🟡 Soft onboarding suggested (showing fallback dashboard stub).');
        // Treat as demo mode but still render dashboard with stub
        setIsDemoMode(true);
      }
  const normalized = normalizeDashboardPayload(tasteData);
  setDashboardData(normalized);

      // 🎯 REAL DATA DETECTION (HEURISTIC PATCH)
      // Some cached payloads lack correct isReal flags even when real Spotify data is present.
      // Infer reality from presence of rich Spotify objects (tracks/artists) & non-empty genre metrics.
      const spotifyTracksObj = tasteData.tracks || tasteData.topTracks || tasteData.spotifyData?.tracks;
      const spotifyArtistsObj = tasteData.artists || tasteData.artistProfile?.artists || tasteData.spotifyData?.artists;
      const inferredSpotifyTrackCount = (
        (spotifyTracksObj?.items && Array.isArray(spotifyTracksObj.items) && spotifyTracksObj.items.length) ||
        spotifyTracksObj?.total || 0
      );
      const inferredSpotifyArtistCount = (
        (spotifyArtistsObj?.items && Array.isArray(spotifyArtistsObj.items) && spotifyArtistsObj.items.length) ||
        spotifyArtistsObj?.total || 0
      );
      const genreKeys = tasteData.genreProfile && typeof tasteData.genreProfile === 'object'
        ? Object.keys(tasteData.genreProfile).filter(k => typeof tasteData.genreProfile[k] === 'number')
        : [];

      const rawSpotifyIsRealFlag = tasteData.dataSources?.spotify?.isReal === true;
      const isRealSpotifyData = rawSpotifyIsRealFlag || (inferredSpotifyTrackCount >= 10 && inferredSpotifyArtistCount >= 5 && genreKeys.length >= 3);

      // Sound characteristics inference: presence of numeric energy/danceability/positivity or summary
      const sc = tasteData.soundCharacteristics || {};
      const soundMetricKeys = Object.keys(sc).filter(k => typeof sc[k] === 'number');
      const rawSoundIsRealFlag = tasteData.dataSources?.soundstat?.isReal === true;
      const isRealSoundData = rawSoundIsRealFlag || soundMetricKeys.length >= 3 || sc.tracksAnalyzed > 0;

      // Seasonal inference: presence of seasonalAnalysis.seasons object with >1 season entries
      const seasons = tasteData.seasonalAnalysis?.seasons || tasteData.seasonalAnalysis?.seasonal || {};
      const rawSeasonalIsRealFlag = tasteData.dataSources?.seasonal?.isReal === true;
      const isRealSeasonalData = rawSeasonalIsRealFlag || (seasons && Object.keys(seasons).length >= 2);

      const hasGenres = genreKeys.length > 0;
      const inferredTracksAnalyzed = tasteData.genreProfile?.tracksAnalyzed || sc.tracksAnalyzed || inferredSpotifyTrackCount || 0;
      const realSourcesCount = [isRealSpotifyData, isRealSoundData, isRealSeasonalData].filter(Boolean).length;
      const allSourcesNonReal = realSourcesCount === 0;
      const explicitDemoFlag = tasteData.isDemoMode || tasteData.demo === true || tasteData.dataSources?.spotify?.isDemo === true;

      // Only adjust demo mode if not already forced by soft onboarding earlier
      if (!tasteData.softOnboarding) {
  const shouldBeDemo = explicitDemoFlag || (allSourcesNonReal && (!hasGenres || inferredTracksAnalyzed === 0));
  console.log('[DemoMode Eval]', { explicitDemoFlag, allSourcesNonReal, hasGenres, tracksAnalyzed: inferredTracksAnalyzed, shouldBeDemo });
        if (shouldBeDemo) {
          if (!isDemoMode) console.log('🎭 Determined demo mode (all sources non-real or explicit demo flag)');
          setIsDemoMode(true);
        } else {
          if (isDemoMode) console.log('✅ Switching out of demo mode (real data detected)');
          setIsDemoMode(false);
        }
      } else {
        console.log('🟡 Soft onboarding active - keeping demo mode state as set earlier');
      }

      // Load enhanced events data to get real integration stats
      let eventsData = null;
      let eventsSource = {
        isReal: false,
        lastFetch: null,
        eventsFound: 0,
        confidence: 0,
        source: 'mock_data',
        timePeriod: 'static',
        description: 'demo events for UI testing',
        error: 'MOCK_DATA_ACTIVE',
        enhanced: false,
        enhancementStats: null
      };

      // Helper: derive a basic user taste profile from events (used as backfill when Spotify data is missing)
      const buildTasteFromEvents = (evts = []) => {
        try {
          if (!Array.isArray(evts) || evts.length === 0) return null;
          // Top genres from event genres/normalizedGenres
          const genreCounts = new Map();
          evts.forEach(e => {
            const gArr = Array.isArray(e.normalizedGenres) ? e.normalizedGenres : (Array.isArray(e.genres) ? e.genres : []);
            gArr.forEach(g => {
              const key = String(g || '').trim().toLowerCase();
              if (key) genreCounts.set(key, (genreCounts.get(key) || 0) + 1);
            });
          });
          const totalGenres = Array.from(genreCounts.values()).reduce((a,b)=>a+b, 0) || 1;
          const topGenres = Array.from(genreCounts.entries())
            .sort((a,b)=>b[1]-a[1])
            .slice(0,5)
            .map(([label,count]) => ({ name: label, value: Math.round((count/totalGenres)*100) }));

          // Seasonal vibes: compute per event date
          const seasonAgg = { spring:0, summer:0, autumn:0, winter:0 };
          const seasonOf = (d) => {
            try {
              const m = (new Date(d)).getUTCMonth() + 1;
              if (m>=3 && m<=5) return 'spring';
              if (m>=6 && m<=8) return 'summer';
              if (m>=9 && m<=11) return 'autumn';
              return 'winter';
            } catch { return 'winter'; }
          };
          evts.forEach(e => {
            const s = seasonOf(e?.date || e?.startDate || e?.start_time);
            seasonAgg[s] += 100;
          });
          const seasonTotal = seasonAgg.spring + seasonAgg.summer + seasonAgg.autumn + seasonAgg.winter || 1;
          const seasonalProfile = {
            spring: Math.round((seasonAgg.spring/seasonTotal)*100),
            summer: Math.round((seasonAgg.summer/seasonTotal)*100),
            autumn: Math.round((seasonAgg.autumn/seasonTotal)*100),
            winter: Math.round((seasonAgg.winter/seasonTotal)*100)
          };

          // Sound characteristics (if events carry soundProfile)
          const acc = { count:0, energy:0, danceability:0, valence:0 };
          evts.forEach(e => {
            const sp = e?.soundProfile;
            if (sp && (sp.energy!=null || sp.danceability!=null || sp.valence!=null)) {
              acc.count += 1;
              if (Number.isFinite(sp.energy)) acc.energy += Number(sp.energy);
              if (Number.isFinite(sp.danceability)) acc.danceability += Number(sp.danceability);
              if (Number.isFinite(sp.valence)) acc.valence += Number(sp.valence);
            }
          });
          const soundCharacteristics = acc.count > 0 ? {
            energy: +(acc.energy/acc.count).toFixed(3),
            danceability: +(acc.danceability/acc.count).toFixed(3),
            positivity: +(acc.valence/acc.count).toFixed(3)
          } : null;

          return { topGenres, seasonalProfile, soundCharacteristics };
        } catch (e) {
          console.warn('⚠️ Failed to derive taste from events:', e.message);
          return null;
        }
      };

      try {
        // 🚀 PERFORMANCE: Use cached events API for fast loading
        const eventsResponse = await fetch('/api/events/cached-enhanced');
        if (eventsResponse.ok) {
          eventsData = await eventsResponse.json();
          
          // 🎯 FIXED: Only mark as real if we actually have valid events data
          const hasRealEvents = eventsData.events && eventsData.events.length > 0 && !eventsData.error;
          
          eventsSource = {
            isReal: hasRealEvents,
            lastFetch: eventsData.timestamp || new Date().toISOString(),
            eventsFound: eventsData.events?.length || 0,
            confidence: eventsData.enhancementStats?.enhancedEvents > 0 ? 0.9 : 0.5,
            source: hasRealEvents ? 'enhanced_events_api' : 'demo_data',
            timePeriod: hasRealEvents ? 'live_data' : 'static',
            description: hasRealEvents ? 'real events with Spotify/Apple Music + Essentia analysis' : 'demo events for UI testing',
            enhanced: eventsData.enhanced || false,
            enhancementStats: eventsData.enhancementStats,
            musicApiIntegration: eventsData.enhancementStats?.enhancedEvents > 0,
            essentiaIntegration: true, // Essentia is integrated
            location: userLocation?.city || 'Auto-detected',
            vibeMatchFilter: eventFilters.vibeMatch || 50,
            error: hasRealEvents ? null : 'DEMO_DATA'
          };
          console.log('✅ [Dashboard] Enhanced events data loaded:', eventsData.enhancementStats);
          // If taste is in demo mode but we have real events, backfill taste cards from events
          try {
            const tasteSourcesReal = (
              (newDataSources?.spotify?.isReal ? 1 : 0) +
              (newDataSources?.soundstat?.isReal ? 1 : 0) +
              (newDataSources?.seasonal?.isReal ? 1 : 0)
            ) > 0;
            if (hasRealEvents && !tasteSourcesReal) {
              const inferred = buildTasteFromEvents(eventsData.events || []);
              if (inferred && (inferred.topGenres?.length || inferred.seasonalProfile)) {
                setDashboardData(prev => {
                  const next = { ...(prev||{}) };
                  // Ensure genreProfile exists
                  next.genreProfile = next.genreProfile || {};
                  // Only fill when empty to avoid overwriting real data
                  if (!Array.isArray(next.genreProfile.topGenres) || next.genreProfile.topGenres.length === 0) {
                    next.genreProfile.topGenres = inferred.topGenres || [];
                    // Provide a minimal confidence and track estimate
                    next.genreProfile.confidence = Math.max(0.4, next.genreProfile.confidence || 0.4);
                    next.genreProfile.tracksAnalyzed = Math.max(10, next.genreProfile.tracksAnalyzed || (eventsData.events?.length || 10));
                    next.genreProfile.dataSource = 'inferred_from_events';
                  }
                  if (!next.seasonalProfile && inferred.seasonalProfile) {
                    next.seasonalProfile = inferred.seasonalProfile;
                  }
                  if ((!next.soundCharacteristics || Object.keys(next.soundCharacteristics||{}).length === 0) && inferred.soundCharacteristics) {
                    next.soundCharacteristics = inferred.soundCharacteristics;
                  }
                  // Also reflect in dataSources so indicators show Limited/Partial instead of Demo
                  setDataSources(prevDS => ({
                    ...prevDS,
                    spotify: { ...(prevDS.spotify||{}), isReal: true, source: 'inferred_from_events', tracksAnalyzed: next.genreProfile.tracksAnalyzed, confidence: Math.max(0.4, prevDS.spotify?.confidence||0.4) },
                    seasonal: { ...(prevDS.seasonal||{}), isReal: true, source: 'inferred_from_events', confidence: Math.max(0.4, prevDS.seasonal?.confidence||0.4) },
                    soundstat: inferred.soundCharacteristics ? { ...(prevDS.soundstat||{}), isReal: true, source: 'inferred_from_events', confidence: Math.max(0.35, prevDS.soundstat?.confidence||0.35) } : (prevDS.soundstat||{})
                  }));
                  return normalizeDashboardPayload(next);
                });
                // Disable global demo banner since we now have real events and inferred taste
                setIsDemoMode(false);
              }
            } else if (hasRealEvents) {
              // At minimum, don't show a global demo banner when events are real
              setIsDemoMode(false);
            }
          } catch (bfErr) {
            console.warn('⚠️ Backfill from events failed:', bfErr.message);
          }
        }
      } catch (eventsError) {
        console.warn('⚠️ [Dashboard] Events loading failed, using fallback:', eventsError.message);
        eventsSource.error = `API_ERROR: ${eventsError.message}`;
      }

      // ENHANCED: Process data sources with detailed tracking - preserve API response flags
    // Upgrade isReal when we inferred taste from events or have seasonal profile present
    const inferredFromEvents = (tasteData.genreProfile?.dataSource === 'inferred_from_events');
    const hasSeasonalProfile = !!(tasteData.seasonalProfile && (Object.keys(tasteData.seasonalProfile).length >= 3));
    const newDataSources = {
        spotify: {
      isReal: isRealSpotifyData || inferredFromEvents,
          lastFetch: tasteData.dataSources?.spotify?.lastFetch,
      tracksAnalyzed: inferredTracksAnalyzed || (inferredFromEvents ? (tasteData.genreProfile?.tracksAnalyzed || (eventsSource.eventsFound || 10)) : 0),
      confidence: tasteData.genreProfile?.confidence || ((isRealSpotifyData || inferredFromEvents) ? Math.min(1, ((inferredTracksAnalyzed || eventsSource.eventsFound || 10) / 100)) : 0),
      source: tasteData.dataSources?.spotify?.source || ((isRealSpotifyData || inferredFromEvents) ? 'inferred_spotify_api' : 'cached_profile'),
          timePeriod: 'cached',
      description: (isRealSpotifyData || inferredFromEvents) ? 'Real Spotify listening profile (inferred)' : 'Cached Spotify profile',
      error: (isRealSpotifyData || inferredFromEvents) ? null : tasteData.dataSources?.spotify?.error
        },
        soundstat: {
      isReal: isRealSoundData || (inferredFromEvents && !!tasteData.soundCharacteristics),
          lastFetch: tasteData.dataSources?.soundstat?.lastFetch,
      tracksAnalyzed: sc.tracksAnalyzed || inferredTracksAnalyzed || (inferredFromEvents ? (eventsSource.eventsFound || 8) : 0),
      confidence: sc.confidence || ((isRealSoundData || inferredFromEvents) ? 0.6 : 0),
      source: tasteData.dataSources?.soundstat?.source || ((isRealSoundData || inferredFromEvents) ? 'inferred_audio_features' : 'cached_profile'),
          timePeriod: 'cached',
      description: (isRealSoundData || inferredFromEvents) ? 'Audio feature profile (inferred)' : 'Cached audio feature profile',
      error: (isRealSoundData || inferredFromEvents) ? null : tasteData.dataSources?.soundstat?.error
        },
        events: eventsSource,
        seasonal: {
      isReal: isRealSeasonalData || hasSeasonalProfile,
          lastFetch: tasteData.dataSources?.seasonal?.lastFetch,
      tracksAnalyzed: tasteData.seasonalAnalysis?.metadata?.tracksAnalyzed || inferredTracksAnalyzed || (hasSeasonalProfile ? (eventsSource.eventsFound || 10) : 0),
      confidence: tasteData.seasonalAnalysis?.metadata?.confidence || ((isRealSeasonalData || hasSeasonalProfile) ? 0.5 : 0),
      source: tasteData.dataSources?.seasonal?.source || ((isRealSeasonalData || hasSeasonalProfile) ? 'inferred_seasonal_profile' : 'cached_profile'),
          timePeriod: 'cached',
      description: (isRealSeasonalData || hasSeasonalProfile) ? 'Seasonal listening pattern (inferred)' : 'Seasonal listening pattern',
      error: (isRealSeasonalData || hasSeasonalProfile) ? null : tasteData.dataSources?.seasonal?.error
        }
      };
      console.log('[Dashboard] Data source real flags', {
        spotify: newDataSources.spotify.isReal,
        soundstat: newDataSources.soundstat.isReal,
        seasonal: newDataSources.seasonal.isReal,
        demoMode: isDemoMode
      });

  setDataSources(newDataSources);

      // Store in sessionStorage client cache
      if (typeof window !== 'undefined') {
        try {
          sessionStorage.setItem('tiko_dashboard_cache_v1', JSON.stringify({ _ts: Date.now(), payload: tasteData }));
        } catch (e) {
          console.warn('Failed to cache dashboard data client-side', e.message);
        }
      }

    } catch (err) {
      console.error('❌ Dashboard loading error:', err);
      setError(err.message);
      // On error, definitely enable demo mode
      setIsDemoMode(true);
    } finally {
      setLoading(false);
    }
  };

  // Load weekly deltas with real data and fallback mechanism
  const loadWeeklyDeltas = async () => {
    try {
      const response = await fetch('/api/user/weekly-deltas');
      const data = await response.json();
      
      // Whether real or fallback data, if the API call succeeds, use the data
      if (data.success) {
        // Update data source tracking
        setDataSources(prev => ({
          ...prev,
          weeklyDeltas: {
            isReal: data.dataSource?.isReal || false,
            lastFetch: data.dataSource?.calculatedAt || new Date().toISOString(),
            confidence: data.dataSource?.confidence || 0,
            cached: data.dataSource?.cached || false,
            daysOfData: data.dataSource?.daysOfData || 0,
            error: data.dataSource?.error,
            fallbackReason: data.dataSource?.fallbackReason
          }
        }));

        // Merge (do not overwrite) so previously visible demo deltas remain when real data omits small/zero changes
        setWeeklyDeltas(prev => ({
          genres: {
            ...(prev?.genres || {}),
            ...(data.deltas?.genres || {})
          },
            soundCharacteristics: {
            ...(prev?.soundCharacteristics || {}),
            ...(data.deltas?.soundCharacteristics || {})
          },
          summary: data.deltas?.summary || prev?.summary,
          dataQuality: data.deltas?.dataQuality || prev?.dataQuality
        }));
      } else {
          // Use the fallback data
      const fallbackDeltas = {
        genres: {
          'melodic techno': { change: 5, direction: 'up' },
          'melodic house': { change: 2, direction: 'up' },
          'progressive house': { change: 10, direction: 'up' },
          'organic house': { change: -3, direction: 'down' },
          'techno': { change: 1, direction: 'up' }
        },
        soundCharacteristics: {
          energy: { change: 3, direction: 'up' },
          danceability: { change: 2, direction: 'up' },
          positivity: { change: -1, direction: 'down' },
          acoustic: { change: 1, direction: 'up' }
        }
      };
      
      setDataSources(prev => ({
        ...prev,
        weeklyDeltas: data.dataSource
      }));
      setWeeklyDeltas(fallbackDeltas);
      }
    } catch (err) {
      console.error('❌ Weekly deltas loading error:', err);
      
      // Update data source with error info
      setDataSources(prev => ({
        ...prev,
        weeklyDeltas: {
          isReal: false,
          lastFetch: new Date().toISOString(),
          confidence: 0,
          error: err.code || 'FETCH_ERROR',
          fallbackReason: err.message || 'Failed to fetch weekly deltas'
        }
      }));
      
      // Fallback to demo data on error
      const fallbackDeltas = {
        genres: {
          'melodic techno': { change: 5, direction: 'up' },
          'melodic house': { change: 2, direction: 'up' },
          'progressive house': { change: 10, direction: 'up' },
          'organic house': { change: -3, direction: 'down' },
          'techno': { change: 1, direction: 'up' }
        },
        soundCharacteristics: {
          energy: { change: 3, direction: 'up' },
          danceability: { change: 2, direction: 'up' },
          positivity: { change: -1, direction: 'down' },
          acoustic: { change: 11, direction: 'up' }
        }
      };
      
      setWeeklyDeltas(fallbackDeltas);
    }
  };

  // NEW: Tooltip event handlers (moved ABOVE getDataIndicator to avoid TDZ ReferenceError when callback invoked during initial render)
  const handleMouseEnter = useCallback((e) => {
    const content = e.target.getAttribute('data-tooltip');
    if (content) {
      setActiveTooltip({ content });
    }
  }, []);

  const handleMouseLeave = useCallback(() => {
    setActiveTooltip(null);
  }, []);

  const handleMouseMove = useCallback((e) => {
    if (activeTooltip) {
      setTooltipPosition({
        x: e.clientX,
        y: e.clientY
      });
    }
  }, [activeTooltip]);

  // NEW: Enhanced data indicator with themed tooltips (COMPREHENSIVE COMPLETION TRACKING)
  const getDataIndicator = useCallback((sourceKey) => {
    const source = dataSources[sourceKey];
    if (!source) return null;

    // Determine base metrics early (local copies)
    let tracksAnalyzed = source.tracksAnalyzed || 0;
    let pending = source.analysisStatus?.pending || source.pending;
    let sourceIsReal = !!source.isReal;

    // Heuristic: promote to real when content is clearly present even if flags are stale
    try {
      if (sourceKey === 'spotify') {
        const tg = Array.isArray(dashboardData?.genreProfile?.topGenres) ? dashboardData.genreProfile.topGenres : [];
        if ((!sourceIsReal || pending) && tg.length >= 3) {
          sourceIsReal = true;
          pending = false;
          if (!tracksAnalyzed) tracksAnalyzed = Math.max(10, tg.length * 2);
        }
      } else if (sourceKey === 'soundstat') {
        const sc = dashboardData?.soundCharacteristics || {};
        const numericSC = Object.keys(sc).filter(k => typeof sc[k] === 'number');
        if ((!sourceIsReal || pending) && numericSC.length >= 3) {
          sourceIsReal = true;
          pending = false;
          if (!tracksAnalyzed) tracksAnalyzed = 10;
        }
      } else if (sourceKey === 'seasonal') {
        const seasonsMap = (dashboardData?.seasonalAnalysis?.genres) || (dashboardData?.seasonalProfile?.profile) || (dashboardData?.seasonalProfile) || {};
        const seasonKeys = Object.keys(seasonsMap).filter(k => ['spring','summer','autumn','fall','winter'].includes(String(k).toLowerCase()));
        if ((!sourceIsReal || pending) && seasonKeys.length >= 2) {
          sourceIsReal = true;
          pending = false;
          if (!tracksAnalyzed) tracksAnalyzed = 10;
        }
      }
    } catch {}

    // NEW: Global demo eligibility only applies to taste-related sources when there is zero real data
  const globalDemoEligible = isDemoMode && ['spotify','soundstat','seasonal','weeklyDeltas'].includes(sourceKey) && (tracksAnalyzed === 0) && !sourceIsReal;

    // 🎯 COMPREHENSIVE DATA QUALITY ASSESSMENT (per-source)
  let isReal = false;
  let confidence = 0;
  let label = '⚠️ Demo Data';
    
    // For real data assessment, check source.isReal flag first
  // If API marked this as real, respect it; we'll show Limited/Partial labels below when counts are low
  if (!sourceIsReal) {
      if (tracksAnalyzed > 0 && !pending) {
        // Some payloads don't set isReal but do include analyzed counts
        isReal = true;
        label = `⚠️ Limited Data (${tracksAnalyzed} tracks)`;
      } else {
        isReal = false;
        label = '⚠️ Demo Data';
      }
  } else if (sourceKey === 'spotify') {
      // Spotify section: Based on actual artists/tracks analyzed
  const artistsAnalyzed = tracksAnalyzed || 0;
      confidence = source.confidence || 0;
      
      if (pending) {
        isReal = false;
        label = '⚠️ Demo Data';
      } else if (artistsAnalyzed >= 10 && confidence >= 0.8) {
        isReal = true;
        label = '✅ Real Data';
      } else if (artistsAnalyzed >= 5) {
        isReal = true;
        label = `✅ Partial Data (${artistsAnalyzed} tracks)`;
      } else if (artistsAnalyzed > 0) {
        isReal = true;
        label = `⚠️ Limited Data (${artistsAnalyzed} tracks)`;
      } else {
        // Zero tracks but flagged real — treat as limited instead of demo
        isReal = true;
        label = '⚠️ Limited Data (0 tracks)';
      }
      
    } else if (sourceKey === 'soundstat') {
      // Sound characteristics: Based on Essentia analysis
      confidence = source.confidence || 0;
      
      if (pending) {
        isReal = false;
        label = '⚠️ Demo Data';
      } else if (tracksAnalyzed >= 10 && confidence >= 0.8) {
        isReal = true;
        label = '✅ Real Data';
      } else if (tracksAnalyzed >= 5) {
        isReal = true;
        label = `✅ Partial Data (${tracksAnalyzed} tracks)`;
      } else if (tracksAnalyzed > 0) {
        isReal = true;
        label = `⚠️ Limited Data (${tracksAnalyzed} tracks)`;
      } else {
        isReal = true;
        label = '⚠️ Limited Data (0 tracks)';
      }
      
    } else if (sourceKey === 'seasonal') {
      // Seasonal vibes: Based on listening history analysis
      confidence = source.confidence || 0;
      
      if (pending) {
        isReal = false;
        label = '⚠️ Demo Data';
      } else if (tracksAnalyzed >= 20 && confidence >= 0.7) {
        isReal = true;
        label = '✅ Real Data';
      } else if (tracksAnalyzed >= 10) {
        isReal = true;
        label = `✅ Partial Data (${tracksAnalyzed} tracks)`;
      } else if (tracksAnalyzed > 0) {
        isReal = true;
        label = `⚠️ Limited Data (${tracksAnalyzed} tracks)`;
      } else {
        isReal = true;
        label = '⚠️ Limited Data (0 tracks)';
      }
      
    } else if (sourceKey === 'events') {
      // Events: Based on actual events found
  const eventsFound = source.eventsFound || 0;
  isReal = source.isReal && eventsFound >= 0 && !source.error;
      confidence = source.confidence || 0;
      label = isReal ? '✅ Real Data' : '⚠️ Demo Data';
    } else if (sourceKey === 'weeklyDeltas') {
      // Weekly deltas indicator
      tracksAnalyzed = source.tracksAnalyzed || 0;
      confidence = source.confidence || 0;
      if (tracksAnalyzed === 0 || source.analysisStatus?.pending) {
        isReal = false;
        label = '⚠️ Pending Deltas';
      } else {
        isReal = true;
        label = '📈 Weekly Deltas';
      }
    }
    
    // 🎯 ENHANCED TOOLTIP with completion percentage and confidence
  let tooltipContent = '';
  const errorChain = [];
  if (source.error) errorChain.push(`error: ${source.error}`);
  if (source.fallbackReason) errorChain.push(`fallback: ${source.fallbackReason}`);
  if (source.apiError) errorChain.push(`apiError: ${source.apiError}`);
  if (source.networkError) errorChain.push(`network: ${source.networkError}`);
  const errorSummary = errorChain.length ? `\nIssues: ${errorChain.join(' | ')}` : '';
    if (isReal) {
  if (sourceKey === 'events') {
        // Events tooltip (preserved)
        const integrationDetails = [];
        if (source.musicApiIntegration) integrationDetails.push('Spotify/Apple Music');
        if (source.essentiaIntegration) integrationDetails.push('Essentia Audio Analysis');
        const integrations = integrationDetails.length > 0 ? `\nIntegrations: ${integrationDetails.join(', ')}` : '';
        
        let statsText = '';
        if (source.enhancementStats) {
          const stats = source.enhancementStats;
          statsText = `\nEnhanced: ${stats.enhancedEvents}/${stats.totalEvents} events`;
          if (stats.averageBoost > 0) {
            statsText += `\nAvg Score Boost: +${stats.averageBoost.toFixed(1)} pts`;
          }
        }
        
        tooltipContent = `${label}${integrations}\n${source.eventsFound || 0} events found\nLocation: ${source.location || 'Unknown'}\nVibe Match: ${source.vibeMatchFilter || 50}%${statsText}\nLast updated: ${source.lastFetch ? new Date(source.lastFetch).toLocaleString() : 'Unknown'}`;
      } else if (sourceKey === 'weeklyDeltas') {
        const completionPercent = tracksAnalyzed > 0 ? 100 : 0;
        const confidencePercent = Math.round(confidence * 100);
        tooltipContent = `${label}\nTracks analyzed (recent): ${tracksAnalyzed}\nConfidence: ${confidencePercent}%\nLast updated: ${source.lastFetch ? new Date(source.lastFetch).toLocaleString() : 'Unknown'}${errorSummary}`;
      } else {
        // Music data sections with detailed completion info
        const completionPercent = tracksAnalyzed >= 10 ? 100 : Math.round((tracksAnalyzed / 10) * 100);
        const confidencePercent = Math.round(confidence * 100);
        
  tooltipContent = `${label}\n${tracksAnalyzed} tracks analyzed\nCompletion: ${completionPercent}%\nConfidence: ${confidencePercent}%\nSource: ${source.source || 'spotify'}\nPeriod: ${source.timePeriod || 'recent'}\nLast updated: ${source.lastFetch ? new Date(source.lastFetch).toLocaleString() : 'Unknown'}${errorSummary}`;
        
        // Add analysis method if available
        const analysisMethod = [];
        if (source.spotifyData) analysisMethod.push('Spotify API');
        if (source.essentiaAnalysis) analysisMethod.push('Essentia Audio Features');
        if (analysisMethod.length > 0) {
          tooltipContent += `\nAnalysis: ${analysisMethod.join(', ')}`;
        }
      }
    } else {
      // Fallback/demo data tooltip
      const errorCode = source.error || 'INSUFFICIENT_DATA';
      const fallbackReason = source.fallbackReason || 'Not enough tracks for reliable analysis';
      
      if (sourceKey === 'events') {
  tooltipContent = `${label}\nReason: ${fallbackReason}\nUsing demonstration events${errorSummary}\nNote: Real events require valid location and API access`;
      } else {
        const completionPercent = tracksAnalyzed > 0 ? Math.round((tracksAnalyzed / 10) * 100) : 0;
        const confidencePercent = Math.round(confidence * 100);
        
  const pendingLine = pending ? '\nStatus: Pending analysis (queued)' : '';
  tooltipContent = `${label}\nReason: ${fallbackReason}\nTracks analyzed: ${tracksAnalyzed}\nCompletion: ${completionPercent}%\nConfidence: ${confidencePercent}%${pendingLine}${errorSummary}\nUsing genre-based estimates\nNote: Need 10+ tracks for reliable analysis`;
      }
    }

    return (
      <div 
        className={`${styles.dataIndicator} ${isReal ? styles.realData : styles.fallbackData}`}
        onMouseEnter={handleMouseEnter}
        onMouseLeave={handleMouseLeave}
        onMouseMove={handleMouseMove}
        data-tooltip={tooltipContent}
      >
        {label}
      </div>
    );
  }, [dataSources, isDemoMode, activeTooltip, handleMouseEnter, handleMouseLeave, handleMouseMove]);

  // Delta indicator component
  const getDeltaIndicator = useCallback((type, key) => {
    if (!weeklyDeltas || !weeklyDeltas[type]) return null;
    const normalizedKey = key.toLowerCase().trim();
    const delta = weeklyDeltas[type][normalizedKey];
    if (!delta || typeof delta.change === 'undefined' || Math.abs(delta.change) === 0) return null;
    const isPositive = delta.direction === 'up';
    return {
      arrow: isPositive ? '↗️' : '↘️',
      change: `${Math.abs(delta.change)}%`,
      color: isPositive ? '#00FF88' : '#FF4444'
    };
  }, [weeklyDeltas]);

  // 🎵 NEW: Enhanced taste collection progress with detailed steps
  const handleTasteCollectionComplete = (status) => {
    console.log('🎵 Taste collection completed:', status);
    
    // If user clicked "Continue with Basic Profile", immediately show dashboard
    if (status?.fastMode) {
      console.log('🎵 Fast mode activated - showing dashboard with demo data');
      console.log('🎵 Note: Values shown are demo data, not your real taste profile');
      setTasteCollectionStatus('completed');
      setIsDemoMode(true); // Mark as demo mode
      
      // Clear any stale progress by calling a progress reset endpoint
      fetch('/api/user/reset-taste-progress', { method: 'POST' })
        .then(() => console.log('🎵 Progress reset for future sessions'))
        .catch(err => console.warn('🎵 Progress reset failed:', err.message));
      
      // Load dashboard data immediately for fast mode
      loadDashboardData();
      loadWeeklyDeltas();
      // autoDetectLocation removed
      return;
    }
    
    // Normal completion flow
    setTasteCollectionStatus('completed');
    
    // Load dashboard data after taste collection
    loadDashboardData();
    loadWeeklyDeltas();
    // autoDetectLocation removed
  };

  // 🎵 NEW: Events loading component for when dashboard is ready but events are loading
  const EventsLoadingIndicator = () => (
    <div className={styles.eventsLoadingContainer}>
      <div className={styles.eventsLoader}>
        <div className={styles.searchAnimation}>🔍</div>
        <span className={styles.eventsLoadingText}>Fetching your events</span>
        <div className={styles.loadingDots}>
          <span></span>
          <span></span>
          <span></span>
        </div>
      </div>
    </div>
  );

  // 🔐 CLEAR AUTHENTICATION GATE - No onboarding for unauthenticated users
  if (!session && !disableInternalAuthGate) {
    return (
      <div className={styles.container}>
        <div className={styles.authenticationPrompt}>
          <div className={styles.authContent}>
            <h1 style={{ 
              fontSize: '2.5rem',
              background: 'linear-gradient(135deg, #00CFFF 0%, #FF00CC 100%)',
              WebkitBackgroundClip: 'text',
              WebkitTextFillColor: 'transparent',
              marginBottom: '1rem'
            }}>
              Welcome to TIKO
            </h1>
            <p style={{ 
              color: '#888', 
              marginBottom: '2rem',
              fontSize: '1.1rem',
              lineHeight: '1.5'
            }}>
              Discover EDM events that match your unique music taste.<br/>
              Connect your Spotify account to get personalized recommendations.
            </p>
            <button 
              onClick={() => window.location.href = '/api/auth/signin'}
              className={styles.spotifySignInButton}
              style={{
                background: 'linear-gradient(135deg, #1db954 0%, #1ed760 100%)',
                color: 'white',
                padding: '16px 32px',
                borderRadius: '50px',
                border: 'none',
                cursor: 'pointer',
                fontSize: '18px',
                fontWeight: '600',
                display: 'flex',
                alignItems: 'center',
                gap: '12px',
                margin: '0 auto',
                transition: 'transform 0.2s ease, box-shadow 0.2s ease',
                boxShadow: '0 4px 15px rgba(29, 185, 84, 0.3)'
              }}
              onMouseOver={(e) => {
                e.target.style.transform = 'translateY(-2px)';
                e.target.style.boxShadow = '0 8px 25px rgba(29, 185, 84, 0.4)';
              }}
              onMouseOut={(e) => {
                e.target.style.transform = 'translateY(0)';
                e.target.style.boxShadow = '0 4px 15px rgba(29, 185, 84, 0.3)';
              }}
            >
              <span style={{ fontSize: '20px' }}>🎵</span>
              Connect with Spotify
            </button>
            <p style={{ 
              color: '#666', 
              marginTop: '1.5rem',
              fontSize: '0.9rem'
            }}>
              We'll analyze your music taste to find events you'll love
            </p>
          </div>
        </div>
      </div>
    );
  }

  // 🎵 ENHANCED: First login - show detailed taste collection progress
  if (session && tasteCollectionStatus === 'collecting') {
    return (
      <TasteCollectionProgress 
        onComplete={handleTasteCollectionComplete}
        onTimeout={() => {
          console.log('🎵 Progress timeout - showing dashboard with demo data');
          setTasteCollectionStatus('completed');
          loadDashboardData();
          loadWeeklyDeltas();
          // autoDetectLocation removed
        }}
      />
    );
  }

  if (loading) {
    return (
      <div className={styles.container}>
        <div className={styles.loadingState}>
          <div className={styles.loadingSpinner}></div>
          <p>Loading your personalized dashboard...</p>
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className={styles.container}>
        <div className={styles.errorState}>
          <h2>Unable to load dashboard</h2>
          <p>{typeof error === 'string' ? error : JSON.stringify(error)}</p>
          <button onClick={loadDashboardData} className={styles.retryButton}>
            Try Again
          </button>
        </div>
      </div>
    );
  }

  if (!dashboardData) {
    return (
      <div className={styles.container}>
        <div className={styles.errorState}>
          <p>No dashboard data available</p>
        </div>
      </div>
    );
  }

  return (
    <div className={styles.container}>
      {/* Header removed: now provided by AppLayout for consistency across pages */}

      {/* 🎵 NEW: Demo Mode Notice */}
      {isDemoMode && (
        <div className={styles.demoModeNotice}>
          <div className={styles.demoModeContent}>
            <span className={styles.demoIcon}>⚠️</span>
            <div className={styles.demoText}>
              <strong>Demo Mode Active</strong>
              <p>You're viewing sample data. For personalized results, refresh the page to complete your music taste analysis.</p>
            </div>
            <button 
              className={styles.refreshButton}
              onClick={() => window.location.reload()}
            >
              Refresh & Try Again
            </button>
          </div>
        </div>
      )}
      
      {/* Profile Confidence Indicator */}
      {dashboardData?.profile?.confidence && !isDemoMode && (
        <ConfidenceIndicator 
          confidence={dashboardData.profile.confidence}
          profileType={dashboardData.profile.profileType}
          compact={true}
        />
      )}
      
      <div className={styles.dashboard}>
        {/* ROW 1: TOP 5 GENRES + SEASONAL VIBES */}
        <div className={styles.row1}>
          <div className={styles.leftHalf}>
            <div className={styles.card}>
              <div className={styles.cardHeader}>
                <h2 className={styles.cardTitle}>Your Top 5 Genres</h2>
                {getDataIndicator('spotify')}
              </div>
              <div className={styles.cardContent}>
                {/* Compact mobile summary for genres */}
                {typeof window !== 'undefined' && window.innerWidth <= 640 ? (
                  <div style={{display:'grid', gap:8}}>
                    {(Array.isArray(dashboardData?.genreProfile?.topGenres)
                      ? dashboardData.genreProfile.topGenres
                      : Object.entries(dashboardData?.genreProfile || {})
                          .filter(([k,v]) => typeof v === 'number')
                          .map(([name, score]) => ({ name, score }))
                    )
                      .slice(0,3)
                      .map((g, idx) => {
                        const key = (g.name || g.genre || '').toLowerCase();
                        const delta = getDeltaIndicator('genres', key);
                        return (
                          <div key={idx} style={{display:'flex', alignItems:'center', justifyContent:'space-between'}}>
                            <div style={{display:'flex', alignItems:'center', gap:8}}>
                              <span style={{fontWeight:600}}>{g.name || g.genre || 'Genre'}</span>
                              {delta && (
                                <span style={{color:delta.color, fontSize:12}}>{delta.arrow} {delta.change}</span>
                              )}
                            </div>
                              <div style={{width:120, height:6, background:'rgba(255,255,255,0.1)', borderRadius:4, overflow:'hidden'}}>
                              <div style={{width:`${Math.min(100, Math.round((g.value!=null?g.value:(g.weight!=null?g.weight*100:(g.score!=null?g.score:(g.pct!=null?g.pct*100:0))))))}%`, height:'100%', background:'linear-gradient(90deg,#00CFFF,#FF00CC)'}} />
                            </div>
                          </div>
                        );
                      })}
                  </div>
                ) : (
                  <Top5GenresSpiderChart 
                    data={dashboardData?.genreProfile?.topGenres || []}
                    dataSource={dataSources.spotify}
                    getDeltaIndicator={getDeltaIndicator}
                  />
                )}
              </div>
            </div>
          </div>
          
          <div className={styles.rightHalf}>
            <div className={styles.card}>
              <div className={styles.cardHeader}>
                <h2 className={styles.cardTitle}>Seasonal Vibes</h2>
                {getDataIndicator('seasonal')}
              </div>
              <div className={styles.cardContent}>
                {/* Compact mobile summary for seasonal vibes */}
                {typeof window !== 'undefined' && window.innerWidth <= 640 ? (
                  <div style={{display:'grid', gap:8}}>
                    {Object.entries((dashboardData?.seasonalProfile?.seasons || dashboardData?.seasonalProfile || dashboardData?.seasonalAnalysis?.seasons) || {})
                      .slice(0,3)
                      .map(([season, val], idx) => (
                        <div key={idx} style={{display:'flex', alignItems:'center', justifyContent:'space-between'}}>
                          <span style={{fontWeight:600}}>{season}</span>
                          <div style={{width:120, height:6, background:'rgba(255,255,255,0.1)', borderRadius:4, overflow:'hidden'}}>
                            {(() => {
                              const raw = (typeof val === 'object' && val != null) ? (val.score ?? val.value ?? 0) : (Number(val) || 0);
                              const pct = raw > 1 ? Math.round(Math.min(100, raw)) : Math.round(Math.min(100, raw * 100));
                              return (
                                <div
                                  style={{
                                    width: `${pct}%`,
                                    height: '100%',
                                    background: 'linear-gradient(90deg,#00CFFF,#FF00CC)'
                                  }}
                                />
                              );
                            })()}
                          </div>
                        </div>
                      ))}
                  </div>
                ) : (
                  <CompactSeasonalVibes data={dashboardData.seasonalProfile || dashboardData.seasonalAnalysis} />
                )}
              </div>
            </div>
          </div>
        </div>

        {/* ROW 2: SOUND CHARACTERISTICS (ENHANCED - NO RED SECTION) */}
        <div className={styles.row2}>
          <div className={styles.fullWidth}>
            <div className={styles.card}>
              <div className={styles.cardHeader}>
                <h2 className={styles.cardTitle}>Your Sound Characteristics</h2>
                {getDataIndicator('soundstat')}
              </div>
              <div className={styles.cardContent}>
                {/* Compact mobile summary for sound characteristics */}
                {typeof window !== 'undefined' && window.innerWidth <= 640 ? (
                  <div style={{display:'grid', gap:8}}>
                    {['energy','danceability','positivity'].map((k) => {
                      const isSoundReal = !!(dataSources?.soundstat?.isReal);
                      const val = isSoundReal ? (dashboardData?.soundCharacteristics?.[k]) : 0;
                      const delta = getDeltaIndicator('soundCharacteristics', k);
                      return (
                        <div key={k} style={{display:'flex', alignItems:'center', justifyContent:'space-between'}}>
                          <div style={{display:'flex', alignItems:'center', gap:8}}>
                            <span style={{textTransform:'capitalize', fontWeight:600}}>{k}</span>
                            {delta && (
                              <span style={{color:delta.color, fontSize:12}}>{delta.arrow} {delta.change}</span>
                            )}
                          </div>
                          <div style={{width:140, height:6, background:'rgba(255,255,255,0.1)', borderRadius:4, overflow:'hidden'}}>
                            <div style={{width:`${Math.min(100, Math.round((val||0)*100))}%`, height:'100%', background:'linear-gradient(90deg,#00CFFF,#FF00CC)'}} />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <SoundCharacteristics 
                    data={dataSources?.soundstat?.isReal ? dashboardData.soundCharacteristics : {}}
                    dataSource={dataSources.soundstat}
                    getDeltaIndicator={getDeltaIndicator}
                  />
                )}
              </div>
            </div>
          </div>
        </div>

        {/* ROW 3: EVENTS MATCHING YOUR VIBE */}
        <div className={styles.row3}>
          <div className={styles.fullWidth}>
            <div className={styles.card}>
              <div className={styles.cardHeader}>
                <h2 className={styles.cardTitle}>Events Matching Your Vibe</h2>
                {getDataIndicator('events')}
                <div style={{ marginLeft: 'auto' }}>
                  <button
                    type="button"
                    onClick={() => setShowAddEvent(v => !v)}
                    className="btn btn-xs"
                    style={{
                      background: 'linear-gradient(135deg,#00CFFF 0%, #FF00CC 100%)',
                      border: 'none', color: '#fff', padding: '4px 8px', borderRadius: 16,
                      cursor: 'pointer', fontSize: '0.75rem', fontWeight: 700, lineHeight: 1
                    }}
                    aria-expanded={showAddEvent}
                    aria-controls="add-event-panel"
                  >
                    {showAddEvent ? 'Close' : 'Add event'}
                  </button>
                </div>
              </div>
              <div className={styles.cardContent}>
                {/* Filters first: location controls and search */}
                <div style={{ display: 'flex', gap: '0.75rem', alignItems: 'center', flexWrap: 'wrap', marginBottom: '0.75rem' }}>
                  <button type="button" onClick={requestBrowserLocation} style={{ background: 'linear-gradient(135deg,#00CFFF 0%, #FF00CC 100%)', border: 'none', color: '#fff', padding: '8px 14px', borderRadius: '6px', cursor: 'pointer', fontSize: '0.85rem', fontWeight: 600, display: 'flex', alignItems: 'center', gap: '6px' }}>📍 {userLocation ? 'Refresh Location' : 'Use My Location'}</button>
                  {userLocation && <span style={{ fontSize: '0.75rem', color: '#aaa' }}>{userLocation.city || 'Location set'}</span>}
                </div>
                <EnhancedLocationSearch 
                  selectedLocation={selectedLocation || userLocation}
                  onLocationSelect={(locationData) => {
                    setSelectedLocation(locationData);
                    setUserLocation(locationData);
                    setEventFilters(prev => ({
                      ...prev,
                      location: locationData
                    }));
                  }}
                />

                {/* Compact Add Event banner below search */}
                {showAddEvent && (
                  <div id="add-event-panel" style={{
                    marginTop: 12,
                    marginBottom: 12,
                    border: '1px solid rgba(0,255,255,0.12)',
                    borderRadius: 10,
                    overflow: 'hidden',
                    background: 'rgba(21,21,31,0.65)'
                  }}>
                    <div style={{ padding: 10, borderBottom: '1px solid rgba(255,255,255,0.06)', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                        <span>🆕</span>
                        <strong style={{ color: '#E6E6E6' }}>New Event</strong>
                      </div>
                      <div style={{ fontSize: 11, color: '#9CA3AF' }}>Goes to Admin for approval</div>
                    </div>
                    <div style={{ padding: 10 }}>
                      <UserEventSuggestForm
                        defaultCity={(eventFilters?.location?.city || userLocation?.city) || ''}
                        onSuccess={() => {
                          setShowAddEvent(false);
                        }}
                        onClose={() => setShowAddEvent(false)}
                      />
                    </div>
                  </div>
                )}

                {/* Vibe Match slider below filters and add-event banner */}
                <div style={{ margin: '0 0 1rem 0' }}>
                  <label style={{ 
                    display: 'block', 
                    marginBottom: '0.5rem', 
                    color: '#fff', 
                    fontSize: '0.9rem' 
                  }}>
                    Vibe Match: {eventFilters.vibeMatch}%
                  </label>
                  <div style={{ position: 'relative', width: '100%' }}>
                    <input
                      type="range"
                      min="0"
                      max="100"
                      value={eventFilters.vibeMatch}
                      onChange={(e) => setEventFilters(prev => ({
                        ...prev,
                        vibeMatch: parseInt(e.target.value)
                      }))}
                      style={{
                        width: '100%',
                        height: '6px',
                        background: `linear-gradient(to right, 
                          #00CFFF 0%, 
                          #FF00CC ${eventFilters.vibeMatch}%, 
                          rgba(255, 255, 255, 0.1) ${eventFilters.vibeMatch}%, 
                          rgba(255, 255, 255, 0.1) 100%)`,
                        borderRadius: '3px',
                        outline: 'none',
                        WebkitAppearance: 'none',
                        cursor: 'pointer',
                        transition: 'background 0.2s ease'
                      }}
                    />
                  </div>
                </div>

                {/* KPI Freshness panel */}
                <div style={{ marginBottom: '1rem' }}>
                  <KpiFreshnessPanel
                    dataSources={dataSources}
                    tracksBySource={{
                      spotify: dataSources.spotify?.tracksAnalyzed || 0,
                      soundcloud: dataSources.soundstat?.tracksAnalyzed || 0,
                      appleMusic: 0,
                      total: (dataSources.spotify?.tracksAnalyzed || 0) + (dataSources.soundstat?.tracksAnalyzed || 0)
                    }}
                    isAdmin={isAdmin}
                    onAdminClick={() => { window.location.href = '/admin/pipeline'; }}
                  />
                </div>

                {/* 🎵 NEW: Show events loading or actual events */}
                {eventsLoadingStatus === 'loading' ? (
                  <EventsLoadingIndicator />
                ) : (
                  <EnhancedEventList 
                    userProfile={dashboardData}
                    location={eventFilters.location || userLocation}
                    vibeMatch={eventFilters.vibeMatch}
                    onDataSourceUpdate={(dataSource) => {
                      setDataSources(prev => ({
                        ...prev,
                        events: dataSource
                      }));
                      // Mark events as loaded when we get data
                      setEventsLoadingStatus('loaded');
                    }}
                    onLocationResolved={(resolved) => {
                      if (!resolved) return;
                      // Sync both selectedLocation and filters to reflect the actual fetch location
                      setSelectedLocation(resolved);
                      setUserLocation(resolved);
                      setEventFilters(prev => ({ ...prev, location: resolved }));
                    }}
                    onDebugUpdate={(dbg) => setEventsDebug(dbg)}
                  />
                )}
              </div>
            </div>
          </div>
        </div>
          {eventsDebug?.qaSummary && (
            <div style={{marginTop:24}}>
              <details>
                <summary style={{cursor:'pointer',fontSize:12,color:'#bbb'}}>Events QA (dashboard aggregate)</summary>
                <pre style={{fontSize:11,background:'rgba(255,255,255,0.05)',padding:12,borderRadius:8,overflow:'auto'}}>{JSON.stringify(eventsDebug.qaSummary, null, 2)}</pre>
              </details>
            </div>
          )}
      </div>

      {/* NEW: Custom Themed Tooltip */}
      {activeTooltip && (
        <div 
          className={styles.customTooltip}
          style={{
            left: tooltipPosition.x + 10,
            top: tooltipPosition.y - 10,
          }}
        >
          <div className={styles.tooltipContent}>
            {(activeTooltip.content || '').toString().split('\n').map((line, index) => (
              <div key={index} className={styles.tooltipLine}>
                {String(line)}
              </div>
            ))}
          </div>
          <div className={styles.tooltipArrow}></div>
        </div>
      )}

    </div>
  );
}

// TabLink component removed (central nav handled by AppLayout)

