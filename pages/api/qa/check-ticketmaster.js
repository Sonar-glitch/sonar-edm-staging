import { connectToDatabase } from '../../../lib/mongodb';
import { computeFallbackScoreDetailed, resolveVenueName, detectSoldOut } from '../events/enhanced';

function norm(s){ return (s||'').toString().trim().toLowerCase(); }

export default async function handler(req, res) {
  if (req.method !== 'GET') return res.status(405).json({ ok: false, error: 'Method not allowed' });
  try {
    const { url } = req.query || {};
    if (!url) return res.status(400).json({ ok: false, error: 'Provide Ticketmaster url' });
    const u = String(url).trim();

    // Extract TM event ID if present in URL (common formats)
    // Examples: https://www.ticketmaster.com/event/1D006057B7C51E13
    let tmId = null;
    try {
      const m = u.match(/ticketmaster\.com\/event\/([A-Z0-9]+)/i);
      if (m) tmId = m[1];
    } catch {}

    const { db } = await connectToDatabase();
    const col = db.collection('events_unified');

    const now = new Date();
    const upcoming = { $or: [ { date: { $gte: now } }, { startUtc: { $gte: now } }, { startLocal: { $gte: now } } ] };

    // Search by normalized link variants and source identifiers
    const ors = [
      { url: u },
      { sourceUrl: u },
      { providerLink: u },
      { eventUrl: u },
      { 'tickets.ticketUrl': u },
      { urls: { $elemMatch: { $regex: new RegExp(u.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i') } } }
    ];
    if (tmId) ors.push({ source: 'ticketmaster', sourceId: tmId });

    const doc = await col.findOne({ $and: [ upcoming, { $or: ors } ] });
    if (!doc) return res.status(404).json({ ok: false, error: 'Unified event not found for URL', tmId });

    const details = computeFallbackScoreDetailed(doc, {});

    const genres = Array.isArray(doc.normalizedGenres) && doc.normalizedGenres.length ? doc.normalizedGenres : (doc.genres || []);
    const genresLower = genres.map(g => norm(g));
    const edmKeywords = ['house','techno','trance','dubstep','drum & bass','dnb','bass','rave','electro','progressive house','hardstyle','psytrance','tech house','deep house'];
    const edmGeneric = ['edm','electronic','dance'];
    const nonEdmKeywords = ['rock','indie','pop','r&b','hip hop','hip-hop','country','jazz','classical','folk','blues','metal','reggae','latin'];
    const hasEdmSpecific = genresLower.some(g => edmKeywords.some(k => g.includes(k)));
    const hasEdmGeneric = genresLower.some(g => edmGeneric.some(k => g.includes(k)));
    const hasNonEdm = genresLower.some(g => nonEdmKeywords.some(k => g.includes(k)));

    const edmClassified = hasEdmSpecific || (hasEdmGeneric && !hasNonEdm);

    return res.status(200).json({
      ok: true,
      tmId,
      unifiedId: String(doc._id),
      name: doc.name || doc.title,
      date: doc.date || doc.startUtc || doc.startLocal || null,
      city: doc.city || doc?.venue?.city || null,
      venue: resolveVenueName(doc) || null,
      urls: doc.urls || [],
      source: doc.source,
      sourceId: doc.sourceId,
      artists: doc.artists || [],
      normalizedGenres: doc.normalizedGenres || [],
      rawGenres: doc.genres || [],
      audioProfile: doc.audioProfile || null,
      isSoldOut: detectSoldOut(doc),
      edm: edmClassified,
      score: details.score,
      classification: details.classification,
      breakdown: details.breakdown
    });
  } catch (err) {
    return res.status(500).json({ ok: false, error: err?.message || String(err) });
  }
}
