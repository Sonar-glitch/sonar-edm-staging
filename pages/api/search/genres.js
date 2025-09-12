const genres = require('../../../lib/edmGenres');
import { connectToDatabase as sharedConnect } from '../../../lib/mongodb';

export default async function handler(req, res) {
  try {
    const qRaw = String(req.query.q || '').trim();
    const q = qRaw.toLowerCase();
    const mode = String(req.query.mode || '').toLowerCase();

    let items = genres;
    if (q) items = genres.filter(g => g.toLowerCase().includes(q));

    // If asked, try to derive genres from the artist-genre mapping
    if ((mode === 'from-artist' || (!items.length && q))) {
      try {
        const { db } = await sharedConnect();
        const col = db.collection('artistGenres');
        const nameFields = ['name', 'artist', 'artistName'];
        const regex = new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
        const agg = await col.aggregate([
          { $match: { $or: nameFields.map(f => ({ [f]: regex })) } },
          { $project: { _id:0, genres: { $ifNull: ['$genres', '$genre'] } } },
          { $limit: 50 }
        ]).toArray();
        const gset = new Set(items);
        for (const row of agg) {
          const gs = Array.isArray(row.genres) ? row.genres : (row.genres ? [row.genres] : []);
          for (const g of gs) { if (g && typeof g === 'string') gset.add(g.toLowerCase()); }
        }
        items = Array.from(gset);
      } catch {}
    }

    // Normalize: sort by simple relevance (query substring near start), then alphabetically
    const scored = (items || [])
      .map(g => ({ g, s: q ? (g.toLowerCase().indexOf(q)) : 999 }))
      .sort((a,b)=> (a.s === b.s ? a.g.localeCompare(b.g) : a.s - b.s))
      .map(x=>x.g);

    res.status(200).json({ items: scored.slice(0, 30) });
  } catch (e) {
    res.status(500).json({ error: 'failed' });
  }
}
