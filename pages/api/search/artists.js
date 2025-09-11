import { connectToDatabase as sharedConnect } from '../../../lib/mongodb';

const DB_NAME = process.env.MONGODB_DB || 'sonar';

export default async function handler(req, res) {
  try {
    const { q = '', limit = '10' } = req.query || {};
    const query = String(q).trim();
    if (!query) return res.status(200).json({ items: [] });

    const { db } = await sharedConnect();
    const col = db.collection('artistGenres');

    // Try common field names used across our datasets
    const nameFields = ['name', 'artist', 'artistName'];
    const regex = new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');

    const items = await col
      .aggregate([
        { $match: { $or: nameFields.map(f => ({ [f]: regex })) } },
        { $project: {
            _id: 0,
            name: { $ifNull: ['$name', { $ifNull: ['$artist', '$artistName'] }] },
            genres: { $ifNull: ['$genres', '$genre'] },
            spotifyId: 1,
            spotifyUrl: 1,
            soundcloudUrl: 1,
            popularity: 1
        } },
        { $limit: Math.min(parseInt(limit) || 10, 25) }
      ]).toArray();

    // Normalize + add best-effort links
    const normalized = items.map(it => {
      const name = it.name || query;
      const spotify = it.spotifyUrl || (it.spotifyId ? `https://open.spotify.com/artist/${it.spotifyId}` : `https://open.spotify.com/search/${encodeURIComponent(name)}`);
      const soundcloud = it.soundcloudUrl || `https://soundcloud.com/search?q=${encodeURIComponent(name)}`;
      return {
        name,
        genres: Array.isArray(it.genres) ? it.genres : (it.genres ? [it.genres] : []),
        links: { spotify, soundcloud },
        popularity: it.popularity || null
      };
    });

    res.status(200).json({ items: normalized });
  } catch (e) {
    console.error('artists search error:', e.message);
    res.status(500).json({ error: 'search_failed' });
  }
}
