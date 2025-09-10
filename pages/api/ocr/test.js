// Per-use OCR test endpoint. Uses Google Cloud Vision if configured.
// Env: GCV_API_KEY optional (if missing, returns title-based inference only)
export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  const { imageUrl, title = '', mode = 'TEXT_DETECTION' } = req.body || {};
  if (!imageUrl && !title) return res.status(400).json({ error: 'Missing imageUrl or title' });
  const apiKey = process.env.GCV_API_KEY;
  let ocrText = null;
  if (apiKey && imageUrl) {
    try {
      const resp = await fetch(`https://vision.googleapis.com/v1/images:annotate?key=${apiKey}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          requests: [
            { image: { source: { imageUri: imageUrl } }, features: [{ type: (mode === 'DOCUMENT_TEXT_DETECTION' ? 'DOCUMENT_TEXT_DETECTION' : 'TEXT_DETECTION') }] }
          ]
        })
      });
      const data = await resp.json();
      ocrText = data?.responses?.[0]?.fullTextAnnotation?.text || null;
    } catch (e) {
      // swallow errors and proceed
      ocrText = null;
    }
  }
  const inferred = extractArtistsFromText(`${title} ${ocrText || ''}`);
  return res.status(200).json({ ok: true, ocrUsed: !!(apiKey && imageUrl), textLen: (ocrText||'').length, artists: inferred });
}

function extractArtistsFromText(text) {
  if (!text) return [];
  const candidates = new Set();
  const cleaned = String(text)
    .replace(/[@#]/g, ' ')
    .replace(/\s+with\s+/gi, ' with ')
    .replace(/\s+ft\.?\s+/gi, ' ft ')
    .replace(/\s+feat\.?\s+/gi, ' feat ')
    .replace(/[^a-zA-Z0-9&\-\s']/g, ' ')
    .replace(/\s+/g, ' ');
  const parts = cleaned.split(/[,|/;]| with | ft | feat /gi);
  for (const p of parts) {
    const s = p.trim();
    if (!s) continue;
    const m = s.match(/([A-Z][a-z0-9'&\-]+(?:\s+[A-Z][a-z0-9'&\-]+){0,3})/g);
    if (!m) continue;
    for (const name of m) {
      const t = name.trim();
      if (t.length < 2) continue;
      candidates.add(t);
    }
  }
  return Array.from(candidates).map(n => ({ name: n, confidence: 0.55, provenance: 'ocr_test' }));
}
