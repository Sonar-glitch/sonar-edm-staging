const genres = require('../../../lib/edmGenres');

export default async function handler(req, res) {
  try {
    const q = String(req.query.q || '').trim().toLowerCase();
    let items = genres;
    if (q) items = genres.filter(g => g.toLowerCase().includes(q));
    res.status(200).json({ items: items.slice(0, 30) });
  } catch (e) {
    res.status(500).json({ error: 'failed' });
  }
}
