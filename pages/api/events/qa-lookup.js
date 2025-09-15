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

    return res.status(200).json({ count: enriched.length, results: enriched, query });
  } catch (err) {
    console.error('qa-lookup error:', err);
    return res.status(500).json({ error: 'Internal error', details: err?.message || String(err) });
  }
}
