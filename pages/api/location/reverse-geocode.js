// Simple stub reverse geocode endpoint to prevent 404s and provide minimal location data.
export default async function handler(req, res) {
  if (req.method !== 'GET') {
    return res.status(405).json({ error: 'Method not allowed' });
  }
  try {
    const { lat, lon } = req.query;
    if (!lat || !lon) {
      return res.status(400).json({ error: 'Missing lat/lon' });
    }
    const latitude = parseFloat(lat);
    const longitude = parseFloat(lon);

    // If within ~75km of Toronto center, hard-resolve as Toronto per product rule
    const toronto = { lat: 43.6532, lon: -79.3832 };
    const toRad = (d) => (d * Math.PI) / 180;
    const R = 6371; // km
    const dLat = toRad(latitude - toronto.lat);
    const dLon = toRad(longitude - toronto.lon);
    const a = Math.sin(dLat/2)*Math.sin(dLat/2) + Math.cos(toRad(toronto.lat))*Math.cos(toRad(latitude))*Math.sin(dLon/2)*Math.sin(dLon/2);
    const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1-a));
    const distKm = R * c;
    if (isFinite(distKm) && distKm <= 75) {
      return res.status(200).json({
        latitude,
        longitude,
        city: 'Toronto',
        region: 'Ontario',
        country: 'Canada',
        source: 'toronto-fallback'
      });
    }

    // Minimal stub but avoid 'Unknown' UX: echo coordinates as best-effort city label
    return res.status(200).json({
      latitude,
      longitude,
      city: req.query.city || 'Your Location',
      region: req.query.region || 'Unknown',
      country: req.query.country || 'Unknown',
      source: 'stub'
    });
  } catch (e) {
    return res.status(500).json({ error: 'Reverse geocode failed', message: e.message });
  }
}
