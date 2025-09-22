import { connectToDatabase } from '../../../lib/mongodb';
import { computeFallbackScoreDetailed } from '../events/enhanced';

function toKey(s){ return String(s||'').trim().toLowerCase(); }

// GET /api/qa/compare?url=... or &title=...&city=Toronto&limit=3
// Optional overrides via body (POST) or query (JSON-string):
//  Event overrides (legacy What‑If):
//   - artists: string[]
//   - normalizedGenres: string[]
//   - provider: string
//   - venueName: string
//   - daysUntil: number
//   - text: append text hints into name/description
//  Simulated user profile (new):
//   - userArtists: string[]
//   - userGenres: string[]
//   - userAudioProfile: { energy?: number, danceability?: number, valence?: number }
//   - userVenueTypes: string[]  // e.g., ['edm_club','festival']
export default async function handler(req, res){
  if (req.method !== 'GET' && req.method !== 'POST') return res.status(405).json({ error:'Method not allowed' });
  try {
  const { url, title, city = 'Toronto', limit = '3' } = req.query;
    const overrides = req.method === 'POST' ? (req.body || {}) : (req.query?.overrides ? JSON.parse(req.query.overrides) : {});
    if (!url && !title) return res.status(400).json({ error:'Provide url or title' });

    const { db } = await connectToDatabase();
    const col = db.collection('events_unified');
    const now = new Date();
    const upcoming = { $or: [ { date: { $gte: now } }, { startUtc: { $gte: now } }, { startLocal: { $gte: now } } ] };
    const ors = [];
    if (url) {
      const u = String(url).trim();
      const variants = new Set([u]);
      // Build canonical variants (strip tracking params/hash, drop query entirely, normalize host)
      try {
        const U = new URL(u);
        // variant: strip common tracking params and hash
        const dropKeys = ['utm_source','utm_medium','utm_campaign','utm_term','utm_content','aff','ref','fbclid','gclid','mc_cid','mc_eid','hss_channel','hss_channel_landing'];
        const noTrack = new URL(u);
        dropKeys.forEach((k)=> noTrack.searchParams.delete(k));
        noTrack.hash = '';
        variants.add(noTrack.toString());
        // variant: no query/hash at all
        const noQuery = new URL(u);
        noQuery.search = '';
        noQuery.hash = '';
        variants.add(noQuery.toString());
        // variant: normalized host (lowercase, strip www), keep path only
        const host = (U.host || '').toLowerCase().replace(/^www\./,'');
        variants.add(`${U.protocol}//${host}${U.pathname}`);
      } catch {}

      // Push exact-match ors for each variant across common url fields
      for (const v of variants) {
        ors.push(
          { url: v },
          { 'tickets.ticketUrl': v },
          { 'tickets.url': v },
          { sourceUrl: v },
          { providerLink: v },
          { eventUrl: v },
          { urls: v },
          { 'externalIds.ticketweb': v },
          { 'externalIds.ticketmaster': v },
          { sourceId: v }
        );
      }

      // If Eventbrite ID present, add regex fallback across url fields
      try {
        const idMatch = u.match(/eventbrite\.[^\/]+\/e\/[^?#]*?(\d{7,})/i) || u.match(/(?:tickets[-\/]|-tickets-)(\d{7,})/i) || u.match(/(\d{9,})/);
        const id = idMatch ? idMatch[1] : null;
        if (id) {
          const re = new RegExp(id);
          ors.push(
            { url: { $regex: re } },
            { 'tickets.ticketUrl': { $regex: re } },
            { 'tickets.url': { $regex: re } },
            { sourceUrl: { $regex: re } },
            { providerLink: { $regex: re } },
            { eventUrl: { $regex: re } },
            { urls: { $regex: re } }
          );
        }
      } catch {}
    }
    if (title) ors.push({ name: { $regex: title, $options: 'i' } }, { title: { $regex: title, $options: 'i' } });
    // Apply city filter only for title-based searches; for direct URL lookups, search all cities
    const filters = [];
    if (!url && city && String(city).toLowerCase() !== 'any') {
      filters.push({ $or: [ { 'venue.city': city }, { city } ] });
    }
    filters.push({ $or: ors });
    const query = { $and: filters };

    const docs = await col.find(query).limit(parseInt(limit)||3).toArray();
    if (!docs.length) return res.status(404).json({ error:'No matches' });

    const deriveNormalized = (ev) => {
      try {
        const apiGs = ev?.musicApiData?.dominantGenres;
        const list = Array.isArray(apiGs) && apiGs.length ? apiGs : (Array.isArray(ev?.normalizedGenres) && ev.normalizedGenres.length ? ev.normalizedGenres : (Array.isArray(ev?.genres) ? ev.genres : []));
        const seen = new Set(); const out = [];
        list.forEach(g => { const s = toKey(g); if (s && !seen.has(s)) { seen.add(s); out.push(s); } });
        // Do NOT append umbrella 'edm' here; treat it as a flag elsewhere, not a scoring/display genre
        return out.filter(g => g !== 'edm');
      } catch { return []; }
    };

  const results = docs.map(d => {
      // As-stored
      const asStoredGenres = Array.isArray(d.normalizedGenres) && d.normalizedGenres.length ? d.normalizedGenres : (Array.isArray(d.genres) ? d.genres : []);
      const asStored = computeFallbackScoreDetailed(d, {});
      // Derived (feed)
      const derivedDoc = { ...d, normalizedGenres: deriveNormalized(d) };
      const asDerived = computeFallbackScoreDetailed(derivedDoc, {});
      // What-if with overrides
      const whatIfDoc = { ...derivedDoc };
      if (Array.isArray(overrides.artists)) whatIfDoc.artists = overrides.artists.map(a => (typeof a === 'string' ? { name: a } : a));
      if (Array.isArray(overrides.normalizedGenres)) {
        const og = overrides.normalizedGenres.map(toKey);
        // Force scorer to use override genres by setting musicApiData dominantGenres
        whatIfDoc.normalizedGenres = og;
        whatIfDoc.musicApiData = { ...(whatIfDoc.musicApiData || {}), dominantGenres: og };
      }
      if (overrides.provider) whatIfDoc.source = overrides.provider;
      if (overrides.venueName) whatIfDoc.venue = { ...(whatIfDoc.venue || {}), name: overrides.venueName };
      if (overrides.text) whatIfDoc.description = ((whatIfDoc.description || '') + ' ' + overrides.text).trim();
      // Optional timing override via daysUntil (integer >=0)
      const daysUntil = Number(overrides.daysUntil);
      if (isFinite(daysUntil) && daysUntil >= 0) {
        const dt = new Date(Date.now() + Math.round(daysUntil) * 24 * 60 * 60 * 1000);
        whatIfDoc.date = dt;
        whatIfDoc.startUtc = dt.toISOString();
      }
      const asWhatIf = computeFallbackScoreDetailed(whatIfDoc, {});

      // Build simulated user profile preferences
      const userPrefs = {};
      if (Array.isArray(overrides.userGenres)) {
        const seen = new Set();
        userPrefs.preferredGenres = overrides.userGenres.map(toKey).filter(g=>{ if(!g||g==='edm') return false; if(seen.has(g)) return false; seen.add(g); return true; });
      }
      if (Array.isArray(overrides.userArtists)) {
        const seenA = new Set();
        userPrefs.topArtists = overrides.userArtists
          .map(a => (typeof a === 'string' ? { name: a } : a))
          .filter(a => { const n = toKey(a?.name||a?.id); if(!n) return false; if(seenA.has(n)) return false; seenA.add(n); return true; });
      }
      // Map recent genre ups from either name for compatibility
      const rawUps = Array.isArray(overrides.recentGenreUps) ? overrides.recentGenreUps
        : (Array.isArray(overrides.userRecentGenreUps) ? overrides.userRecentGenreUps : []);
      if (rawUps.length) {
        const seenU = new Set();
        userPrefs.recentGenreUps = rawUps.map(toKey).filter(g=>{ if(!g||g==='edm') return false; if(seenU.has(g)) return false; seenU.add(g); return true; });
      }
  if (overrides.userAudioProfile && typeof overrides.userAudioProfile === 'object') {
        const ap = overrides.userAudioProfile;
        const norm = (v) => {
          const n = Number(v);
          if (!isFinite(n)) return undefined;
          if (n > 1) return Math.max(0, Math.min(1, n / 100));
          if (n < 0) return 0;
          return n; // already 0-1
        };
        const energy = norm(ap.energy);
        const danceability = norm(ap.danceability);
        const valence = norm(ap.valence);
        userPrefs.audioProfile = { energy, danceability, valence };
      }
      if (Array.isArray(overrides.userVenueTypes) && overrides.userVenueTypes.length) {
        userPrefs.preferredVenueTypes = overrides.userVenueTypes;
        userPrefs.venueTypeWeights = Object.fromEntries(overrides.userVenueTypes.map(t => [t, 1.0]));
      }

      // Event/user/match triple
  const matchDetails = computeFallbackScoreDetailed(derivedDoc, userPrefs);
  const eventOnly = computeFallbackScoreDetailed(derivedDoc, {});
  const userOnly = computeFallbackScoreDetailed(null, userPrefs);

      // Derive base vs recency components from breakdown
      const bd = Array.isArray(matchDetails?.breakdown) ? matchDetails.breakdown : [];
      const additive = bd.filter(([k]) => !String(k).startsWith('cap-'));
      const recencyBoost = additive
        .filter(([k]) => String(k).startsWith('recency-'))
        .reduce((s, [, v]) => s + (Number(v) || 0), 0);
      const baseMatchScore = additive
        .filter(([k]) => !String(k).startsWith('recency-'))
        .reduce((s, [, v]) => s + (Number(v) || 0), 0);
      const userEcho = {
        preferredGenres: Array.isArray(userPrefs.preferredGenres) ? userPrefs.preferredGenres : [],
        topArtists: Array.isArray(userPrefs.topArtists) ? userPrefs.topArtists : [],
        soundProfile: userPrefs.soundProfile || null,
        preferredVenueTypes: Array.isArray(userPrefs.preferredVenueTypes) ? userPrefs.preferredVenueTypes : [],
      };

      // Add a basic lineup score (count artists weighted by headliner flag if present)
      const lineupScore = (()=>{
        try{
          const arts = Array.isArray(derivedDoc.artists)? derivedDoc.artists: [];
          if (!arts.length) return 0;
          let s = 0;
          arts.forEach(a=>{ const isHeadliner = !!(a && typeof a==='object' && a.headliner); s += isHeadliner ? 4 : 3; });
          return Math.min(15, s);
        }catch{ return 0; }
      })();

      return {
        _id: d._id,
        name: d.name || d.title,
        url: d.url || d?.tickets?.ticketUrl || d.sourceUrl || (Array.isArray(d.urls)&&d.urls.length?d.urls[0]:null),
        city: d.city || d?.venue?.city || null,
        stored: { score: asStored.score, breakdown: asStored.breakdown, normalizedGenres: asStoredGenres.filter?.(g => g !== 'edm') || [], artists: d.artists || [] },
        feed: { score: asDerived.score, breakdown: asDerived.breakdown, normalizedGenres: (derivedDoc.normalizedGenres || []).filter(g => g !== 'edm'), artists: derivedDoc.artists || [] },
        whatIf: { score: asWhatIf.score, breakdown: asWhatIf.breakdown, normalizedGenres: (whatIfDoc.normalizedGenres || []).filter(g => g !== 'edm'), artists: whatIfDoc.artists || [] },
        // New structured sections
        event: {
          normalizedGenres: (derivedDoc.normalizedGenres || []).filter(g => g !== 'edm'),
          artists: Array.isArray(derivedDoc.artists) ? derivedDoc.artists : [],
          provider: derivedDoc.source || null,
          venue: derivedDoc.venue || null,
          classification: asDerived.classification || null,
          audioProfile: derivedDoc?.musicApiData?.audioProfile || derivedDoc?.soundProfile || null,
          audioStatus: (derivedDoc?.musicApiData?.audioProfile || derivedDoc?.soundProfile) ? 'ready' : 'not_enriched',
          similarArtists: Array.isArray(derivedDoc?.musicApiData?.recommendations?.similarArtists) ? derivedDoc.musicApiData.recommendations.similarArtists : []
        },
        user: userEcho,
        match: { score: matchDetails.score, breakdown: matchDetails.breakdown, hardCap: matchDetails.hardCap, eventScore: eventOnly.score, userScore: userOnly?.score ?? null, lineupScore, base: baseMatchScore, recencyBoost }
      };
    });

    return res.status(200).json({ count: results.length, results, overrides });
  } catch (e) {
    console.error('qa/compare error', e);
    return res.status(500).json({ error:'INTERNAL', message: e.message });
  }
}
