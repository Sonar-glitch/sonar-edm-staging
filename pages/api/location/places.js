// /pages/api/location/places.js
// Venue search via Google Places Text Search API to power venue autocomplete

export default async function handler(req, res) {
  try {
    if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' });
    const q = (req.query.q || '').toString().trim();
    if (!q) return res.status(200).json({ items: [] });

    const apiKey = process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY || process.env.GOOGLE_MAPS_API_KEY;
    if (!apiKey) return res.status(200).json({ items: [] });

    const url = `https://maps.googleapis.com/maps/api/place/textsearch/json?query=${encodeURIComponent(q)}&type=establishment&key=${apiKey}`;
    const resp = await fetch(url);
    const data = await resp.json();
    if (data?.status !== 'OK' || !Array.isArray(data?.results)) {
      return res.status(200).json({ items: [] });
    }

    const items = data.results.slice(0, 8).map(r => {
      // Best-effort city/region/country from formatted_address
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

    return res.status(200).json({ items });
  } catch (e) {
    return res.status(200).json({ items: [] });
  }
}
