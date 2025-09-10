// pages/api/user/trigger-taste-collection.js
// 🎵 TASTE COLLECTION TRIGGER API (browser-friendly)
// Proxies a POST to real-taste-collection so you can trigger from a simple GET while signed in.

export default async function handler(req, res) {
  try {
    // Build absolute base URL
    const proto = (req.headers['x-forwarded-proto'] || 'https');
    const host = req.headers['x-forwarded-host'] || req.headers.host;
    const baseUrl = `${proto}://${host}`;
    const target = `${baseUrl}/api/user/real-taste-collection`;

    // Always send POST to the real collector, forward cookies for next-auth session
    const r = await fetch(target, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'cookie': req.headers.cookie || ''
      },
      body: JSON.stringify({ reason: 'trigger-taste-collection' })
    });

    const text = await r.text();
    let json;
    try { json = JSON.parse(text); } catch { json = { raw: text }; }

    return res.status(r.status).json(json);
  } catch (err) {
    return res.status(500).json({ error: 'TRIGGER_FAILED', message: err?.message });
  }
}