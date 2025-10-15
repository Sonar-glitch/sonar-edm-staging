// pages/api/user/refresh-provider.js
import { getServerSession } from 'next-auth/next';
import { authOptions } from '../auth/[...nextauth]';
import { connectToDatabase } from '@/lib/mongodb';

const ALLOWED = new Set(['spotify', 'youtube']);

export default async function handler(req,res){
  if(req.method !== 'POST') return res.status(405).json({ error:'Method not allowed' });
  const session = await getServerSession(req,res,authOptions).catch(()=>null);
  if(!session?.user?.email) return res.status(401).json({ error:'Unauthorized' });
  const email = session.user.email.toLowerCase();
  const { provider } = req.body || {};
  if(!provider || !ALLOWED.has(provider)) return res.status(400).json({ error:'Invalid provider' });

  try{
    const { db } = await connectToDatabase();
    // Insert a refresh request for this user
    await db.collection('provider_refresh_requests').insertOne({
      provider,
      userEmail: email,
      requestedAt: new Date(),
      requestedBy: email,
      source: 'user_api'
    });

    // Optional inline processing for staging/dev when worker dyno isn't running
    if (process.env.ENABLE_INLINE_PROVIDER_REFRESH === '1') {
      try {
        const mod = require('../../../workers/provider-refresh-worker.js');
        if (typeof mod.runOnce === 'function') {
          await mod.runOnce();
        }
      } catch (e) {
        console.warn('inline provider refresh failed (ignored):', e.message);
      }
    }
    return res.status(200).json({ ok:true });
  }catch(e){
    console.error('refresh-provider (user) failed:', e);
    return res.status(500).json({ error:'Internal server error', message:e.message });
  }
}
