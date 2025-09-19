import { connectToDatabase } from '../../../lib/mongodb';
import { computeFallbackScoreDetailed, resolveVenueName, detectSoldOut } from './enhanced';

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

    const ors = [];
    if (url) {
      const u = String(url).trim();
      ors.push(
        { url: u },
        { 'tickets.ticketUrl': u },
        { sourceUrl: u },
        { providerLink: u },
        { eventUrl: u },
        { urls: u },
        { 'externalIds.ticketweb': u },
        { 'externalIds.ticketmaster': u },
        { sourceId: u }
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
    let usedFallback = false;
    let docs = await col.find(query).limit(parseInt(limit) || 5).toArray();
    // Fallback: if searching by exact URL and nothing upcoming found, try without upcoming filter
    if ((!docs || docs.length === 0) && url) {
      const fallbackQuery = { $and: [ cityFilter, { $or: ors } ] };
      docs = await col.find(fallbackQuery).limit(parseInt(limit) || 5).toArray();
      usedFallback = true;
    }

    const enriched = docs.map(d => {
      // Build match diagnostics for transparency
      const match = { matched: {}, upcoming: false };
      try {
        const u = (url || '').trim();
        if (u) {
          const urlFields = [
            ['url', d?.url],
            ['tickets.ticketUrl', d?.tickets?.ticketUrl],
            ['sourceUrl', d?.sourceUrl],
            ['providerLink', d?.providerLink],
            ['eventUrl', d?.eventUrl],
            ['urls[0]', Array.isArray(d?.urls) && d.urls.find?.(x => x === u)],
            ['externalIds.ticketweb', d?.externalIds?.ticketweb],
            ['externalIds.ticketmaster', d?.externalIds?.ticketmaster],
            ['sourceId', d?.sourceId]
          ];
          urlFields.forEach(([k,v]) => { if (v && String(v) === u) match.matched[k] = true; });
        }
        if (text) {
          const nameHit = (d?.name && new RegExp(text, 'i').test(d.name)) || false;
          const titleHit = (d?.title && new RegExp(text, 'i').test(d.title)) || false;
          if (nameHit) match.matched['name'] = true;
          if (titleHit) match.matched['title'] = true;
        }
        const cityHit = (d?.venue?.city === city) || (d?.city === city);
        if (cityHit) match.matched['city'] = true;
        const upcomingHit = (d?.date && new Date(d.date) >= now) || (d?.startUtc && new Date(d.startUtc) >= now) || (d?.startLocal && new Date(d.startLocal) >= now);
        match.upcoming = !!upcomingHit;
        match.fallbackUsed = usedFallback;
      } catch {}
      const details = computeFallbackScoreDetailed(d, {});
      const artistsCount = (Array.isArray(d.artists) && d.artists.length > 0)
        ? d.artists.length
        : (Array.isArray(d.artistList) ? d.artistList.length : 0);
      const genresCount = (Array.isArray(d.normalizedGenres) && d.normalizedGenres.length > 0)
        ? d.normalizedGenres.length
        : (Array.isArray(d.genres) ? d.genres.length : 0);
      return {
        _id: d._id,
        name: d.name || d.title,
        url: d.url || d?.tickets?.ticketUrl || d.sourceUrl || (Array.isArray(d.urls) && d.urls.length ? d.urls[0] : null),
        city: d.city || d?.venue?.city || null,
        date: d.date || d.startUtc || d.startLocal || null,
        isSoldOut: detectSoldOut(d),
        venueName: resolveVenueName(d),
        source: d.source || null,
        contributors: Array.isArray(d.contributors) ? d.contributors : [],
        match,
        identifiers: {
          sourceId: d.sourceId || null,
          externalIds: d.externalIds || {},
        },
        artists: Array.isArray(d.artists) ? d.artists.map(a => ({
          name: (typeof a === 'object' ? a?.name : a) || null,
          spotifyId: typeof a === 'object' ? a?.spotifyId : null,
          soundcloudUrl: typeof a === 'object' ? a?.soundcloudUrl : null
        })) : (Array.isArray(d.artistList) ? d.artistList.map(n => ({ name: n })) : []),
        normalizedGenres: Array.isArray(d.normalizedGenres) ? d.normalizedGenres : (Array.isArray(d.genres) ? d.genres : []),
        musicApiData: {
          audioProfile: d?.musicApiData?.audioProfile || d?.soundProfile || null,
          recommendations: {
            similarArtists: Array.isArray(d?.musicApiData?.recommendations?.similarArtists) ? d.musicApiData.recommendations.similarArtists : []
          }
        },
        audioStatus: (d?.musicApiData?.audioProfile || d?.soundProfile) ? 'ready' : 'not_enriched',
        score: details.score,
        hardCap: details.hardCap,
        classification: details.classification,
        breakdown: details.breakdown,
        artistsCount,
        genresCount
      };
    });

    return res.status(200).json({ count: enriched.length, results: enriched, query, usedFallback });
  } catch (err) {
    console.error('qa-lookup error:', err);
    return res.status(500).json({ error: 'Internal error', details: err?.message || String(err) });
  }
}
