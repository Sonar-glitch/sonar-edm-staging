import { validateEventLink } from '../../../lib/eventLinkValidator';

// Helper to fetch JSON from local API with timeout (server-to-server)
async function getJSON(baseUrl, path, { timeout = 5000 } = {}) {
  if (!baseUrl) return null;
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeout);
  try {
    const r = await fetch(new URL(path, baseUrl).toString(), { signal: ctrl.signal });
    clearTimeout(t);
    if (!r.ok) return null;
    return await r.json();
  } catch {
    return null;
  }
}

export default async function handler(req, res) {
  try {
    if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  const { url, mode } = req.body || {};
  const result = await validateEventLink(url);
  const baseUrl = `${(req.headers['x-forwarded-proto']||'https')}://${req.headers.host}`;

    // Best-effort enrichment: for extracted artists, add genres and links from our collections
    try {
      const d = result?.details;
      if (result?.isValid && d) {
        // Normalize artist names list
        const names = Array.isArray(d.artistNames) ? d.artistNames : (Array.isArray(d.artists) ? d.artists.map(a => (typeof a === 'string' ? a : a?.name)).filter(Boolean) : []);
        const unique = Array.from(new Set(names.map(n => String(n).trim()).filter(Boolean)));

        const genreSet = new Set();
        const enrichedArtists = [];
        for (const name of unique.slice(0, 5)) {
          const a = { name };
          // Genres
          const g = await getJSON(baseUrl, `/api/search/genres?q=${encodeURIComponent(name)}&mode=from-artist`);
          const gItems = Array.isArray(g?.items) ? g.items : [];
          if (gItems.length) {
            a.genres = gItems.slice(0, 5);
            gItems.slice(0, 6).forEach(x => genreSet.add(x));
          }

          // Artist search to pull canonical links
          const s = await getJSON(baseUrl, `/api/search/artists?q=${encodeURIComponent(name)}&limit=1`);
          const item = Array.isArray(s?.items) && s.items[0] ? s.items[0] : null;
          if (item?.links) a.links = item.links;
          enrichedArtists.push(a);
        }

        if (!d.genres && genreSet.size) d.genres = Array.from(genreSet);
        if (enrichedArtists.length) d.artists = enrichedArtists;
      }
    } catch { /* non-fatal */ }

    // Optional robust mode: delegate to a headful worker if configured
    try {
      if (mode === 'robust' && process.env.ROBUST_FETCH_URL && url) {
        const ctrl = new AbortController();
        const t = setTimeout(() => ctrl.abort(), 20000);
        const robustResp = await fetch(process.env.ROBUST_FETCH_URL, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ url }),
          signal: ctrl.signal
        }).catch(()=>null);
        clearTimeout(t);
        if (robustResp && robustResp.ok) {
          const robustData = await robustResp.json().catch(()=>null);
          if (robustData && robustData.details) {
            // Prefer robust details for missing fields
            result.details = {
              ...(result.details || {}),
              ...robustData.details
            };
            // If robust succeeded, clear blocked flag
            if (result.details && result.details.blocked && !robustData.details.blocked) {
              delete result.details.blocked;
              delete result.details.blockedReason;
            }
            result.robust = { used: true, source: 'external', ok: true };
          } else {
            result.robust = { used: true, source: 'external', ok: false };
          }
        } else {
          result.robust = { used: true, source: 'external', ok: false };
        }
      } else if (mode === 'robust') {
        // No external worker configured; surface capability to client
        result.robust = { used: false, source: 'none', ok: false };
      }
    } catch { /* non-fatal robust path */ }

    return res.status(200).json(result);
  } catch (e) {
    return res.status(500).json({ error: 'INTERNAL', message: e.message });
  }
}
