// GET /api/qa/find-event?url=... or ?q=title-substring
// Returns the first matching unified event with computed score/classification details
import { connectToDatabase } from '../../../../lib/mongodb';
import { computeFallbackScoreDetailed } from '../events/enhanced';

export default async function handler(req, res) {
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' });
  const { url, q } = req.query || {};
  if (!url && !q) return res.status(400).json({ error: 'Provide url or q' });
  try {
    const { db } = await connectToDatabase();
    const col = db.collection('events_unified');
    let doc = null;
    if (url) {
      doc = await col.findOne({ urls: { $elemMatch: { $regex: new RegExp(url.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i') } } });
    }
    if (!doc && q) {
      doc = await col.findOne({ $or: [ { name: { $regex: q, $options: 'i' } }, { title: { $regex: q, $options: 'i' } } ] });
    }
    if (!doc) return res.status(404).json({ error: 'Not found' });
    const details = computeFallbackScoreDetailed(doc, { preferredGenres: ['house','techno','electronic','dance'] });
    return res.status(200).json({
      _id: doc._id,
      name: doc.name || doc.title || 'Untitled',
      date: doc.date || doc.startUtc || null,
      venue: doc.venue || null,
      source: doc.source || null,
      urls: doc.urls || [],
      genres: doc.genres || [],
      artists: doc.artists || [],
      personalizedScore: details.score,
      classification: details.classification,
      breakdown: details.breakdown,
      hardCap: details.hardCap
    });
  } catch (e) {
    return res.status(500).json({ error: 'INTERNAL', message: e.message });
  }
}
