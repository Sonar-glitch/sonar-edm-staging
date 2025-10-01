// Lightweight debug endpoint to inspect server-side score vs threshold application
// GET /api/debug/score-check?name=Test&genres=house,techno&min=60
import { computeFallbackScoreDetailed } from '../events/enhanced';

export default function handler(req, res) {
  try {
    const { name = 'Test Event', genres = '', min = '0' } = req.query;
    const event = {
      name: String(name),
      genres: String(genres).split(',').map(s => s.trim()).filter(Boolean),
      date: new Date(Date.now() + 7*24*60*60*1000).toISOString(),
      source: 'debug'
    };
    const details = computeFallbackScoreDetailed(event, {});
    const personalizedScore = details.score;
    const threshold = parseInt(min, 10) || 0;
    const passes = personalizedScore >= threshold;
    return res.status(200).json({ personalizedScore, threshold, passes, breakdown: details.breakdown });
  } catch (e) {
    return res.status(500).json({ error: e?.message || 'unknown-error' });
  }
}
