// pages/api/admin/sync-controls.js
import { getServerSession } from 'next-auth/next';
import { authOptions } from '../auth/[...nextauth]';
import { connectToDatabase } from '@/lib/mongodb';

export default async function handler(req,res){
  const session = await getServerSession(req,res,authOptions).catch(()=>null);
  if(!session?.user?.email) return res.status(401).json({ error:'Unauthorized' });
  const { db } = await connectToDatabase();
  const meta = db.collection('meta');

  // Basic admin check (expand with roles later)
  const isAdmin = session.user.email.endsWith('@tiko-admin.local') || session.user.email.endsWith('@sonaradmin.com');
  if(!isAdmin) return res.status(403).json({ error:'Forbidden' });

  if(req.method==='GET'){
    const doc = await meta.findOne({ key:'sync-controls' }) || { spotifyTTLMinutes:60, youtubeTTLMinutes:1440, jitterPct:20 };
    return res.status(200).json(doc);
  }
  if(req.method==='POST'){
    const { spotifyTTLMinutes, youtubeTTLMinutes, jitterPct } = req.body || {};
    await meta.updateOne(
      { key:'sync-controls' },
      { $set: { key:'sync-controls', spotifyTTLMinutes: Number(spotifyTTLMinutes)||60, youtubeTTLMinutes: Number(youtubeTTLMinutes)||1440, jitterPct: Number(jitterPct)||20, updatedAt:new Date() } },
      { upsert:true }
    );
    return res.status(200).json({ ok:true });
  }

  return res.status(405).json({ error:'Method not allowed' });
}
