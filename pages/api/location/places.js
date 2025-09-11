// /pages/api/location/places.js
// Venue/address search via Google Places Text Search API with OSM fallback

export default async function handler(req, res) {
  try {
    if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' });
    const q = (req.query.q || '').toString().trim();
    if (!q) return res.status(200).json({ items: [], provider: 'none' });

    const pickApiKey = () =>
      process.env.NEXT_PUBLIC_GOOGLE_PLACES_API_KEY ||
      process.env.GOOGLE_PLACES_API_KEY ||
      process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY ||
      process.env.GOOGLE_MAPS_API_KEY ||
      process.env.MAPS_API_KEY || '';

    const mapGoogleToItems = (results) => {
      return results.slice(0, 8).map(r => {
        const parts = (r.formatted_address || '').split(',').map(s => s.trim());
        const country = parts.at(-1) || '';
        const region = parts.length >= 2 ? parts.at(-2) : '';
        const city = parts.length >= 3 ? parts.at(-3) : '';
        return {
          name: r.name,
          formattedAddress: r.formatted_address,
          city,
          region,
          country,
          place_id: r.place_id,
          location: r.geometry?.location || null
        };
      });
    };

    const mapOsmToItems = (results) => {
      return results.slice(0, 8).map(r => {
        const disp = r.display_name || '';
        const name = r.namedetails?.name || r.name || disp.split(',')[0];
        const city = r.address?.city || r.address?.town || r.address?.village || r.address?.municipality || '';
        const region = r.address?.state || r.address?.region || '';
        const country = r.address?.country || '';
        return {
          name,
          formattedAddress: disp,
          city,
          region,
          country,
          place_id: r.place_id || r.osm_id || disp,
          location: r.lat && r.lon ? { lat: Number(r.lat), lng: Number(r.lon) } : null
        };
      });
    };

    const apiKey = pickApiKey();
    let items = [];
    let provider = 'none';
    let biasApplied = false;

    // Optional location bias for Google (PLACES_BIAS_LOCATION="lat,lng", PLACES_BIAS_RADIUS in meters)
    const biasLoc = (process.env.PLACES_BIAS_LOCATION || '').trim();
    const biasRadius = (process.env.PLACES_BIAS_RADIUS || '').trim();
    const biasParams = (biasLoc && /^-?\d+(?:\.\d+)?,-?\d+(?:\.\d+)?$/.test(biasLoc) && biasRadius)
      ? `&location=${encodeURIComponent(biasLoc)}&radius=${encodeURIComponent(biasRadius)}`
      : '';

    // Try Google first if available
    if (apiKey) {
      try {
        const url = `https://maps.googleapis.com/maps/api/place/textsearch/json?query=${encodeURIComponent(q)}&type=establishment${biasParams}&key=${apiKey}`;
        const resp = await fetch(url);
        const data = await resp.json();
        if (data?.status === 'OK' && Array.isArray(data?.results)) {
          items = mapGoogleToItems(data.results);
          provider = 'google';
          biasApplied = Boolean(biasParams);
        }
      } catch { /* fall through to OSM */ }
    }

    // Fallback to Nominatim when Google is unavailable or empty
    if (items.length === 0) {
      try {
        const url = `https://nominatim.openstreetmap.org/search?format=jsonv2&addressdetails=1&namedetails=1&limit=8&q=${encodeURIComponent(q)}`;
        const resp = await fetch(url, { headers: { 'User-Agent': 'Sonar-EDM/1.0 (staging) contact@sonar.edm' } });
        const data = await resp.json();
        if (Array.isArray(data) && data.length) {
          items = mapOsmToItems(data);
          provider = 'osm';
          biasApplied = false;
        }
      } catch { /* ignore */ }
    }

    return res.status(200).json({ items, provider, biasApplied });
  } catch (e) {
    return res.status(200).json({ items: [], provider: 'error' });
  }
}
