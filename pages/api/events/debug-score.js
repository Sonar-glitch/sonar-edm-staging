// GET /api/events/debug-score?lat=..&lon=..&city=..&userEmail=..&vibe=..
// Returns raw events with fallback scoring details to debug non-music classification and scores
import { connectToDatabase } from '@/lib/mongodb';
import { computeFallbackScore } from './enhanced';

export default async function handler(req, res) {
  try {
    const { lat = '43.6532', lon = '-79.3832', city = 'Toronto', limit = '50', userEmail } = req.query;
    const { db } = await connectToDatabase();
    const eventsCollection = db.collection('events_unified');

    const numLat = parseFloat(lat); const numLon = parseFloat(lon);
    let events = [];
    try {
      events = await eventsCollection.find({
        date: { $gte: new Date() },
        $or: [
          { 'location': { $near: { $geometry: { type: 'Point', coordinates: [numLon, numLat] }, $maxDistance: 50 * 1609.34 } } },
          { 'venue.location': { $near: { $geometry: { type: 'Point', coordinates: [numLon, numLat] }, $maxDistance: 50 * 1609.34 } } }
        ]
      }).limit(parseInt(limit) || 50).toArray();
    } catch {
      events = await eventsCollection.find({ date: { $gte: new Date() }, $or: [{ 'venue.city': city }, { 'city': city }] }).limit(parseInt(limit) || 50).toArray();
    }

    // Load userPrefs if available
    let userPrefs = {};
    try {
      if (userEmail) {
        const profile = await db.collection('userProfiles').findOne({ email: String(userEmail).toLowerCase() });
        userPrefs = profile?.preferences || {};
      }
    } catch {}

    const analyzed = events.map(ev => {
      const score = Number.isFinite(ev.personalizedScore) ? ev.personalizedScore : (Number.isFinite(ev.matchScore) ? ev.matchScore : computeFallbackScore(ev, userPrefs));
      const name = (ev?.name || '').toLowerCase();
      const desc = (ev?.description || '').toLowerCase();
      const full = `${name} ${desc}`;
      const venueName = (typeof ev?.venue === 'object' ? (ev.venue?.name || '') : (ev?.venue || '')).toLowerCase();
      const provider = (ev?.source || ev?.provider || '').toLowerCase();
      const musicHints = ['dj','music','concert','festival','electronic','house','techno','edm','dance','club','live','artist'];
      const nonMusicHints = ['museum','exhibition','tour','historic','theatre tour','castle'];
      const hasMusicHint = musicHints.some(k => full.includes(k) || venueName.includes(k));
      const hasNonMusic = nonMusicHints.some(k => full.includes(k));
      const knownMusicProvider = ['edmtrain','songkick','bandsintown','ticketmaster','residentadvisor','ra.co'].some(p => provider.includes(p));
      return {
        _id: ev._id,
        name: ev.name,
        date: ev.date,
        venue: typeof ev.venue === 'object' ? ev.venue?.name : ev.venue,
        provider: ev.source || ev.provider,
        genres: ev.genres || [],
        artists: ev.artists || [],
        score,
        musicHints: { hasMusicHint, hasNonMusic, knownMusicProvider },
      };
    });

    analyzed.sort((a,b) => b.score - a.score);
    return res.status(200).json({ city, count: analyzed.length, analyzed, timestamp: new Date().toISOString() });
  } catch (e) {
    return res.status(500).json({ error: 'debug failed', message: e.message });
  }
}
