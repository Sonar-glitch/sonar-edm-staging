// pages/api/user/trigger-taste-collection.js
// 🎵 TASTE COLLECTION TRIGGER API (browser-friendly)
// Primary: call the collector handler directly (no network). Fallback: POST via fetch.

import collector from './real-taste-collection';

export default async function handler(req, res) {
  // Prefer internal invocation to avoid outbound fetch issues
  try {
    const originalMethod = req.method;
    req.method = 'POST';
    req.body = { reason: 'trigger-taste-collection' };
    await collector(req, res);
    // collector has already written the response
    // Restore method for safety
    req.method = originalMethod;
    return;
  } catch (innerErr) {
    // Fallback to network POST (should rarely be needed)
    try {
      const proto = (req.headers['x-forwarded-proto'] || (req.headers.host?.includes('localhost') ? 'http' : 'https'));
      const host = req.headers['x-forwarded-host'] || req.headers.host;
      const baseUrl = `${proto}://${host}`;
      const target = `${baseUrl}/api/user/real-taste-collection`;
      const r = await fetch(target, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'cookie': req.headers.cookie || '' },
        body: JSON.stringify({ reason: 'trigger-taste-collection-fallback' })
      });
      const text = await r.text();
      let json; try { json = JSON.parse(text); } catch { json = { raw: text }; }
      if (r.ok) return res.status(r.status).json(json);
      // If real collector failed (e.g., no Spotify), attempt materialization from userProfiles
      const materializeUrl = `${baseUrl}/api/user/materialize-sound-cache`;
      const m = await fetch(materializeUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'cookie': req.headers.cookie || '' },
        body: JSON.stringify({ reason: 'fallback-materialize' })
      });
      const mText = await m.text();
      let mJson; try { mJson = JSON.parse(mText); } catch { mJson = { raw: mText }; }
      return res.status(m.status).json(mJson);
    } catch (err) {
      return res.status(500).json({ error: 'TRIGGER_FAILED', message: err?.message });
    }
  }
}