// Minimal IP-based location endpoint with safe Toronto fallback.
// Avoids 404s for client calls from EnhancedPersonalizedDashboard and EnhancedEventList.
// In production, replace with a real IP geolocation service via env-configured URL.

function handler(req, res) {
  if (req.method !== 'GET') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  try {
    // 0) If user has a default location cookie, honor it first
    try {
      const cookie = req.headers?.cookie || '';
      const match = cookie.split(';').map(s=>s.trim()).find(s=>s.startsWith('userLocation='));
      if (match) {
        const v = decodeURIComponent(match.split('=')[1] || '');
        const j = JSON.parse(v);
        if (j && j.latitude && j.longitude) {
          return res.status(200).json({
            city: j.city || 'Unknown',
            region: j.region || 'Unknown',
            country: j.country || 'Unknown',
            latitude: j.latitude,
            longitude: j.longitude,
            lat: j.latitude,
            lon: j.longitude,
            source: 'cookie-userLocation'
          });
        }
      }
    } catch {}

    // Best-effort header-based hints (CDN/proxy specific); often unavailable on Heroku
    const h = req.headers || {};
    const hintedCity = h['x-vercel-ip-city'] || h['x-geo-city'] || h['cf-ipcity'] || h['x-appengine-city'];
    const hintedRegion = h['x-vercel-ip-country-region'] || h['x-geo-region'] || h['cf-region'] || h['x-appengine-region'];
    const hintedCountry = h['x-vercel-ip-country'] || h['x-geo-country'] || h['cf-ipcountry'] || h['x-appengine-country'];

    // Known cloud DC cities that shouldn't be surfaced to users
    const knownDataCenters = new Set(['Ashburn', 'Boardman', 'Dulles', 'The Dalles', 'Council Bluffs', 'Mountain View']);

    // If we have reasonable hints and city isn't a DC, surface them but include Toronto lat/lon fallback until real geo lookup is wired
  if (hintedCity && !knownDataCenters.has(String(hintedCity))) {
      return res.status(200).json({
        city: String(hintedCity),
        region: hintedRegion ? String(hintedRegion) : 'Unknown',
        country: hintedCountry ? String(hintedCountry) : 'Unknown',
        // Provide approximate Toronto coords as neutral fallback for map-based features
        latitude: 43.6532,
        longitude: -79.3832,
        lat: 43.6532,
        lon: -79.3832,
        source: 'header-hints+toronto-fallback'
      });
    }

    // Default: Toronto fallback per product rule
    return res.status(200).json({
      city: 'Toronto',
      region: 'Ontario',
      country: 'Canada',
      latitude: 43.6532,
      longitude: -79.3832,
      lat: 43.6532,
      lon: -79.3832,
      source: 'toronto-fallback'
    });
  } catch (e) {
    return res.status(500).json({ error: 'IP location lookup failed', message: e.message });
  }
}

module.exports = handler;
 
