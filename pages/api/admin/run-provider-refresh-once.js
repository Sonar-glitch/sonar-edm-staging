// pages/api/admin/run-provider-refresh-once.js
// Admin-only: Run a single provider refresh queue iteration immediately
import { getServerSession } from 'next-auth/next';
import { authOptions } from '../auth/[...nextauth]';

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  try {
    const session = await getServerSession(req, res, authOptions);
    if (!session?.user?.email) return res.status(401).json({ error: 'Unauthorized' });
    const email = session.user.email.toLowerCase();
    // VERY BASIC admin gate: allow only your admin email(s) via env var
    const admins = (process.env.ADMIN_EMAILS || '').toLowerCase().split(',').map(s=> s.trim()).filter(Boolean);
    if (!admins.includes(email)) return res.status(403).json({ error: 'Forbidden' });

    // Dynamically import the worker's runOnce method
    const mod = require('../../../workers/provider-refresh-worker.js');
    if (typeof mod.runOnce !== 'function') return res.status(500).json({ error: 'Worker runOnce not available' });
    const had = await mod.runOnce();
    return res.status(200).json({ ok: true, processed: had });
  } catch (e) {
    console.error('run-provider-refresh-once failed:', e);
    return res.status(500).json({ error: 'Internal server error', message: e.message });
  }
}
