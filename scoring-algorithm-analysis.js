// Standalone script to analyze scoring algorithm effectiveness
// Run with: node scoring-algorithm-analysis.js

// Mock user preferences for testing
const mockUserPrefs = {
  topArtists: [
    { name: 'lane 8', id: 'lane8' },
    { name: 'marsh', id: 'marsh' },
    { name: 'ben böhmer', id: 'ben-bohmer' }
  ],
  preferredGenres: ['progressive house', 'melodic techno', 'deep house'],
  preferredVenues: ['rebel', 'toybox'],
  preferredVenueTypes: ['club', 'warehouse'],
  venueTypeWeights: { club: 0.8, arena: -0.3 },
  recentGenreUps: ['progressive house', 'melodic house'],
  savedEventIds: ['event123']
};

// Mock events for testing
const mockEvents = [
  {
    _id: 'event1',
    name: 'Lane 8 Live',
    artists: [{ name: 'Lane 8' }],
    genres: ['progressive house', 'melodic house'],
    normalizedGenres: ['progressive house', 'melodic house'],
    source: 'edmtrain',
    venue: { name: 'Rebel Nightclub' },
    date: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000) // 7 days from now
  },
  {
    _id: 'event2', 
    name: 'Classical Concert',
    artists: [{ name: 'Symphony Orchestra' }],
    genres: ['classical', 'orchestra'],
    normalizedGenres: ['classical'],
    source: 'ticketmaster',
    venue: { name: 'Concert Hall' },
    date: new Date(Date.now() + 14 * 24 * 60 * 60 * 1000)
  },
  {
    _id: 'event3',
    name: 'Random Club Night',
    artists: [],
    genres: ['dance', 'electronic'],
    normalizedGenres: ['dance', 'electronic'],
    source: 'ticketmaster',
    venue: { name: 'Local Club' },
    date: new Date(Date.now() + 3 * 24 * 60 * 60 * 1000)
  },
  {
    _id: 'event4',
    name: 'Museum Exhibition Opening',
    artists: [],
    genres: [],
    normalizedGenres: [],
    source: 'eventbrite',
    venue: { name: 'Art Museum' },
    description: 'Historic art exhibition tour',
    date: new Date(Date.now() + 10 * 24 * 60 * 60 * 1000)
  },
  {
    _id: 'event5',
    name: 'Mathame Live Set',
    artists: [{ name: 'Mathame' }],
    genres: ['melodic techno', 'progressive house'],
    normalizedGenres: ['melodic techno', 'progressive house'],
    source: 'residentadvisor',
    venue: { name: 'Warehouse Space' },
    date: new Date(Date.now() + 5 * 24 * 60 * 60 * 1000)
  }
];

// Import scoring function - simplified version
function deriveNormalizedGenres(ev) {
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
  return out;
}

function classifyVenueType(event) {
  const venueName = (typeof event?.venue === 'object' ? (event.venue?.name || '') : (event?.venue || '')).toLowerCase();
  if (venueName.includes('club')) return { type: 'club', confidence: 0.9 };
  if (venueName.includes('warehouse')) return { type: 'warehouse', confidence: 0.8 };
  if (venueName.includes('museum')) return { type: 'museum', confidence: 0.9 };
  if (venueName.includes('hall')) return { type: 'hall', confidence: 0.7 };
  return { type: 'unknown', confidence: 0.0 };
}

