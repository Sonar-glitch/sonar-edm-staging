// Lightweight debug endpoint to inspect server-side score vs vibe filter application
// GET /api/debug/score-check?name=Test&genres=house,techno&vibe=60
import { computeFallbackScoreDetailed } from '../events/enhanced';

export default function handler(req, res) {
  try {
    const { name = 'Test Event', genres = '', vibe = '0' } = req.query;
    const event = {
      name: String(name),
      genres: String(genres).split(',').map(s => s.trim()).filter(Boolean),
      date: new Date(Date.now() + 7*24*60*60*1000).toISOString(),
      source: 'debug'
    };
    const details = computeFallbackScoreDetailed(event, {});
    const personalizedScore = details.score;
    const vibeMatch = parseInt(vibe, 10) || 0;
    const passes = (Number.isFinite(vibeMatch) && vibeMatch > 0) ? (vibeMatch >= vibeMatch) : (personalizedScore >= (parseInt(vibe,10)||0));
    return res.status(200).json({ personalizedScore, vibeMatch, passes, breakdown: details.breakdown });
  } catch (e) {
    return res.status(500).json({ error: e?.message || 'unknown-error' });
  }
}
