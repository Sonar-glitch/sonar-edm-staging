// ENHANCED: components/EnhancedEventList.js
// SURGICAL ADDITION: Accept location and vibeMatch props, pass to Events API
// PRESERVES: All existing functionality, styling, error handling, and component behavior

import { useState, useEffect, useMemo } from 'react';
import TasteMatchVisuals from './TasteMatchVisuals';
import styles from '../styles/EnhancedEventList.module.css';

// Enhanced Circular Progress Component - SOLID COMPLETION CIRCLE
const EnhancedCircularProgress = ({ score, event }) => {
  const [showBreakdown, setShowBreakdown] = useState(false);

  if (score === undefined || score === null) {
    return (
      <div className={styles.circularProgressEnhanced}>
        <div className={styles.progressTextEnhanced}>?
        </div>
      </div>
    );
  }

  const rawScore = Number(score) || 0;
  const percentage = Math.max(0, Math.min(100, rawScore));
  const radius = 45;
  const circumference = 2 * Math.PI * radius;
  const strokeDashoffset = circumference - (percentage / 100) * circumference;

  // Server-provided breakdown normalization
  const breakdownArray = Array.isArray(event?.scoreBreakdown) ? event.scoreBreakdown : [];
  const categoryMap = {
    genre: ['genres','pref-genre-overlap','edm-artist-alias','recency-genre-boost'],
    artist: ['artists','saved-event'],
    venue: ['venue-type','pref-venue','venue-bonus','venue-penalty'],
    timing: ['timing-0-7d','timing-8-30d','timing-30d+'],
    musicSignal: ['music-signal'],
    penalties: ['non-edm-penalty','non-music-penalty'],
    caps: ['cap-non-edm','cap-unknown-genre','cap-venue-mismatch'],
    base: ['base']
  };

  const catTotals = Object.fromEntries(Object.keys(categoryMap).map(k => [k,0]));
  let summed = 0;
  for (const [k,v] of breakdownArray) {
    summed += Number(v)||0;
    for (const cat of Object.keys(categoryMap)) {
      if (categoryMap[cat].some(tag => tag === k)) {
        catTotals[cat] += Number(v)||0;
      }
    }
  }
  const isMusicEvent = !!event?.classification?.isEDM || !!event?.classification?.knownMusicProvider || !!event?.classification?.hasMusicHint;
  const mismatch = Math.abs(summed - rawScore) > 1; // allow small rounding

  const breakdown = {
    genreMatch: Math.max(0, catTotals.genre),
    artistMatch: Math.max(0, catTotals.artist),
    venueMatch: Math.max(0, catTotals.venue),
    timingMatch: Math.max(0, catTotals.timing),
    musicSignal: Math.max(0, catTotals.musicSignal + catTotals.base),
    penalties: catTotals.penalties,
    caps: catTotals.caps,
    total: rawScore,
    isMusicEvent,
    mismatch,
    summed
  };
  
  // Get color based on percentage
  const getColor = () => {
    if (percentage >= 80) return '#FF00CC'; // High match - TIKO pink
    if (percentage >= 60) return '#00CFFF'; // Good match - TIKO blue
    return '#FFB800'; // Fair match - TIKO orange
  };
  
  return (
    <div className={styles.circularProgressEnhanced} 
         onMouseEnter={() => setShowBreakdown(true)}
         onMouseLeave={() => setShowBreakdown(false)}>
      <svg width="100" height="100" className={styles.progressSvgEnhanced}>
        {/* Background circle */}
        <circle
          cx="50"
          cy="50"
          r={radius}
          fill="none"
          stroke="rgba(255, 255, 255, 0.1)"
          strokeWidth="6"
        />
        
        {/* Progress circle - SOLID COMPLETION */}
        <circle
          cx="50"
          cy="50"
          r={radius}
          fill="none"
          stroke={getColor()}
          strokeWidth="6"
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={strokeDashoffset}
          className={styles.progressCircleEnhanced}
          style={{
            filter: `drop-shadow(0 0 12px ${getColor()}80)`,
            transform: 'rotate(-90deg)',
            transformOrigin: '50px 50px'
          }}
        />
      </svg>
      
      {/* Percentage text in center - PROPER FONT WITH GLOW */}
      <div className={styles.progressTextEnhanced}>
  <span className={styles.percentageNumberEnhanced} style={{
          textShadow: `0 0 20px ${getColor()}CC, 0 0 40px ${getColor()}88, 0 0 60px ${getColor()}44`
  }}>{Number.isInteger(percentage) ? percentage : percentage.toFixed(1)}</span>
        <span className={styles.percentageSymbolEnhanced}>%</span>
      </div>
      
      {/* Compact tooltip */}
      {showBreakdown && (
        <div className={styles.circularTooltip}>
          <div className={styles.tooltipHeader}>
            <span className={styles.tooltipTitle}>Match Score</span>
            <span className={styles.totalScore}>{Number.isInteger(breakdown.total) ? breakdown.total : (Math.round(breakdown.total*10)/10).toFixed(1)}%</span>
          </div>
          
          <div className={styles.breakdownItems}>
            <div className={styles.breakdownItem}><span className={styles.itemLabel}>🎵 Genre</span><span className={styles.itemScore}>{breakdown.genreMatch}</span></div>
            <div className={styles.breakdownItem}><span className={styles.itemLabel}>🎚 Music</span><span className={styles.itemScore}>{breakdown.musicSignal}</span></div>
            <div className={styles.breakdownItem}>
              <span className={styles.itemLabel}>🔊 Sound</span>
              <span className={styles.itemScore}>—</span>
            </div>
            <div className={styles.breakdownItem}>
              <span className={styles.itemLabel}>🎤 Artist</span>
              <span className={styles.itemScore}>{breakdown.artistMatch}</span>
            </div>
            <div className={styles.breakdownItem}>
              <span className={styles.itemLabel}>🏛️ Venue</span>
              <span className={styles.itemScore}>{breakdown.venueMatch}</span>
            </div>
            <div className={styles.breakdownItem}>
              <span className={styles.itemLabel}>⏰ Timing</span>
              <span className={styles.itemScore}>{breakdown.timingMatch}</span>
            </div>
            {breakdown.penalties !== 0 && (
              <div className={styles.breakdownItem}>
                <span className={styles.itemLabel}>⚠ Penalties</span>
                <span className={styles.itemScore}>{breakdown.penalties}</span>
              </div>
            )}
            {breakdown.caps !== 0 && (
              <div className={styles.breakdownItem}>
                <span className={styles.itemLabel}>🧢 Caps Adj</span>
                <span className={styles.itemScore}>{breakdown.caps}</span>
              </div>
            )}
          </div>
          
          <div className={styles.tooltipFooter}>
            <p>Server score rationale</p>
            {!breakdown.isMusicEvent && <p style={{color:'#FF6B6B',fontSize:'0.7rem'}}>⚠ Non-music/unknown classification</p>}
            {Number.isFinite(event?.hardCap) && event.hardCap < 96 && <p style={{color:'#FFB800',fontSize:'0.7rem'}}>Hard cap {event.hardCap}% applied</p>}
            {breakdown.mismatch && <p style={{color:'#FFB800',fontSize:'0.65rem'}}>Sum {breakdown.summed} vs shown {breakdown.total}</p>}
          </div>
        </div>
      )}
    </div>
  );
};