function computeFallbackScoreDetailed(event, userPrefs = {}) {
  const name = ((event?.name || event?.title || '')).toLowerCase();
  const desc = (event?.description || '').toLowerCase();
  const full = `${name} ${desc}`;
  const venueName = (typeof event?.venue === 'object' ? (event.venue?.name || '') : (event?.venue || '')).toLowerCase();
  const genres = deriveNormalizedGenres(event);
  const artists = Array.isArray(event?.artists) ? event.artists : [];
  const provider = (event?.source || event?.provider || '').toLowerCase();
  const eventIdStr = String(event?._id || '');

  const breakdown = [];
  let score = 25; breakdown.push(['base', 25]); // Reduced from 35 to 25

  // Music heuristics
  const musicHints = ['dj','music','concert','festival','electronic','house','techno','edm','dance','club','live','artist'];
  const nonMusicHints = ['museum','exhibition','tour','historic','theatre tour','castle'];
  const hasMusicHint = musicHints.some(k => full.includes(k) || venueName.includes(k));
  const hasNonMusic = nonMusicHints.some(k => full.includes(k));
  const knownMusicProvider = ['edmtrain','songkick','bandsintown','ticketmaster','ticketweb','residentadvisor','ra.co'].some(p => provider.includes(p));

  // EDM classification
  const edmKeywords = ['house','techno','trance','dubstep','drum & bass','dnb','bass','rave','electro','progressive','progressive house','hardstyle','psytrance','tech house','deep house'];
  const edmGeneric = ['edm','electronic','dance','dance/electronic','dance electronic'];
  const nonEdmKeywords = ['rock','indie','pop','r&b','hip hop','hip-hop','country','jazz','classical','folk','blues','metal','reggae','world','bollywood','indian','pakistani','desi','sufi','qawwali','bhangra','punjabi','hindi','urdu','latin','alternative','singer-songwriter','punk','emo','grunge','soul','funk','gospel'];
  const genresLower = genres.map(g => String(g).toLowerCase());
  const hasEDMGenreSpecific = genresLower.some(g => edmKeywords.some(k => g.includes(k)));
  const hasEDMGenreGeneric = genresLower.some(g => edmGeneric.some(k => g.includes(k)));
  const hasEDMGenre = hasEDMGenreSpecific || hasEDMGenreGeneric;
  const hasNonEDMGenre = genresLower.some(g => nonEdmKeywords.some(k => g.includes(k)));
  const textEDMMatch = edmKeywords.some(k => full.includes(k)) || ['edmtrain','residentadvisor','ra.co'].some(p => provider.includes(p));

  if (hasMusicHint || knownMusicProvider) { score += 12; breakdown.push(['music-signal', 12]); } // Reduced from 20 to 12
  if (genres.length > 0) { const v = Math.min(15, genres.length * 3); score += v; breakdown.push(['genres', v]); }
  if (artists.length > 0) { const v = Math.min(15, artists.length * 4); score += v; breakdown.push(['artists', v]); }

  // User preference matching
  const preferredGenres = Array.isArray(userPrefs?.preferredGenres) ? userPrefs.preferredGenres.map(g => String(g).toLowerCase()) : [];
  const userAllowsNonEdm = preferredGenres.some(g => nonEdmKeywords.some(k => g.includes(k)));
  let hardCap = 96;

  // Artist overlap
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

  // EDM preference logic
  if (!userAllowsNonEdm) {
    if (hasNonEDMGenre && !hasEDMGenre) {
      score -= 30; breakdown.push(['non-edm-penalty', -30]);
      hardCap = Math.min(hardCap, 52); breakdown.push(['cap-non-edm', 52]);
    } else if (!hasEDMGenre && !textEDMMatch && !hasMusicHint && !knownMusicProvider) {
      hardCap = Math.min(hardCap, 58); breakdown.push(['cap-unknown-genre', 58]);
      score -= 5; breakdown.push(['unknown-minor-penalty', -5]);
    }
    if (hasEDMGenre || textEDMMatch) {
      score += 6; breakdown.push(['edm-preference', 6]);
    }
  }

  // Genre preference overlap
  if (preferredGenres.length > 0 && genres.length > 0) {
    const overlap = genres.map(g => g.toLowerCase()).filter(g => preferredGenres.includes(g));
    if (overlap.length > 0) { const v = Math.min(15, overlap.length * 5); score += v; breakdown.push(['pref-genre-overlap', v]); } // Increased from 10/4 to 15/5
  }

  // Timing bonus
  const now = new Date();
  const dt = event?.date ? new Date(event.date) : null;
  if (dt && !isNaN(dt)) {
    const days = Math.ceil((dt - now) / (1000*60*60*24));
    if (days >= 0 && days <= 7) { score += 7; breakdown.push(['timing-0-7d', 7]); }
    else if (days <= 30) { score += 4; breakdown.push(['timing-8-30d', 4]); }
    else { score += 2; breakdown.push(['timing-30d+', 2]); }
  }

  // Venue type bonus
  const vType = classifyVenueType(event);
  try {
    const weights = userPrefs?.venueTypeWeights && typeof userPrefs.venueTypeWeights === 'object' ? userPrefs.venueTypeWeights : null;
    if (weights && vType.type && vType.type !== 'unknown') {
      const w = Number(weights[vType.type]);
      if (!isNaN(w) && w !== 0) {
        const v = Math.round(10 * vType.confidence * w);
        score += v; breakdown.push([w > 0 ? 'venue-bonus' : 'venue-penalty', v]);
      }
    }
  } catch {}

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
    
    if (!hasUserArtistMatch && !hasUserGenreMatch && !hasUserVenueMatch && !hasUserSavedMatch) {
      // No user preference indicators found - apply penalty to reduce generic high scores
      score -= 8; breakdown.push(['no-user-match-penalty', -8]);
    }
  } catch {}

  // Apply hard cap
  const clamped = Math.max(10, Math.min(hardCap, Math.round(score)));

  return {
    score: clamped,
    rawScore: score,
    breakdown,
    hardCap,
    classification: {
      hasEDMGenre,
      hasNonEDMGenre,
      isEDM: hasEDMGenre || textEDMMatch,
      hasMusicHint,
      knownMusicProvider,
      venueType: vType?.type || 'unknown'
    }
  };
}

