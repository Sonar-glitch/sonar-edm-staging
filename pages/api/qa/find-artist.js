import { connectToDatabase } from '../../../lib/mongodb';

export default async function handler(req, res) {
  if (req.method !== 'GET') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  try {
    const namesParam = String(req.query.names || '').trim();
    const names = namesParam
      ? namesParam.split(',').map(s => s.trim()).filter(Boolean)
      : ['Mathame', 'SOTA', 'HOLY PRIEST'];

    const { db } = await connectToDatabase();
    const col = db.collection('artistGenres');

    const results = {};
    for (const n of names) {
      const rx = new RegExp(n, 'i');
      const docs = await col
        .find({ $or: [ { name: rx }, { artist: rx }, { artistName: rx }, { originalName: rx } ] })
        .project({ name: 1, artist: 1, artistName: 1, originalName: 1, spotifyId: 1, normalizedGenres: 1, genres: 1, essentiaAudioProfile: 1 })
        .limit(10)
        .toArray();

      results[n] = docs.map(d => ({
        id: String(d._id),
        name: d.name || d.artist || d.artistName || d.originalName,
        spotifyId: d.spotifyId || null,
        normalizedGenres: Array.isArray(d.normalizedGenres) && d.normalizedGenres.length
          ? d.normalizedGenres
          : (Array.isArray(d.genres) ? d.genres : []),
        hasEssentia: !!d.essentiaAudioProfile
      }));
    }

    return res.status(200).json({ ok: true, count: Object.values(results).reduce((a,arr)=>a+arr.length,0), results, timestamp: new Date().toISOString() });
  } catch (err) {
    console.error('find-artist QA error:', err && err.message);
    return res.status(500).json({ ok: false, error: 'Failed to query artistGenres', message: err && err.message });
  }
}
