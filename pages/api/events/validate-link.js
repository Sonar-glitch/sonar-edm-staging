import { validateEventLink } from '../../../lib/eventLinkValidator';

export default async function handler(req, res) {
  try {
    if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
    const { url } = req.body || {};
    const result = await validateEventLink(url);
    return res.status(200).json(result);
  } catch (e) {
    return res.status(500).json({ error: 'INTERNAL', message: e.message });
  }
}
