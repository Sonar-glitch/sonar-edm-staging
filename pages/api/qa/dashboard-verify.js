import handlerEnhanced, { computeFallbackScore, computeFallbackScoreDetailed } from '@/pages/api/events/enhanced';

export default async function handler(req, res) {
  try {
    const city = String(req.query.city || 'Toronto');
    const scoring = String(req.query.scoring || 'v2');
    const edmFocus = String(req.query.edmFocus || 'true');
    const qaEdmtrainSamples = String(req.query.qaEdmtrainSamples || 'false');
    const url = `/api/events/enhanced?city=${encodeURIComponent(city)}&limit=120&scoring=${scoring}&edmFocus=${edmFocus}&qaEdmtrainSamples=${qaEdmtrainSamples}`;

    // Call through the enhanced handler directly (server-side)
    const mockReq = { method: 'GET', query: { city, limit: '120', scoring, edmFocus, qaEdmtrainSamples } };
    const chunks = [];
    const mockRes = {
      status(code) { this._status = code; return this; },
      json(obj) { this._json = obj; return this; }
    };
    await handlerEnhanced(mockReq, mockRes);
    const data = mockRes._json || {};
    const events = Array.isArray(data.events) ? data.events : [];

    const stats = {
      total: events.length,
      edm: events.filter(e => e.classification?.isEDM).length,
      nonEdm: events.filter(e => e.classification && !e.classification.isEDM && e.classification.hasNonEDMGenre).length,
      unknown: events.filter(e => e.classification && !e.classification.isEDM && !e.classification.hasNonEDMGenre).length,
      edmtrainPresent: events.some(e => String(e.source || e.provider || '').toLowerCase().includes('edmtrain')),
      highScores: events.filter(e => (e.personalizedScore || 0) >= 80).length,
      lowScores: events.filter(e => (e.personalizedScore || 0) < 50).length,
    };

    const sample = events.slice(0, 12).map(e => ({
      id: String(e._id || e.id || ''),
      name: e.name,
      date: e.date,
      score: e.personalizedScore,
      isEDM: e.classification?.isEDM,
      provider: e.source || e.provider,
      venue: e.displayVenue || (typeof e.venue === 'object' ? e.venue?.name : e.venue),
      genres: e.normalizedGenres || e.genres || [],
      scoringVersion: e.scoringVersion || 'v1'
    }));

    res.status(200).json({ url, stats, sample, timestamp: new Date().toISOString() });
  } catch (err) {
    res.status(500).json({ error: 'dashboard-verify failed', message: err.message });
  }
}
