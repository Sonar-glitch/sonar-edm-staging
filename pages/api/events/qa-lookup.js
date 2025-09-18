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
        { urls: u }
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
    let docs = await col.find(query).limit(parseInt(limit) || 5).toArray();
    // Fallback: if searching by exact URL and nothing upcoming found, try without upcoming filter
    if ((!docs || docs.length === 0) && url) {
      const fallbackQuery = { $and: [ cityFilter, { $or: ors } ] };
      docs = await col.find(fallbackQuery).limit(parseInt(limit) || 5).toArray();
    }

    const enriched = docs.map(d => {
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
        artists: Array.isArray(d.artists) ? d.artists.map(a => ({
          name: (typeof a === 'object' ? a?.name : a) || null,
          spotifyId: typeof a === 'object' ? a?.spotifyId : null,
          soundcloudUrl: typeof a === 'object' ? a?.soundcloudUrl : null
        })) : (Array.isArray(d.artistList) ? d.artistList.map(n => ({ name: n })) : []),
        normalizedGenres: Array.isArray(d.normalizedGenres) ? d.normalizedGenres : (Array.isArray(d.genres) ? d.genres : []),
        score: details.score,
        hardCap: details.hardCap,
        classification: details.classification,
        breakdown: details.breakdown,
        artistsCount,
        genresCount
      };
    });

    return res.status(200).json({ count: enriched.length, results: enriched, query });
  } catch (err) {
    console.error('qa-lookup error:', err);
    return res.status(500).json({ error: 'Internal error', details: err?.message || String(err) });
  }
}