// Helper function to format price range
const formatPrice = (priceRange) => {
  if (!priceRange) return 'Price TBA';
  
  // If it's already a string, return it
  if (typeof priceRange === 'string') return priceRange;
  
  // If it's an object with min/max/currency
  if (typeof priceRange === 'object' && priceRange.min !== undefined) {
    const { min, max, currency = 'USD' } = priceRange;
    if (min === 0 && max === 0) return 'Free';
    if (min === max) return `$${min}`;
    return `$${min} - $${max}`;
  }
  
  return 'Price TBA';
};

// Helper function to group events by time categories
const groupEventsByTime = (events, userLocation) => {
  const now = new Date();
  const groups = {
    mustSee: [],
    tonight: [],
    tomorrow: [],
    thisWeekend: [],
    nextWeekend: [],
    national: [],
    international: [],
    later: []
  };

  // Get user's country (default to Canada for Toronto)
  const userCountry = userLocation?.country?.toLowerCase() || 'canada';
  const userCity = userLocation?.city?.toLowerCase() || 'toronto';

  events.forEach((event) => {
    const eventDate = event?.date
      ? new Date(event.date)
      : (event?.startUtc
        ? new Date(event.startUtc)
        : (event?.startLocal ? new Date(event.startLocal) : null));
    const daysUntilEvent = eventDate ? Math.ceil((eventDate - now) / (1000 * 60 * 60 * 24)) : null;
    const score = event.personalizedScore || 0;
    
    // FIXED: Proper International = Different Country, National = Different City
    const eventLocation = typeof event.location === 'object' ? 
      (event.location?.city || event.location?.name || 'Unknown') : 
      (event.location || 'Unknown');
    
    const eventVenue = typeof event.venue === 'object' ? 
      (event.venue?.city || event.venue?.address || '') : '';
    
    const eventLocationText = (eventLocation + ' ' + eventVenue).toLowerCase();
    
    // Country detection based on city/venue information
    const isInternational = (
      // US cities
      eventLocationText.includes('new york') || eventLocationText.includes('los angeles') || 
      eventLocationText.includes('chicago') || eventLocationText.includes('miami') || 
      eventLocationText.includes('las vegas') || eventLocationText.includes('san francisco') ||
      eventLocationText.includes('boston') || eventLocationText.includes('seattle') ||
      eventLocationText.includes('detroit') || eventLocationText.includes('philadelphia') ||
      // European cities
      eventLocationText.includes('london') || eventLocationText.includes('berlin') || 
      eventLocationText.includes('amsterdam') || eventLocationText.includes('paris') ||
      eventLocationText.includes('madrid') || eventLocationText.includes('rome') ||
      eventLocationText.includes('barcelona') || eventLocationText.includes('prague') ||
      // Other international cities
      eventLocationText.includes('tokyo') || eventLocationText.includes('sydney') ||
      eventLocationText.includes('melbourne') || eventLocationText.includes('mexico city')
    );
    
    // National = Different Canadian city (same country, different city)
    const isNational = !isInternational && (
      eventLocationText.includes('montreal') || eventLocationText.includes('vancouver') || 
      eventLocationText.includes('calgary') || eventLocationText.includes('edmonton') ||
      eventLocationText.includes('ottawa') || eventLocationText.includes('winnipeg') ||
      eventLocationText.includes('halifax') || eventLocationText.includes('quebec city')
    ) && !eventLocationText.includes(userCity);
    
    // Local = Same city (Toronto area)
    const isLocal = !isInternational && !isNational;

    // Categorize events by priority and timing
    if (score >= 90) {
      groups.mustSee.push(event);
    } else if (isInternational) {
      groups.international.push(event);
    } else if (isNational) {
      groups.national.push(event);
    } else if (daysUntilEvent === 0) {
      groups.tonight.push(event);
    } else if (daysUntilEvent === 1) {
      groups.tomorrow.push(event);
    } else if (daysUntilEvent >= 2 && daysUntilEvent <= 7) {
      groups.thisWeekend.push(event);
    } else if (daysUntilEvent > 7 && daysUntilEvent <= 14) {
      groups.nextWeekend.push(event);
    } else if (daysUntilEvent > 14) {
      groups.later.push(event);
    }
  });

  return groups;
};

