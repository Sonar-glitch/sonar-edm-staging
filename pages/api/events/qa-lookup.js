import { connectToDatabase } from '../../../lib/mongodb';
import { computeFallbackScoreDetailed, resolveVenueName, detectSoldOut } from './enhanced';
import { validateEventLink } from '../../../lib/eventLinkValidator';

export default async function handler(req, res) {
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' });
  try {
    const { url, title, city = 'Toronto', limit = '5' } = req.query;
    if (!url && !title) return res.status(400).json({ error: 'Provide url or title' });

    const { db } = await connectToDatabase();
    const col = db.collection('events_unified');

    const now = new Date();
    const baseUpcoming = { $or: [ { date: { $gte: now } }, { startUtc: { $gte: now } }, { startLocal: { $gte: now } } ] };
    const text = (title || '').trim();

    // Parse link to derive artists/city/date for matching
    let parsed = null;
    let linkArtistsRaw = [];
    let linkArtistsNorm = [];
    let parsedDate = null;
    let parsedCity = null;
    let parsedTitle = null;
    const norm = (s)=> String(s||'').normalize('NFKD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim().replace(/\s+/g,' ');
    if (url) {
      try {
        const v = await validateEventLink(String(url));
        if (v && v.isValid && v.details) {
          parsed = v.details;
          const names = Array.isArray(parsed.artistNames) ? parsed.artistNames : (Array.isArray(parsed.artists) ? parsed.artists.map(a => (typeof a === 'string' ? a : a?.name)).filter(Boolean) : []);
          linkArtistsRaw = Array.from(new Set(names.map(x => String(x).trim()).filter(Boolean)));
          linkArtistsNorm = linkArtistsRaw.map(norm).filter(Boolean);
          parsedDate = parsed.dateISO || parsed.date || null;
          parsedCity = parsed.city || null;
          parsedTitle = parsed.title || null;
        }
      } catch {}
    }

    const ors = [];
    if (url) {
      const u = String(url).trim();
      ors.push(
        { url: u },
        { 'tickets.ticketUrl': u },
        { sourceUrl: u },
        { providerLink: u },
        { eventUrl: u }
      );
    }
    if (text) {
      ors.push(
        { name: { $regex: text, $options: 'i' } },
        { title: { $regex: text, $options: 'i' } }
      );
    }
    // Prefer same city when possible
    const cityFilter = { $or: [ { 'venue.city': city }, { city } ] };

    const query = { $and: [ baseUpcoming, cityFilter, { $or: ors } ] };
    const docs = await col.find(query).limit(parseInt(limit) || 5).toArray();

    const enriched = docs.map(d => {
      const details = computeFallbackScoreDetailed(d, {});
      const artistsArr = Array.isArray(d.artists) ? d.artists : [];
      const genresArr = Array.isArray(d.normalizedGenres) ? d.normalizedGenres : [];
      // Compute artist match diagnostics if we have parsed link artists
      let matchedArtists = [];
      let artistMatch = false;
      let venueDateMatch = false;
      if (linkArtistsNorm.length) {
        const eventNames = [];
        if (Array.isArray(d.artists)) {
          for (const a of d.artists) {
            if (!a) continue;
            if (typeof a === 'string') eventNames.push(a);
            else if (a.name) eventNames.push(a.name);
          }
        }
        if (Array.isArray(d.artistList)) eventNames.push(...d.artistList);
        const eventNamesNorm = Array.from(new Set(eventNames.map(norm).filter(Boolean)));
        matchedArtists = linkArtistsNorm.filter(n => eventNamesNorm.includes(n));
        artistMatch = matchedArtists.length > 0;
        // Fallback: if no structured artists matched, try title/name contains the artist tokens
        if (!artistMatch) {
          const titleNorm = norm(d.name || d.title || '');
          if (titleNorm) {
            const found = linkArtistsNorm.filter(n => titleNorm.includes(n));
            if (found.length) { artistMatch = true; matchedArtists = Array.from(new Set([...(matchedArtists||[]), ...found])); }
          }
        }
      }
      // Venue+date heuristic match
      try {
        if (parsed && parsed.venueName && (d.date || d.startUtc || d.startLocal)) {
          const evDate = new Date(d.date || d.startUtc || d.startLocal);
          const linkDt = parsedDate ? new Date(parsedDate) : null;
          const sameDay = linkDt ? evDate.toISOString().slice(0,10) === linkDt.toISOString().slice(0,10) : false;
          const evVenue = resolveVenueName(d) || d?.venue?.name || '';
          const v1 = norm(evVenue);
          const v2 = norm(parsed.venueName);
          if (v1 && v2 && v1 === v2 && sameDay) venueDateMatch = true;
        }
      } catch {}
      return {
        _id: d._id,
        name: d.name || d.title,
        url: d.url || d?.tickets?.ticketUrl || d.sourceUrl || null,
        city: d.city || d?.venue?.city || null,
        date: d.date || d.startUtc || d.startLocal || null,
        isSoldOut: detectSoldOut(d),
        venueName: resolveVenueName(d),
        score: details.score,
        hardCap: details.hardCap,
        classification: details.classification,
        breakdown: details.breakdown,
        artistsCount: artistsArr.length,
        genresCount: genresArr.length,
        artistMatch,
        matchedArtists: matchedArtists,
        venueDateMatch
      };
    });

    // If URL provided and DB results did not match artists or are empty, try an artist-based match
    const seenIds = new Set(enriched.map(e => String(e._id || '')));
    if (url && linkArtistsNorm.length) {
      const haveArtistMatch = enriched.some(e => e.artistMatch);
      if (!haveArtistMatch) {
        // Build a relaxed search: same city, within +/- 7 days if date known, else upcoming
        const cityToUse = city || parsedCity || null;
        const ands = [ baseUpcoming ];
        if (cityToUse) ands.push({ $or: [ { 'venue.city': cityToUse }, { city: cityToUse } ] });
        if (parsedDate) {
          const dt = new Date(parsedDate);
          if (!isNaN(dt.getTime())) {
            const start = new Date(dt.getTime() - 7*24*60*60*1000);
            const end = new Date(dt.getTime() + 7*24*60*60*1000);
            ands.push({ $or: [ { date: { $gte: start, $lte: end } }, { startUtc: { $gte: start, $lte: end } }, { startLocal: { $gte: start, $lte: end } } ] });
          }
        }
        // Narrow to reasonable candidates; artist matching done in-memory for normalized names
        const cand = await col.find({ $and: ands }).limit(50).toArray();
        for (const d of cand) {
          const eventNames = [];
          if (Array.isArray(d.artists)) {
            for (const a of d.artists) {
              if (!a) continue;
              if (typeof a === 'string') eventNames.push(a);
              else if (a.name) eventNames.push(a.name);
            }
          }
          if (Array.isArray(d.artistList)) eventNames.push(...d.artistList);
          const eventNamesNorm = Array.from(new Set(eventNames.map(norm).filter(Boolean)));
          const inter = linkArtistsNorm.filter(n => eventNamesNorm.includes(n));
          if (inter.length) {
            const details = computeFallbackScoreDetailed(d, {});
            if (!seenIds.has(String(d._id))) {
              enriched.push({
                _id: d._id,
                name: d.name || d.title,
                url: d.url || d?.tickets?.ticketUrl || d.sourceUrl || null,
                city: d.city || d?.venue?.city || null,
                date: d.date || d.startUtc || d.startLocal || null,
                isSoldOut: detectSoldOut(d),
                venueName: resolveVenueName(d),
                score: details.score,
                hardCap: details.hardCap,
                classification: details.classification,
                breakdown: details.breakdown,
                artistsCount: Array.isArray(d.artists) ? d.artists.length : 0,
                genresCount: Array.isArray(d.normalizedGenres) ? d.normalizedGenres.length : 0,
                artistMatch: true,
                matchedArtists: inter
              });
            }
          }
        }
      }
    }

    // Fallback: if URL provided and no artists found anywhere, append parsed link details as last resort
    try {
      const noArtists = enriched.length === 0 || enriched.every(r => !r || (!r.artistsCount && !r.artistMatch));
      if (url && noArtists) {
        const parsed = await validateEventLink(String(url));
        if (parsed && parsed.isValid && parsed.details) {
          const d = parsed.details;
          const artists = Array.isArray(d.artistNames) ? d.artistNames : (Array.isArray(d.artists) ? d.artists.map(a => (typeof a === 'string' ? a : a?.name)).filter(Boolean) : []);
          const fallbackItem = {
            _id: null,
            name: d.title || '(parsed event)',
            url: d.sourceUrl || url,
            city: d.city || city || null,
            date: d.dateISO || d.date || null,
            isSoldOut: false,
            venueName: d.venueName || null,
            score: 0,
            hardCap: false,
            classification: { provider: 'link-parse', isEDM: undefined, reasons: ['parsed-from-link'] },
            breakdown: [],
            artistsCount: artists.length,
            genresCount: Array.isArray(d.genres) ? d.genres.length : 0,
            artistMatch: false,
            matchedArtists: []
          };
          enriched.push(fallbackItem);
        }
      }
    } catch {/* non-fatal */}

    const parsedSummary = parsed ? {
      title: parsedTitle || null,
      artistNames: linkArtistsRaw,
      city: parsedCity || null,
      date: parsedDate || null,
      venueName: parsed?.venueName || null
    } : null;

    return res.status(200).json({ count: enriched.length, results: enriched, query, parsed: parsedSummary });
  } catch (err) {
    console.error('qa-lookup error:', err);
    return res.status(500).json({ error: 'Internal error', details: err?.message || String(err) });
  }
}
