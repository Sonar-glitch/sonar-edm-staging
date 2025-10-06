// /pages/api/build-info.js
// Simple endpoint to expose build-info.json produced by deploy script (single definition).
import fs from 'fs';
import path from 'path';

export default function handler(req, res) {
  try {
    const filePath = path.join(process.cwd(), 'build-info.json');
    if (!fs.existsSync(filePath)) {
      return res.status(200).json({ missing: true });
    }
    const raw = fs.readFileSync(filePath, 'utf8');
    const json = JSON.parse(raw);
    res.setHeader('Cache-Control', 'no-store');
    return res.status(200).json(json);
  } catch (e) {
    return res.status(500).json({ error: 'build-info error', message: e.message });
  }
}
