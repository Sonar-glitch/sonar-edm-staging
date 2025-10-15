// pages/api/admin/refresh-provider.js
import { getServerSession } from 'next-auth/next';
import { authOptions } from '../auth/[...nextauth]';
import { connectToDatabase } from '@/lib/mongodb';

export default async function handler(req,res){
  if(req.method !== 'POST') return res.status(405).json({ error:'Method not allowed' });
  const session = await getServerSession(req,res,authOptions).catch(()=>null);
  if(!session?.user?.email) return res.status(401).json({ error:'Unauthorized' });
  const isAdmin = session.user.email.endsWith('@tiko-admin.local') || session.user.email.endsWith('@sonaradmin.com');
  if(!isAdmin) return res.status(403).json({ error:'Forbidden' });

  const { provider, userEmail } = req.body || {};
  if(!provider) return res.status(400).json({ error:'Missing provider' });

  try{
    const { db } = await connectToDatabase();
    // Record a refresh request document; worker will pick this up
    await db.collection('provider_refresh_requests').insertOne({ provider, userEmail: userEmail||null, requestedAt:new Date(), requestedBy: session.user.email });
    return res.status(200).json({ ok:true });
  }catch(e){
    return res.status(500).json({ error:'Internal server error', message:e.message });
  }
}
