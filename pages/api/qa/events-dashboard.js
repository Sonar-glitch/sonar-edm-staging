// QA Events Diagnostics Endpoint
// GET /api/qa/events-dashboard
// Returns diagnostics on raw events before frontend dedup logic for proof & regression tracking.

import { connectToDatabase } from '@/lib/mongodb';
// Correct relative path: from pages/api/qa -> pages/api/events
import { computeFallbackScoreDetailed } from '../events/enhanced';

export default async function handler(req, res) {
  if (req.method !== 'GET') {
    return res.status(405).json({ error: 'Method not allowed' });
  }
  const started = Date.now();
  try {
    const { lat='43.6532', lon='-79.3832', city='Toronto', radius='50', limit='150' } = req.query;
    const numLat = parseFloat(lat); const numLon = parseFloat(lon); const numRadius = parseInt(radius);
    const { db } = await connectToDatabase();
    const col = db.collection('events_unified');
    const q = {
      date: { $gte: new Date() },
      $or: [
        { 'location': { $near: { $geometry: { type: 'Point', coordinates: [numLon, numLat] }, $maxDistance: numRadius * 1609.34 } } },
        { 'venue.location': { $near: { $geometry: { type: 'Point', coordinates: [numLon, numLat] }, $maxDistance: numRadius * 1609.34 } } }
      ]
    };
    let baseEvents = [];
    try {
      baseEvents = await col.find(q).limit(parseInt(limit) || 150).toArray();
      if (!baseEvents || baseEvents.length === 0) {
        const fallbackQ = { date: { $gte: new Date() }, $or: [ { 'venue.city': city }, { city } ] };
        baseEvents = await col.find(fallbackQ).limit(parseInt(limit) || 150).toArray();
      }
    } catch (geoErr) {
      const fallbackQ = { date: { $gte: new Date() }, $or: [ { 'venue.city': city }, { city } ] };
      baseEvents = await col.find(fallbackQ).limit(parseInt(limit) || 150).toArray();
    }

    // Compute diagnostics on unmodified baseEvents
    const byId = new Map();
    const compositeCounts = new Map();
    const breakdownMismatch = [];
    const nonEdmHighScore = [];
    const capped = [];
    const rawDiagnostics = [];

    let edmCount = 0, nonEdmCount = 0, unknownCount = 0;
    for (const ev of baseEvents) {
      const id = ev._id?.toString();
      if (id) byId.set(id, (byId.get(id) || 0) + 1);
      // Normalize date field to ISO date string safely; handle numbers and invalids
      let dateKey = '';
      try {
        if (ev.date instanceof Date) dateKey = ev.date.toISOString();
        else if (typeof ev.date === 'string') dateKey = ev.date;
        else if (typeof ev.date === 'number' && Number.isFinite(ev.date)) dateKey = new Date(ev.date).toISOString();
        else if (ev.date && typeof ev.date === 'object' && typeof ev.date.toISOString === 'function') dateKey = ev.date.toISOString();
      } catch {}
      if (typeof dateKey !== 'string') dateKey = '';
      let dateKeySafe = '';
      try { dateKeySafe = dateKey.slice(0,10); } catch { dateKeySafe = ''; }
      if (!dateKey && ev.date && typeof ev.date !== 'string') {
        // Log minimal type info; avoid huge payloads
        console.log('[QA:events-dashboard] Non-string date encountered', {
          type: typeof ev.date,
          keys: ev.date && typeof ev.date === 'object' ? Object.keys(ev.date).slice(0,5) : null
        });
      }
      const composite = `${(ev.source||ev.provider||'').toLowerCase()}|${(ev.name||'').toLowerCase()}|${dateKeySafe}`;
      compositeCounts.set(composite, (compositeCounts.get(composite) || 0) + 1);

      // Derive fallback score details (mirrors enhanced endpoint pre-enhancement)
      let details; try { details = computeFallbackScoreDetailed(ev, { preferredGenres: ['house','techno','electronic','dance'] }); } catch { details = { score: 0, breakdown: [], hardCap: 96, classification: {} }; }
      const sum = (details.breakdown || []).reduce((s,[,v]) => s + (Number(v)||0), 0);
      if (Math.abs(sum - details.score) > 1) breakdownMismatch.push(ev._id);
      if (details.classification && !details.classification.isEDM && details.score > 60) nonEdmHighScore.push({ id: ev._id, name: ev.name, score: details.score });
      if (details.hardCap < 96) capped.push({ id: ev._id, cap: details.hardCap, score: details.score });
      if (details.classification) {
        if (details.classification.isEDM) edmCount++; else if (details.classification.hasNonEDMGenre) nonEdmCount++; else unknownCount++;
      } else unknownCount++;
      rawDiagnostics.push({ id: ev._id, name: ev.name, personalizedScore: details.score, hardCap: details.hardCap, classification: details.classification });
    }

    const duplicateIds = Array.from(byId.entries()).filter(([,c]) => c>1).map(([id,c]) => ({ id, count: c }));
    const duplicateComposites = Array.from(compositeCounts.entries()).filter(([,c]) => c>1).map(([k,c]) => ({ key: k, count: c }));

    res.status(200).json({
      city,
      queried: baseEvents.length,
      duplicates: {
        idLevel: duplicateIds,
        compositeLevel: duplicateComposites,
        idDuplicateTotal: duplicateIds.reduce((a,b)=>a+(b.count-1),0),
        compositeDuplicateTotal: duplicateComposites.reduce((a,b)=>a+(b.count-1),0)
      },
      mismatches: breakdownMismatch.length,
      nonEdmHighScoreCount: nonEdmHighScore.length,
      nonEdmHighScoreSample: nonEdmHighScore.slice(0,5),
      cappedCount: capped.length,
      cappedSample: capped.slice(0,5),
  classificationDistribution: { edm: edmCount, nonEdm: nonEdmCount, unknown: unknownCount },
      latencyMs: Date.now()-started,
      timestamp: new Date().toISOString()
    });
  } catch (e) {
    res.status(500).json({ error: 'Diagnostics failed', message: e.message, latencyMs: Date.now()-started });
  }
}
