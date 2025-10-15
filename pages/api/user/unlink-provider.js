// pages/api/user/unlink-provider.js
import { getServerSession } from 'next-auth/next';
import { authOptions } from '../auth/[...nextauth]';
import { connectToDatabase } from '@/lib/mongodb';

export default async function handler(req,res){
  if(req.method !== 'POST') return res.status(405).json({ error:'Method not allowed' });
  const session = await getServerSession(req,res,authOptions).catch(()=>null);
  if(!session?.user?.email) return res.status(401).json({ error:'Unauthorized' });
  const email = session.user.email.toLowerCase();
  const { provider } = req.body || {};
  if(!provider) return res.status(400).json({ error:'Missing provider' });

  try{
    const { db } = await connectToDatabase();
    // Remove provider tokens/fields from userProfiles
    await db.collection('userProfiles').updateOne(
      { email },
      { $unset: { [`${provider}Data`]: "" } }
    );
    // Optionally mark provider excluded by default after unlink
    await db.collection('user_taste_profiles').updateOne(
      { userEmail: email },
      { $set: { [`providerInclusion.${provider}`]: false } },
      { upsert: true }
    );
    return res.status(200).json({ ok:true });
  }catch(e){
    return res.status(500).json({ error:'Internal server error', message:e.message });
  }
}
