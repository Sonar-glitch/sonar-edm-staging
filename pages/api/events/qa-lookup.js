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
        genresCount: genresArr.length
      };
    });

    // Fallback: if URL provided and artists missing in DB results, append parsed link details
    try {
      const noArtists = enriched.length === 0 || enriched.every(r => !r || !r.artistsCount);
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
            genresCount: Array.isArray(d.genres) ? d.genres.length : 0
          };
          enriched.push(fallbackItem);
        }
      }
    } catch {/* non-fatal */}

    return res.status(200).json({ count: enriched.length, results: enriched, query });
  } catch (err) {
    console.error('qa-lookup error:', err);
    return res.status(500).json({ error: 'Internal error', details: err?.message || String(err) });
  }
}