export default function EnhancedEventList({ 
  userProfile, 
  dataSource, 
  location, 
  vibeMatch = 0, 
  onDataSourceUpdate,
  onLocationResolved,
  onDebugUpdate
}) {
  // Helper to choose best outbound link for an event (get-in > direct tickets > RA > non-edmtrain > edmtrain)
  const pickBestLink = (evt) => {
    const candidates = [evt?.url, evt?.ticketUrl, evt?.tickets?.ticketUrl, ...(Array.isArray(evt?.urls)?evt.urls:[])].filter(u => typeof u === 'string' && u.trim() && u !== '#');
    if (candidates.length === 0) return null;
    const rank = (u) => {
      const s = String(u).toLowerCase();
      if (/\bget-in\.com\b/.test(s)) return 100;
      if (/(ticketmaster|ticketweb|eventbrite|dice\.fm|axs\.com|tixr\.com|seetickets|showclix|frontgatetickets|universe\.com)\b/.test(s)) return 90;
      if (/(^|\.)ra\.co\b|residentadvisor/.test(s)) return 60;
      if (/edmtrain\.com/.test(s)) return 0;
      return 50;
    };
    let best = candidates[0];
    let bestScore = rank(best);
    for (let i = 1; i < candidates.length; i++) {
      const sc = rank(candidates[i]);
      if (sc > bestScore) { bestScore = sc; best = candidates[i]; }
    }
    return best;
  };
  const [events, setEvents] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [debugInfo, setDebugInfo] = useState(null);
  // Lightweight debug toggle (hidden by default). Enable via UI chip or URL ?debug=1
  const [showDebug, setShowDebug] = useState(false);
  // SURGICAL ADDITION: Location state for debugging
  const [userLocation, setUserLocation] = useState(null);
  // NEW: Notice when we fall back from detected/selected location
  const [notice, setNotice] = useState(null);
  // SURGICAL ADDITION: Collapsible groups state - START COLLAPSED
  const [collapsedGroups, setCollapsedGroups] = useState(new Set(['mustSee', 'tonight', 'tomorrow', 'thisWeekend', 'nextWeekend', 'national', 'international', 'later']));
  // NEW: Local saved IDs (optimistic) + toasts
  const initialSavedIds = useMemo(() => new Set(userProfile?.savedEventIds || []), [userProfile?.savedEventIds]);
  const [savedIds, setSavedIds] = useState(initialSavedIds);
  const [toasts, setToasts] = useState([]);
  // NEW: Toggle to show only EDM/music events (default true)
  const [showEdmOnly, setShowEdmOnly] = useState(true);
  const [showFavouritesOnly, setShowFavouritesOnly] = useState(false);
  const [showMySubmissions, setShowMySubmissions] = useState(false);
  const [mySubmissions, setMySubmissions] = useState(null); // null = not loaded, [] = loaded none
  const [groupFilter, setGroupFilter] = useState('all'); // 'all' | 'national' | 'international'
  // Hide client QA summary by default; allow opt-in via ?qa=1
  const showClientQA = (typeof window !== 'undefined')
    ? (new URLSearchParams(window.location.search).get('qa') === '1')
    : false;
  // Initialize debug from URL flag once on mount
  useEffect(() => {
    try {
      if (typeof window === 'undefined') return;
      const p = new URLSearchParams(window.location.search);
      if (p.get('debug') === '1') setShowDebug(true);
    } catch {}
  }, []);

  // Sync when userProfile changes
  useEffect(() => { setSavedIds(new Set(userProfile?.savedEventIds || [])); }, [userProfile?.savedEventIds]);

  const pushToast = (msg, type = 'info') => {
    const id = Date.now() + Math.random();
    setToasts(t => [...t, { id, msg, type }]);
    setTimeout(() => setToasts(t => t.filter(x => x.id !== id)), 3500);
  };

  // SURGICAL ADDITION: Trigger reload when filters change
  useEffect(() => {
    // Client cache to avoid constant refetching on navigation within session
    const CACHE_KEY = 'tiko_events_cache_v2';
    const keyParts = [
      location?.city || 'unknown',
      location?.latitude || 'lat',
      location?.longitude || 'lon',
      vibeMatch,
      showEdmOnly ? 'edm' : 'all',
      groupFilter
    ];
    const scopedKey = `${CACHE_KEY}:${keyParts.join('|')}`;

    try {
      const raw = sessionStorage.getItem(scopedKey);
      if (raw) {
        const cached = JSON.parse(raw);
        // 60 min TTL (hourly cache). Only trust cache if it has > 0 events.
        if (Date.now() - cached._ts < 60 * 60 * 1000 && Array.isArray(cached.events)) {
          if ((cached.events || []).length > 0) {
            setEvents(cached.events);
            setLoading(false);
            setDebugInfo({
              query: `Cached: ${cached.events.length} events`,
              timestamp: new Date().toISOString(),
              source: 'client-cache',
              vibeMatchFilter: vibeMatch
            });
            if (onDataSourceUpdate) {
              onDataSourceUpdate({
                isReal: true,
                lastFetch: new Date().toISOString(),
                eventsFound: cached.events.length,
                vibeMatchFilter: vibeMatch,
                location: location?.city || 'Toronto',
                source: 'client-cache'
              });
            }
            return; // Skip network
          } else {
            // Clear stale zero-result cache so we fetch fresh data
            try { sessionStorage.removeItem(scopedKey); } catch {}
          }
        }
      }
    } catch {}

    loadEvents(scopedKey);
  }, [userProfile, location, vibeMatch, showEdmOnly, groupFilter]);

  // Helper: Try browser geolocation with timeout and reverse geocode to a city string
  const tryBrowserGeo = async () => {
    if (typeof window === 'undefined' || !('geolocation' in navigator)) return null;
    const getPosition = (opts) => new Promise((resolve, reject) => {
      let done = false;
      const timer = setTimeout(() => { if (!done) reject(new Error('geo-timeout')); }, opts?.timeout ?? 3500);
      navigator.geolocation.getCurrentPosition(
        (pos) => { done = true; clearTimeout(timer); resolve(pos); },
        (err) => { done = true; clearTimeout(timer); reject(err); },
        { enableHighAccuracy: true, timeout: 3500, maximumAge: 600000 }
      );
    });
    try {
      const pos = await getPosition();
      const lat = pos.coords.latitude;
      const lon = pos.coords.longitude;
      // Reverse geocode via API route to get a friendly city
      let city = '';
      try {
        const r = await fetch(`/api/location/reverse-geocode?lat=${lat}&lon=${lon}`);
        if (r.ok) { const j = await r.json(); city = j?.city || j?.name || ''; }
      } catch {}
      return { city: city || 'Detected Location', latitude: lat, longitude: lon, source: 'browser-geolocation' };
    } catch {
      return null;
    }
  };

  // Helper: Try IP-based location
  const tryIpGeo = async () => {
    try {
      const locationResponse = await fetch('/api/user/get-location');
      if (locationResponse.ok) {
        const j = await locationResponse.json();
        if (j && (j.latitude || j.lat)) {
          return {
            city: j.city || 'Detected City',
            latitude: j.latitude ?? j.lat,
            longitude: j.longitude ?? j.lon,
            source: 'ip-geolocation'
          };
        }
      }
    } catch {}
    return null;
  };

  // Helper: Pull last known from profile or localStorage
  const tryProfileOrLocal = () => {
    try {
      const ls = typeof window !== 'undefined' ? window.localStorage.getItem('tiko:lastLocation') : null;
      const parsed = ls ? JSON.parse(ls) : null;
      if (parsed && parsed.latitude && parsed.longitude) return { ...parsed, source: 'local-storage' };
    } catch {}
    const prof = userProfile?.location || userProfile?.lastLocation;
    if (prof && (prof.latitude || prof.lat)) {
      return {
        city: prof.city || 'Last Location',
        latitude: prof.latitude ?? prof.lat,
        longitude: prof.longitude ?? prof.lon,
        source: 'user-profile'
      };
    }
    return null;
  };

  // Helper: Canonical Toronto fallback
  const torontoFallback = { city: 'Toronto', latitude: 43.6532, longitude: -79.3832, source: 'toronto-default' };

  // Helper to build a deterministic scoped cache key
  const buildScopedKey = () => {
    // Align with main cache key version to avoid mismatches on retry
    const CACHE_KEY = 'tiko_events_cache_v2';
    const keyParts = [
      location?.city || userLocation?.city || 'unknown',
      (location?.latitude || userLocation?.latitude || 'lat').toString(),
      (location?.longitude || userLocation?.longitude || 'lon').toString(),
      vibeMatch
    ];
    return `${CACHE_KEY}:${keyParts.join('|')}`;
  };

  const loadEvents = async (scopedKeyParam) => {
    try {
      setLoading(true);
      setDebugInfo({ query: 'Loading events...', timestamp: new Date().toISOString() });
      setNotice(null);

      // When invoked from a retry button, the first param may actually be a click event object.
      // Normalize to a computed scoped key when param is missing or not a string.
      let scopedKey = scopedKeyParam;
      if (typeof scopedKey !== 'string') {
        scopedKey = buildScopedKey();
      }

      // Location detection priority:
      // 1) Provided prop (search box), 2) Browser geolocation, 3) IP, 4) Profile/localStorage, 5) Toronto default
      let locationData = location || null;
      if (!locationData) locationData = await tryBrowserGeo();
      if (!locationData) locationData = await tryIpGeo();
      if (!locationData) locationData = tryProfileOrLocal();
      if (!locationData) locationData = torontoFallback;
      // Persist last used in localStorage
      try { if (typeof window !== 'undefined') localStorage.setItem('tiko:lastLocation', JSON.stringify(locationData)); } catch {}
  setUserLocation(locationData);
  // Inform parent about the resolved location so UI can stay in sync
  try { if (typeof onLocationResolved === 'function') onLocationResolved(locationData); } catch {}

      // SURGICAL CHANGE: Use GET request with query parameters including vibeMatch
  // Route fix: point to enhanced events API to avoid 404 on /api/events
  let apiUrl = '/api/events/enhanced';

  if (locationData && locationData.latitude && locationData.longitude) {
        // Use real coordinates when available
        const params = new URLSearchParams({
          lat: locationData.latitude.toString(),
          lon: locationData.longitude.toString(),
          city: locationData.city || 'Toronto',
          radius: '50',
          vibeMatch: vibeMatch.toString(), // SURGICAL ADDITION: Pass vibe match filter
          userEmail: (window?.tikoUserEmail || ''),
          edmFocus: showEdmOnly ? 'true' : 'false',
          enhance: 'false',
          background: 'true',
          ver: 'ui-venue-recency-v1'
        });
  apiUrl = `/api/events/enhanced?${params.toString()}`;

        // DEBUG: Log the location being passed
        console.log('🌍 [EventList] Location passed to API:', {
          city: locationData.city,
          lat: locationData.latitude,
          lon: locationData.longitude,
          url: apiUrl
        });

  setDebugInfo({
          query: `Searching events near ${locationData.city} (${locationData.latitude}, ${locationData.longitude}) with ${vibeMatch}% vibe match`,
          timestamp: new Date().toISOString(),
          locationSource: locationData.source || 'unknown'
        });
      } else {
        // PRESERVED: Fallback to Toronto coordinates when location detection fails
        const params = new URLSearchParams({
          lat: '43.6532',
          lon: '-79.3832',
          city: 'Toronto',
          radius: '50',
          vibeMatch: vibeMatch.toString(), // SURGICAL ADDITION: Pass vibe match filter
          userEmail: (window?.tikoUserEmail || ''),
          edmFocus: showEdmOnly ? 'true' : 'false',
          enhance: 'false',
          background: 'true',
          ver: 'ui-venue-recency-v1'
        });
  apiUrl = `/api/events/enhanced?${params.toString()}`;

  setDebugInfo({
          query: `Using Toronto fallback location with ${vibeMatch}% vibe match`,
          timestamp: new Date().toISOString(),
          locationSource: 'toronto-default'
        });
      }

      // SURGICAL CHANGE: GET request instead of POST
      const response = await fetch(apiUrl, {
        method: 'GET',
        headers: {
          'Content-Type': 'application/json',
        }
      });

  if (!response.ok) {
        throw new Error(`HTTP ${response.status}: ${response.statusText}`);
      }

      const data = await response.json();

      // PRESERVED: All existing response handling logic (unchanged)
  if (data.events && data.events.length > 0) {
        // DEDUPLICATION: remove duplicate event objects (same _id OR same composite key)
        const rawEvents = data.events.filter(e => e && typeof e === 'object');
        const seenIds = new Set();
        const seenKeys = new Set();
        const deduped = [];
        for (const ev of rawEvents) {
          const id = ev._id || ev.id;
          const composite = `${(ev.source||ev.provider||'').toLowerCase()}|${(ev.name||'').toLowerCase()}|${(ev.date||'').slice(0,10)}`;
          if (id && seenIds.has(id)) continue;
          if (!id && seenKeys.has(composite)) continue;
          if (id) seenIds.add(id); else seenKeys.add(composite);
          deduped.push(ev);
        }

        // Sort defensively by personalizedScore (server already sorted, but ensure after dedupe)
        deduped.sort((a,b) => (b.personalizedScore||0) - (a.personalizedScore||0));

        setEvents(deduped);

        // Compute QA summary for UI debugging & regression detection
        const scores = deduped.map(e => e.personalizedScore || 0);
        const highCaps = deduped.filter(e => Number.isFinite(e.hardCap) && e.hardCap < 96).length;
        const nonMusic = deduped.filter(e => e.classification && !e.classification.isEDM && !e.classification.hasEDMGenre).length;
        const edmEvents = deduped.filter(e => e.classification && (e.classification.isEDM || e.classification.hasEDMGenre || e.classification.hasMusicHint));
        const nonEdmHighScores = deduped.filter(e => (
          !e.classification || (!e.classification.isEDM && !e.classification.hasEDMGenre && !e.classification.hasMusicHint)
        ) && (e.personalizedScore||0) >= 70).length;
        const classificationStats = data.classificationStats || {
          edm: edmEvents.length,
          nonEdm: deduped.length - edmEvents.length
        };
        const mismatchCount = deduped.filter(e => {
          try {
            const arr = Array.isArray(e.scoreBreakdown)? e.scoreBreakdown : [];
            const sum = arr.reduce((s,[k,v]) => s + (Number(v)||0),0);
            return Math.abs(sum - (e.personalizedScore||0)) > 1; // >1% discrepancy
          } catch { return false; }
        }).length;

        const newDebugInfo = {
          query: `Found ${deduped.length} events (raw ${data.events.length}, removed ${data.events.length - deduped.length} dups)`,
          timestamp: new Date().toISOString(),
          source: data.source || 'API',
          vibeMatchFilter: vibeMatch,
          eventsFiltered: data.totalEvents ? `${deduped.length}/${data.totalEvents}` : null,
          qaSummary: {
            minScore: scores.length? Math.min(...scores): null,
            maxScore: scores.length? Math.max(...scores): null,
            avgScore: scores.length? Math.round(scores.reduce((a,b)=>a+b,0)/scores.length): null,
            cappedEvents: highCaps,
            nonMusicEvents: nonMusic,
            nonEdmHighScores,
            edmEvents: edmEvents.length,
            totalEvents: deduped.length,
            edmCoveragePct: deduped.length? Math.round((edmEvents.length / deduped.length)*100): null,
            breakdownMismatch: mismatchCount,
            classificationStats
          }
        };
  setDebugInfo(newDebugInfo);
  try { if (typeof onDebugUpdate === 'function') onDebugUpdate(newDebugInfo); } catch {}

        // SURGICAL ADDITION: Update parent with successful data source
        if (onDataSourceUpdate) {
          onDataSourceUpdate({ isReal: true, lastFetch: new Date().toISOString(), eventsFound: deduped.length, vibeMatchFilter: vibeMatch, location: locationData?.city || 'Toronto' });
        }

        // Write to client cache (deduped events)
        try { sessionStorage.setItem(scopedKey, JSON.stringify({ _ts: Date.now(), events: deduped })); } catch {}

      } else {
        // Fallback: if no events for detected location, retry with Toronto @ 0% vibe
        try {
          const fallbackParams = new URLSearchParams({
            lat: '43.6532', lon: '-79.3832', city: 'Toronto', radius: '50', vibeMatch: '0', userEmail: (window?.tikoUserEmail || '')
          });
          const fbUrl = `/api/events/enhanced?${fallbackParams.toString()}`;
          const fbRes = await fetch(fbUrl, { method: 'GET', headers: { 'Content-Type': 'application/json' } });
          if (fbRes.ok) {
            const fbData = await fbRes.json();
            if (fbData.events && fbData.events.length > 0) {
              // Add jitter and set
              setEvents(fbData.events);
              setNotice(`No events found near ${locationData?.city || 'your area'} with ${vibeMatch}% vibe. Showing Toronto results at 0%.`);
              setDebugInfo((prev) => ({ ...(prev||{}), fallback: 'toronto@0%' }));
              try { if (typeof onDebugUpdate === 'function') onDebugUpdate({ ...(debugInfo||{}), fallback: 'toronto@0%' }); } catch {}
              // Cache fallback too under separate scoped key to avoid confusion
              try { sessionStorage.setItem(`${scopedKey}:fallback`, JSON.stringify({ _ts: Date.now(), events: fbData.events })); } catch {}
              if (onDataSourceUpdate) {
                onDataSourceUpdate({ isReal: true, lastFetch: new Date().toISOString(), eventsFound: fbData.events.length, vibeMatchFilter: 0, location: 'Toronto', source: 'fallback' });
              }
              setLoading(false);
              return;
            }
          }
        } catch {}
        setEvents([]);
        
        const newDebugInfo = {
          query: 'No events found',
          timestamp: new Date().toISOString(),
          error: data.error || 'Empty result set',
          source: data.source || 'API',
          vibeMatchFilter: vibeMatch
        };
  setDebugInfo(newDebugInfo);
  try { if (typeof onDebugUpdate === 'function') onDebugUpdate(newDebugInfo); } catch {}

        // SURGICAL ADDITION: Update parent with fallback data source
        if (onDataSourceUpdate) {
          onDataSourceUpdate({
            isReal: false,
            error: data.error || 'NO_EVENTS_FOUND',
            lastFetch: new Date().toISOString(),
            vibeMatchFilter: vibeMatch,
            location: locationData?.city || 'Toronto'
          });
        }
      }

    } catch (err) {
      console.error('Events loading error:', err);
  setError(err.message);
      setEvents([]);
      
      const newDebugInfo = {
        query: 'Error loading events',
        timestamp: new Date().toISOString(),
        error: err.message,
        vibeMatchFilter: vibeMatch
      };
  setDebugInfo(newDebugInfo);
  try { if (typeof onDebugUpdate === 'function') onDebugUpdate(newDebugInfo); } catch {}

      // SURGICAL ADDITION: Update parent with error data source
  if (onDataSourceUpdate) {
        onDataSourceUpdate({
          isReal: false,
          error: 'LOAD_ERROR',
          lastFetch: new Date().toISOString(),
          vibeMatchFilter: vibeMatch
        });
      }

    } finally {
      setLoading(false);
    }
  };

  // Lazy-load my submissions when toggled on (must be above any early returns)
  useEffect(() => {
    let active = true;
    const load = async () => {
      if (!showMySubmissions) return;
      if (mySubmissions !== null) return; // already loaded
      try {
        const r = await fetch('/api/events/my-submissions-anon');
        if (!active) return;
        if (r.ok) {
          const j = await r.json();
          setMySubmissions(Array.isArray(j.items) ? j.items : []);
        } else {
          setMySubmissions([]);
        }
      } catch {
        if (active) setMySubmissions([]);
      }
    };
    load();
    return () => { active = false; };
  }, [showMySubmissions, mySubmissions]);

  // PRESERVED: All existing loading state handling (unchanged)
  if (loading) {
    return (
      <div className={styles.container}>
        <div className={styles.loadingState}>
          <div className={styles.loadingSpinner}></div>
          <p>Discovering events that match your vibe...</p>
          <p className={styles.loadingSubtext}>Analyzing location, preferences, and availability</p>
          {/* SURGICAL ADDITION: Show filter info during loading */}
          {vibeMatch !== 50 && (
            <p className={styles.loadingSubtext}>Filtering by {vibeMatch}% vibe match</p>
          )}
        </div>
      </div>
    );
  }

  // PRESERVED: All existing error state handling (unchanged)
  if (error) {
    return (
      <div className={styles.container}>
        <div className={styles.errorState}>
          <h3>Unable to Load Events</h3>
          <p>Error: {error}</p>
          <button onClick={() => loadEvents()} className={styles.retryButton}>
            Try Again
          </button>
        </div>
      </div>
    );
  }

  // PRESERVED: All existing no events state handling (unchanged)
  if (!events || events.length === 0) {
    return (
      <div className={styles.container}>
        <div className={styles.noEventsState}>
          <h3>No events found</h3>
          <p>Try adjusting your location or filters to discover more events.</p>

          <div className={styles.suggestions}>
            <h4>Suggestions:</h4>
            <ul>
              <li>Lower your vibe match threshold (currently {vibeMatch}%)</li>
              <li>Expand your search radius</li>
              <li>Check nearby cities</li>
              <li>Try different date ranges</li>
            </ul>
          </div>

          {/* PRESERVED: Debug information display (unchanged) */}
          {debugInfo && (
            <div className={styles.debugInfo}>
              <h4>Debug Information</h4>
              <p><strong>Query:</strong> {debugInfo.query}</p>
              <p><strong>Timestamp:</strong> {debugInfo.timestamp}</p>
              {debugInfo.error && <p><strong>Error:</strong> {debugInfo.error}</p>}
              {debugInfo.source && <p><strong>Source:</strong> {debugInfo.source}</p>}
              {/* SURGICAL ADDITION: Show filter info in debug */}
              <p><strong>Vibe Match Filter:</strong> {debugInfo.vibeMatchFilter}%</p>
              {userLocation && (
                <p><strong>Location:</strong> {userLocation.city}, {userLocation.region} ({userLocation.latitude}, {userLocation.longitude})</p>
              )}
            </div>
          )}
        </div>
      </div>
    );
  }

  // Enhanced events display with grouping
  let filteredEvents = (events || []).filter(event => event && typeof event === 'object');
  if (showEdmOnly) {
    filteredEvents = filteredEvents.filter(ev => ev.classification && (ev.classification.isEDM || ev.classification.hasEDMGenre || ev.classification.hasMusicHint));
  }
  if (showFavouritesOnly) {
    filteredEvents = filteredEvents.filter(ev => {
      const eventId = ev._id || ev.id || ev.eventId || ev.sourceId || ev.eventKey;
      return eventId && savedIds.has(eventId);
    });
  }
  const groupedEventsRaw = groupEventsByTime(filteredEvents, userLocation);
  const groupedEvents = (() => {
    if (groupFilter === 'all') return groupedEventsRaw;
    const keysToKeep = groupFilter === 'national' ? ['national'] : ['international'];
    const out = {};
    for (const [k, v] of Object.entries(groupedEventsRaw)) {
      out[k] = keysToKeep.includes(k) ? v : [];
    }
    return out;
  })();
  
  const groupTitles = {
    mustSee: 'Must See',
    tonight: 'Tonight',
    tomorrow: 'Tomorrow', 
    thisWeekend: 'This Weekend',
    nextWeekend: 'Next Weekend',
    national: 'National',
    international: 'International',
    later: 'Later'
  };

  // Toggle group collapse state
  const toggleGroupCollapse = (groupKey) => {
    setCollapsedGroups(prev => {
      const newSet = new Set(prev);
      if (newSet.has(groupKey)) {
        newSet.delete(groupKey);
      } else {
        newSet.add(groupKey);
      }
      return newSet;
    });
  };

  return (
    <div className={styles.container}>
      {/* Fallback notice banner */}
      {notice && (
        <div style={{
          marginBottom: 12,
          padding: '10px 12px',
          borderRadius: 8,
          background: 'linear-gradient(90deg, rgba(0,207,255,0.15), rgba(255,0,204,0.15))',
          border: '1px solid rgba(255,255,255,0.15)',
          color: '#fff',
          fontSize: 12
        }}>{notice}</div>
      )}
      {/* Inline QA summary (toggle) - hidden unless ?qa=1 */}
      {showClientQA && debugInfo?.qaSummary && (
        <details style={{marginBottom:12}}>
          <summary style={{cursor:'pointer',fontSize:12,color:'#ccc'}}>QA Summary (client) ▸</summary>
          <div style={{fontSize:11,lineHeight:1.4,marginTop:6,display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(140px,1fr))',gap:8}}>
            <div><strong>Events</strong><br/>{debugInfo.qaSummary?.minScore!=null ? `${debugInfo.qaSummary.minScore}-${debugInfo.qaSummary.maxScore}` : 'n/a'} (avg {debugInfo.qaSummary.avgScore ?? 'n/a'})</div>
            <div><strong>Capped</strong><br/>{debugInfo.qaSummary.cappedEvents}</div>
            <div><strong>Non-Music</strong><br/>{debugInfo.qaSummary.nonMusicEvents}</div>
            <div><strong>Breakdown Mismatch</strong><br/>{debugInfo.qaSummary.breakdownMismatch}</div>
            {debugInfo.eventsFiltered && <div><strong>Filtered</strong><br/>{debugInfo.eventsFiltered}</div>}
            <div><strong>EDM %</strong><br/>{debugInfo.qaSummary.edmCoveragePct ?? 'n/a'}%</div>
            <div><strong>Non-EDM ≥70</strong><br/>{debugInfo.qaSummary.nonEdmHighScores}</div>
          </div>
          {debugInfo.qaSummary?.classificationStats && (
            <pre style={{marginTop:8,background:'rgba(255,255,255,0.05)',padding:8,borderRadius:6}}>{JSON.stringify(debugInfo.qaSummary.classificationStats, null, 2)}</pre>
          )}
        </details>
      )}
      {/* Themed filter chips bar (mobile-friendly, horizontally scrollable) */}
  <div style={{display:'flex',gap:8,flexWrap:'wrap',overflowX:'auto',padding:'4px 2px 10px',margin:'-4px 0 4px 0'}}>
        <button
          onClick={() => setShowFavouritesOnly(prev => !prev)}
          aria-pressed={showFavouritesOnly}
          className="filter-chip"
          style={{
            padding:'6px 10px',
            borderRadius:999,
            background: showFavouritesOnly ? 'linear-gradient(90deg, rgba(255,0,204,0.18), rgba(0,207,255,0.18))' : '#0f1420',
            color:'#E6E6E6',
            border:'1px solid rgba(0,255,255,0.2)'
          }}
        >
          ♥ favourites
        </button>

        <button
          onClick={() => setShowDebug(prev => !prev)}
          aria-pressed={showDebug}
          className="filter-chip"
          title="Toggle debug panel"
          style={{
            padding:'6px 10px',
            borderRadius:999,
            background: showDebug ? 'linear-gradient(90deg, rgba(0,207,255,0.18), rgba(255,0,204,0.18))' : '#0f1420',
            color:'#E6E6E6',
            border:'1px solid rgba(0,255,255,0.2)'
          }}
        >
          🧪 debug
        </button>

        <button
          onClick={() => setShowMySubmissions(prev => !prev)}
          aria-pressed={showMySubmissions}
          className="filter-chip"
          style={{
            padding:'6px 10px',
            borderRadius:999,
            background: showMySubmissions ? 'linear-gradient(90deg, rgba(255,0,204,0.18), rgba(0,207,255,0.18))' : '#0f1420',
            color:'#E6E6E6',
            border:'1px solid rgba(0,255,255,0.2)'
          }}
        >
          📄 my submissions
        </button>

        <button
          onClick={() => setGroupFilter(groupFilter==='national' ? 'all' : 'national')}
          aria-pressed={groupFilter==='national'}
          className="filter-chip"
          style={{
            padding:'6px 10px',
            borderRadius:999,
            background: groupFilter==='national' ? 'linear-gradient(90deg, rgba(255,0,204,0.18), rgba(0,207,255,0.18))' : '#0f1420',
            color:'#E6E6E6',
            border:'1px solid rgba(0,255,255,0.2)'
          }}
        >
          🍁 national
        </button>

        <button
          onClick={() => setGroupFilter(groupFilter==='international' ? 'all' : 'international')}
          aria-pressed={groupFilter==='international'}
          className="filter-chip"
          style={{
            padding:'6px 10px',
            borderRadius:999,
            background: groupFilter==='international' ? 'linear-gradient(90deg, rgba(255,0,204,0.18), rgba(0,207,255,0.18))' : '#0f1420',
            color:'#E6E6E6',
            border:'1px solid rgba(0,255,255,0.2)'
          }}
        >
          🌍 international
        </button>

        <button
          onClick={() => setShowEdmOnly(prev => !prev)}
          aria-pressed={showEdmOnly}
          className="filter-chip"
          title="Toggle to include non-EDM events too"
          style={{
            padding:'6px 10px',
            borderRadius:999,
            background: showEdmOnly ? 'linear-gradient(90deg, rgba(255,0,204,0.18), rgba(0,207,255,0.18))' : '#0f1420',
            color:'#E6E6E6',
            border:'1px solid rgba(0,255,255,0.2)'
          }}
        >
          ✅ EDM only
        </button>

        <button
          onClick={() => { setGroupFilter('all'); setShowEdmOnly(false); }}
          aria-pressed={false}
          className="filter-chip"
          title="Clear all filters"
          style={{
            padding:'6px 10px',
            borderRadius:999,
            background: '#0f1420',
            color:'#E6E6E6',
            border:'1px solid rgba(0,255,255,0.2)'
          }}
        >
          ✕ unselect all
        </button>
      </div>
      <div className={styles.eventsList}>
        {showMySubmissions && Array.isArray(mySubmissions) && mySubmissions.length > 0 && (
          <div className={styles.eventGroup}>
            <div className={styles.groupHeader}>
              <div className={styles.groupHeaderLeft}>
                <span className={styles.groupIcon}>📝</span>
                <h3 className={styles.groupTitle}>My Submissions ({mySubmissions.length})</h3>
              </div>
            </div>
            <div className={styles.groupEvents}>
              {mySubmissions.map((it) => (
                <div key={it._id} className={styles.eventCard} style={{borderColor:'rgba(0,255,255,0.15)'}}>
                  <div className={styles.eventHeader}>
                    <div className={styles.eventTitle}>
                      {it.tickets?.ticketUrl ? (
                        <a href={it.tickets.ticketUrl} target="_blank" rel="noreferrer" className="link" style={{color:'#DADADA'}}>
                          {it.title || '(untitled)'}
                        </a>
                      ) : (
                        <span style={{color:'#DADADA'}}>{it.title || '(untitled)'}</span>
                      )}
                    </div>
                    <div className={styles.eventMetaRight}>
                      <span className={styles.scorePill} style={{background:'#1a1f2e',borderColor:'rgba(0,255,255,0.15)',color:'#9CA3AF'}}>Submitted</span>
                    </div>
                  </div>
                  <div className={styles.eventMeta}>
                    <div className={styles.eventDate} style={{color:'#9CA3AF'}}>{new Date(it.startUtc).toLocaleString()}</div>
                    <div className={styles.eventVenue} style={{color:'#8B93A6'}}>
                      {it.venue?.name}{it.venue?.city ? `, ${it.venue.city}` : ''}
                    </div>
                    <div className={styles.eventPrice} style={{color:'#9CA3AF'}}>Status: {it.status}</div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
        {Object.entries(groupedEvents).map(([groupKey, groupEvents]) => {
          if (groupEvents.length === 0) return null;
          
          const isCollapsed = collapsedGroups.has(groupKey);

          return (
            <div key={groupKey} className={styles.eventGroup}>
              <div 
                className={styles.groupHeader}
                onClick={() => toggleGroupCollapse(groupKey)}
              >
                <div className={styles.groupHeaderLeft}>
                  <span className={styles.groupIcon}>
                    {groupKey === 'mustSee' ? '🎯' : 
                     groupKey === 'tonight' ? '🌙' : 
                     groupKey === 'tomorrow' ? '🌅' : 
                     groupKey === 'thisWeekend' ? '🎉' : 
                     groupKey === 'nextWeekend' ? '📅' : 
                     groupKey === 'national' ? '🍁' :
                     groupKey === 'international' ? '🌍' : '🎵'}
                  </span>
                  <h3 className={styles.groupTitle}>
                    {groupTitles[groupKey]} ({groupEvents.length})
                  </h3>
                </div>
                <div className={styles.groupHeaderRight}>
                  <span className={styles.collapseIcon}>
                    {isCollapsed ? '▶' : '▼'}
                  </span>
                </div>
              </div>
              
              {!isCollapsed && (
                <div className={styles.groupEvents}>
                  {groupEvents.map((event, index) => {
          // Format date and time for better display
          const eventDate = event.date ? new Date(event.date) : null;
          const now = new Date();
          const daysUntilEvent = eventDate ? Math.ceil((eventDate - now) / (1000 * 60 * 60 * 24)) : null;
          
          let dateDisplay = 'Date TBD';
          let timeDisplay = '';
          let urgencyClass = '';
          
          if (eventDate) {
            const dateStr = eventDate.toLocaleDateString('en-US', { 
              weekday: 'short', 
              month: 'short', 
              day: 'numeric' 
            });
            
            // Format time in user's timezone
            const timeStr = eventDate.toLocaleTimeString('en-US', {
              hour: 'numeric',
              minute: '2-digit',
              hour12: true
            });
            
            timeDisplay = timeStr;
            
            if (daysUntilEvent < 0) {
              dateDisplay = `${dateStr} (Past)`;
              urgencyClass = styles.pastEvent;
            } else if (daysUntilEvent === 0) {
              dateDisplay = `${dateStr} (Today!)`;
              urgencyClass = styles.todayEvent;
            } else if (daysUntilEvent <= 7) {
              dateDisplay = `${dateStr} (${daysUntilEvent} days)`;
              urgencyClass = styles.soonEvent;
            } else if (daysUntilEvent <= 30) {
              dateDisplay = `${dateStr} (${daysUntilEvent} days)`;
              urgencyClass = styles.thisMonthEvent;
            } else {
              dateDisplay = `${dateStr} (${daysUntilEvent} days)`;
              urgencyClass = styles.futureEvent;
            }
          }
          
      const eventId = event._id || event.id;
  const isFav = savedIds.has(eventId);
      return (
            <div 
        key={eventId || index} 
              className={`${styles.compactEventCard} ${urgencyClass}`}
              onClick={(e) => {
                console.log('🔗 Event card clicked:', {
                  eventName: event.name,
                  url: event.url,
                  ticketUrl: event.ticketUrl,
                  hasUrl: !!event.url,
                  urlValid: event.url && event.url !== '#'
                });
                
                // Prevent event bubbling from button clicks
                if (e.target.closest('a')) {
                  console.log('📎 Click was on ticket button, not card');
                  return;
                }
                
                // Choose best link; explicitly prioritize get-in and direct ticketing; avoid edmtrain when possible
                const candidates = [event.url, event.ticketUrl, event?.tickets?.ticketUrl, ...(Array.isArray(event.urls)?event.urls:[])].filter(Boolean);
                const lc = (u) => String(u).toLowerCase();
                const best =
                  // 1) get-in.com exact match
                  candidates.find(u => /\bget-in\.com\b/i.test(u)) ||
                  // 2) common direct ticketing domains
                  candidates.find(u => /(ticketmaster|ticketweb|eventbrite|dice\.fm|axs\.com|tixr\.com|seetickets|showclix|frontgatetickets|universe\.com)\b/i.test(u)) ||
                  // 3) RA direct
                  candidates.find(u => /(^|\.)ra\.co\b|residentadvisor/i.test(u)) ||
                  // 4) any non-edmtrain link
                  candidates.find(u => !/(^|\.)edmtrain\.com\b/i.test(lc(u))) ||
                  // 5) last resort
                  candidates.find(u => u && u !== '#');
                if (best) {
                  console.log('🚀 Opening best event URL:', best);
                  window.open(best, '_blank');
                } else if (event.url && event.url !== '#') {
                  console.log('🚀 Opening event URL:', event.url);
                  window.open(event.url, '_blank');
                } else if (event.ticketUrl && event.ticketUrl !== '#') {
                  console.log('🚀 Opening ticket URL:', event.ticketUrl);
                  window.open(event.ticketUrl, '_blank');
                } else {
                  console.log('❌ No valid URL found');
                }
              }}
              style={{ cursor: (event.url || event.ticketUrl) && (event.url !== '#' && event.ticketUrl !== '#') ? 'pointer' : 'default' }}
            >
              {/* Improved header with title, location, date/time, and match score */}
              <div className={styles.compactHeader}>
                <div className={styles.eventTitleCompact}>
                  <div className={styles.titleLocationRow}>
                    <h4 className={styles.eventTitleText}>{event.name || 'Untitled Event'}</h4>
                    <span className={styles.locationBadge}>
                      {typeof event.location === 'object' ? (event.location?.city || event.location?.name || 'Location TBD') : (event.location || 'Location TBD')}
                    </span>
                    {event.isSoldOut && (
                      <span className={styles.soldOutBadge} title="Tickets are sold out">SOLD OUT</span>
                    )}
                  </div>
                  <div className={styles.dateTimeRow}>
                    <div className={styles.eventDateCompact}>{dateDisplay}</div>
                    {timeDisplay && (
                      <div className={styles.eventTimeCompact}>{timeDisplay}</div>
                    )}
                  </div>
                </div>
                <div className={styles.matchScoreCompact}>
                  <EnhancedCircularProgress 
                    score={Number.isFinite(event?.personalizedScore) ? event.personalizedScore : (Number.isFinite(event?.matchScore) ? event.matchScore : 0)}
                    event={event}
                    userProfile={userProfile}
                  />
                  <button
                    type="button"
                    className={styles.saveButton}
                    aria-label={isFav ? 'Unsave event' : 'Save event'}
                    onClick={async (btnEvt) => {
                      btnEvt.stopPropagation();
                      if (!eventId) return;
                      const next = new Set(savedIds);
                      const willSave = !isFav;
                      // Optimistic update
                      if (willSave) {
                        next.add(eventId);
                        pushToast('Event saved ✓', 'success');
                      } else {
                        next.delete(eventId);
                        pushToast('Removed from favourites', 'neutral');
                      }
                      setSavedIds(next);
                      // Broadcast update so favourites page can sync
                      try { window.dispatchEvent(new CustomEvent('favouritesUpdated', { detail: { eventId, action: willSave ? 'added' : 'removed', allIds: Array.from(next) } })); } catch {}
                      try {
                        const res = willSave
                          ? await fetch('/api/user/favourites', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ eventId }) })
                          : await fetch(`/api/user/favourites?eventId=${eventId}`, { method: 'DELETE' });
                        if (!res.ok) {
                          // Revert on failure
                          const reverted = new Set(savedIds);
                          setSavedIds(reverted);
                          pushToast('Failed to update favourites', 'error');
                        }
                        // Send taste-activity feedback
                        try {
                          await fetch('/api/user/update-taste-activity', {
                            method: 'POST',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify({ type: willSave ? 'favourite_added' : 'favourite_removed', eventId })
                          });
                        } catch {}
                      } catch (e) {
                        const reverted = new Set(savedIds);
                        setSavedIds(reverted);
                        pushToast('Network error updating favourites', 'error');
                      }
                    }}
                    style={{
                      marginTop: 6,
                      background: isFav ? 'linear-gradient(90deg,#ff006e,#ff4fa3)' : 'rgba(255,255,255,0.08)',
                      border: '1px solid rgba(255,255,255,0.15)',
                      color: '#fff',
                      fontSize: 10,
                      padding: '4px 8px',
                      borderRadius: 12,
                      cursor: 'pointer',
                      transition: 'background .25s'
                    }}
                  >{isFav ? 'Saved' : 'Save'}</button>
                </div>
              </div>

              {/* Venue info without location (moved to header) */}
              <div className={styles.compactVenueInfo}>
                <span 
                  className={styles.venueName}
                  title={`Venue: ${event.displayVenue || (typeof event.venue === 'object' ? (event.venue?.name || 'TBD') : (event.venue || 'Venue details TBD'))}`}
                >
                  {event.displayVenue || (typeof event.venue === 'object' ? (event.venue?.name || 'Venue TBD') : (event.venue || 'Venue TBD'))}
                </span>
              </div>

              {/* Artist links row (Spotify/SoundCloud) */}
              {Array.isArray(event.artists) && event.artists.length > 0 && (
                <div className={styles.artistLinksRow}>
                  {event.artists.slice(0, 3).map((a, idx) => {
                    const name = typeof a === 'object' ? a?.name : a;
                    const spotifyId = typeof a === 'object' ? a?.spotifyId : null;
                    const scUrl = typeof a === 'object' ? a?.soundcloudUrl : null;
                    return (
                      <div key={idx} className={styles.artistLinkItem} title={name || 'Artist'}>
                        <span className={styles.artistName}>{name}</span>
                        <span className={styles.linkIcons}>
                          {spotifyId && (
                            <a
                              href={`https://open.spotify.com/artist/${encodeURIComponent(spotifyId)}`}
                              target="_blank" rel="noopener noreferrer"
                              aria-label="Open Spotify artist"
                              onClick={(e)=>e.stopPropagation()}
                              className={styles.iconLink}
                            >
                              🎧
                            </a>
                          )}
                          {scUrl && (
                            <a
                              href={scUrl}
                              target="_blank" rel="noopener noreferrer"
                              aria-label="Open SoundCloud artist"
                              onClick={(e)=>e.stopPropagation()}
                              className={styles.iconLink}
                            >
                              ☁️
                            </a>
                          )}
                        </span>
                      </div>
                    );
                  })}
                </div>
              )}

              {/* Generate "why this matches you" insights with tooltips */}
              <div className={styles.matchInsights}>
                {(() => {
                  const insights = [];
                  const score = event.personalizedScore || 0;
                  
                  // High match insights with explanations
                  if (score >= 80) {
                    insights.push({
                      text: "🎯 Perfect vibe match",
                      tooltip: "Score 80%+ indicates excellent compatibility with your music taste profile based on genre, venue, artist, timing, and sound analysis"
                    });
                  } else if (score >= 60) {
                    insights.push({
                      text: "✨ Strong music compatibility", 
                      tooltip: "Score 60-79% shows good alignment with your preferences, particularly in genre and artist matching"
                    });
                  }
                  
                  // Artist-based insights
                  if (event.artists && event.artists.length > 0) {
                    const artists = event.artists.slice(0, 2).map(a => typeof a === 'object' ? a.name : a);
                    if (artists.length > 0) {
                      insights.push({
                        text: `🎧 Features ${artists.join(', ')}`,
                        tooltip: `${event.artists.length} artist(s) performing. Artist variety contributes ${Math.round((event.artists.length * 4 + 8) * 100 / score)}% to your match score`
                      });
                    }
                  }
                  
                  // Genre insights with tooltips
                  if (event.genres && event.genres.length > 0) {
                    const topGenres = event.genres.slice(0, 2);
                    insights.push({
                      text: `🎵 ${topGenres.join(' & ')} vibes`,
                      tooltip: `Genre matching based on ${event.genres.length} genre(s). Genre compatibility contributes to your overall match score`
                    });
                  }
                  
                  // Urgency insights with tooltips
                  if (urgencyClass === styles.tonightEvent || urgencyClass === styles.tomorrowEvent) {
                    insights.push({
                      text: "⚡ Happening soon",
                      tooltip: "Events happening within 1-2 days get higher timing scores due to urgency and spontaneity factor"
                    });
                  }
                  
                  return insights.slice(0, 3).map((insight, idx) => (
                    <span 
                      key={idx} 
                      className={styles.insightTag}
                      title={typeof insight === 'object' ? insight.tooltip : undefined}
                    >
                      {typeof insight === 'object' ? insight.text : insight}
                    </span>
                  ));
                })()}
              </div>

              {/* Compact action row */}
              <div className={styles.compactActions}>
                {pickBestLink(event) && !event.isSoldOut && (
                  <a
                    href={pickBestLink(event)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className={styles.compactTicketButton}
                  >
                    Get Tickets
                  </a>
                )}
                {event.isSoldOut && (
                  <div className={styles.soldOutPill} title="Tickets are sold out">Sold Out</div>
                )}
                <div className={styles.compactPrice}>
                  {formatPrice(event.priceRange)}
                </div>
              </div>
            </div>
          );
        })}
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* PRESERVED: Debug information for successful loads (unchanged) */}
      {debugInfo && showDebug && (
        <div className={styles.debugInfo}>
          <h4>Debug Information</h4>
          <p><strong>Query:</strong> {debugInfo.query}</p>
          <p><strong>Timestamp:</strong> {debugInfo.timestamp}</p>
          {debugInfo.source && <p><strong>Source:</strong> {debugInfo.source}</p>}
          {/* SURGICAL ADDITION: Show filter info in debug */}
          <p><strong>Vibe Match Filter:</strong> {debugInfo.vibeMatchFilter}%</p>
          {debugInfo.eventsFiltered && (
            <p><strong>Events Filtered:</strong> {debugInfo.eventsFiltered}</p>
          )}
          {userLocation && (
            <p><strong>Location:</strong> {userLocation.city}, {userLocation.region} ({userLocation.latitude}, {userLocation.longitude})</p>
          )}
        </div>
      )}
      {/* Toasts */}
      <div style={{position:'fixed', bottom:16, right:16, display:'flex', flexDirection:'column', gap:8, zIndex:9999}}>
        {toasts.map(t => (
          <div key={t.id} style={{
            background: t.type==='error' ? 'rgba(255,68,68,0.9)' : t.type==='success' ? 'linear-gradient(90deg,#00CFFF,#FF00CC)' : 'rgba(255,255,255,0.1)',
            color:'#fff', padding:'8px 12px', borderRadius:8, fontSize:12,
            boxShadow:'0 4px 12px -2px rgba(0,0,0,0.5)',
            backdropFilter:'blur(6px)'
          }}>{t.msg}</div>
        ))}
      </div>
    </div>
  );
}