// Analyze each mock event
console.log('=== SCORING ALGORITHM ANALYSIS ===\n');

mockEvents.forEach((event, index) => {
  console.log(`Event ${index + 1}: ${event.name}`);
  console.log(`Artists: ${event.artists.map(a => a.name).join(', ') || 'None'}`);
  console.log(`Genres: ${event.genres.join(', ') || 'None'}`);
  console.log(`Source: ${event.source}`);
  console.log(`Venue: ${typeof event.venue === 'object' ? event.venue.name : event.venue}`);
  
  const scoring = computeFallbackScoreDetailed(event, mockUserPrefs);
  
  console.log(`\nSCORING RESULTS:`);
  console.log(`Final Score: ${scoring.score}/${scoring.hardCap} (raw: ${scoring.rawScore})`);
  console.log(`Classification: ${scoring.classification.isEDM ? 'EDM' : 'Non-EDM'}`);
  
  console.log(`\nBreakdown:`);
  scoring.breakdown.forEach(([key, value]) => {
    console.log(`  ${key}: ${value > 0 ? '+' : ''}${value}`);
  });
  
  // Calculate user match strength
  const userMatchFactors = ['artist-overlap', 'pref-genre-overlap', 'venue-bonus', 'saved-event'].map(key => 
    scoring.breakdown.find(([k]) => k === key)?.[1] || 0
  );
  const userMatchTotal = userMatchFactors.reduce((sum, val) => sum + Math.abs(val), 0);
  
  console.log(`\nUser Match Strength: ${userMatchTotal} points`);
  if (scoring.score > 80 && userMatchTotal < 10) {
    console.log(`🚨 HIGH SCORE WITH LOW USER MATCH - Potential algorithm issue!`);
  }
  
  console.log(`\n${'='.repeat(60)}\n`);
});

// Summary analysis
console.log('=== SUMMARY ANALYSIS ===');
const scores = mockEvents.map(e => computeFallbackScoreDetailed(e, mockUserPrefs).score);
const userMatchTotals = mockEvents.map(e => {
  const scoring = computeFallbackScoreDetailed(e, mockUserPrefs);
  return ['artist-overlap', 'pref-genre-overlap', 'venue-bonus', 'saved-event']
    .map(key => scoring.breakdown.find(([k]) => k === key)?.[1] || 0)
    .reduce((sum, val) => sum + Math.abs(val), 0);
});

console.log(`Average Score: ${(scores.reduce((a, b) => a + b, 0) / scores.length).toFixed(1)}`);
console.log(`Score Range: ${Math.min(...scores)} - ${Math.max(...scores)}`);
console.log(`Average User Match: ${(userMatchTotals.reduce((a, b) => a + b, 0) / userMatchTotals.length).toFixed(1)} points`);
console.log(`High scores (>80) with low user match (<10): ${scores.filter((score, i) => score > 80 && userMatchTotals[i] < 10).length}/${scores.length}`);

console.log('\n=== IDENTIFIED ISSUES ===');
console.log('1. Base score (35) + basic signals can easily reach 70+ without user matching');
console.log('2. Generic music hints (+20) and genre presence (+15) provide large boosts');
console.log('3. User preference matching provides relatively small benefits');
console.log('4. Events without strong user preference overlap still score highly');
console.log('\n=== RECOMMENDATIONS ===');
console.log('1. Lower base score to 20-25');
console.log('2. Reduce generic music signal bonus to 10-15');
console.log('3. Increase user preference matching bonuses');
console.log('4. Add penalty for events with no user preference indicators');