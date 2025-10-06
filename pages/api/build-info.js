// /pages/api/build-info.js
// Simple endpoint to expose build-info.json produced by deploy script.
import fs from 'fs';
import path from 'path';

export default async function handler(req,res){
  try {
    const p = path.join(process.cwd(),'build-info.json');
    if(!fs.existsSync(p)) return res.status(200).json({ missing:true });
    const raw = fs.readFileSync(p,'utf8');
    const json = JSON.parse(raw);
    return res.status(200).json(json);
  } catch(e){
    return res.status(500).json({ error:'build-info error', message:e.message });
  }
}
// Serves committed build-info.json so deployment smoke can verify commit/hash.
import fs from 'fs';
import path from 'path';

export default function handler(req, res) {
  try {
    const filePath = path.join(process.cwd(), 'build-info.json');
    if (!fs.existsSync(filePath)) {
      return res.status(404).json({ error: 'build-info.json not found' });
    }
    const raw = fs.readFileSync(filePath, 'utf8');
    const json = JSON.parse(raw);
    res.setHeader('Cache-Control', 'no-store');
    return res.status(200).json(json);
  } catch (e) {
    return res.status(500).json({ error: 'failed_to_read_build_info', message: e.message });
  }
}
