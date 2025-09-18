// Debug search endpoint: /api/events/search?query=marsh&city=Toronto
import { connectToDatabase } from '@/lib/mongodb';

export default async function handler(req, res) {
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' });
  try {
    const query = String(req.query.query || '').trim();
    const city = String(req.query.city || '').trim();
    const limit = Math.min(parseInt(req.query.limit || '20', 10), 100);
    const { db } = await connectToDatabase();
    const col = db.collection('events_unified');

    const filter = { date: { $gte: new Date() } };
    if (city) filter.$or = [{ 'venue.city': city }, { city }];
    if (query) {
      const rx = new RegExp(query, 'i');
      filter.$and = [
        { $or: [
          { name: rx },
          { description: rx },
          { artists: rx },
          { artistList: rx },
          { url: rx },
          { urls: rx }
        ] }
      ];
    }

  const docs = await col.find(filter).limit(limit).project({ name: 1, date: 1, venue: 1, source: 1, artists: 1, artistList: 1, url: 1, urls: 1, contributors: 1, normalizedGenres: 1 }).toArray();
    return res.status(200).json({ count: docs.length, results: docs });
  } catch (err) {
    return res.status(500).json({ error: 'SEARCH_FAILED', message: err?.message || String(err) });
  }
}
