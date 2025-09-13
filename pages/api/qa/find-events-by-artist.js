import { connectToDatabase } from '../../../lib/mongodb';

export default async function handler(req, res) {
  if (req.method !== 'GET') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  try {
    const name = String(req.query.name || '').trim();
    if (!name) {
      return res.status(400).json({ ok: false, error: 'Missing name query param' });
    }

    const rx = new RegExp(name, 'i');

  const { db } = await connectToDatabase();
  const colUnified = db.collection('events_unified');
  const colEvents = db.collection('events');

    const unifiedMatches = await colUnified
      .find({
        $or: [
          { 'artists.name': rx },
          { 'artists.artist': rx },
          { 'artistList': rx },
          { 'title': rx },
        ],
      })
      .project({
        title: 1,
        url: 1,
        date: 1,
        startLocal: 1,
        startUtc: 1,
        venue: 1,
        city: 1,
        artists: 1,
        artistList: 1,
        provider: 1,
      })
      .limit(10)
      .toArray();
    const rawMatches = await colEvents
      .find({
        $or: [
          { 'artists.name': rx },
          { 'artists.artist': rx },
          { 'artistList': rx },
          { 'title': rx },
        ],
      })
      .project({
        title: 1,
        url: 1,
        date: 1,
        startLocal: 1,
        startUtc: 1,
        venue: 1,
        city: 1,
        artists: 1,
        artistList: 1,
        provider: 1,
      })
      .limit(10)
      .toArray();

    const matches = [...unifiedMatches, ...rawMatches];
    return res.status(200).json({ ok: true, count: matches.length, name, matches, sources: { unified: unifiedMatches.length, raw: rawMatches.length } });
  } catch (err) {
    console.error('find-events-by-artist QA error:', err && err.message);
    return res.status(500).json({ ok: false, error: 'Failed to query events_unified', message: err && err.message });
  }
}
