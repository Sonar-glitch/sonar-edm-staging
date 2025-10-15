// pages/api/admin/sync-controls.js
import { getServerSession } from 'next-auth/next';
import { authOptions } from '../auth/[...nextauth]';
import { connectToDatabase } from '@/lib/mongodb';
import { isAdmin as legacyIsAdmin } from '../../../lib/admin';

export default async function handler(req,res){
  const session = await getServerSession(req,res,authOptions).catch(()=>null);
  if(!session?.user?.email) return res.status(401).json({ error:'Unauthorized' });
  const { db } = await connectToDatabase();
  const meta = db.collection('meta');

  // Admin check via ADMIN_EMAILS env (comma-separated) or fallback to legacy DB admin
  const adminEmails = (process.env.ADMIN_EMAILS || '')
    .split(',').map(s=> s.trim().toLowerCase()).filter(Boolean);
  let isAdmin = false;
  if (adminEmails.length) {
    isAdmin = adminEmails.includes(session.user.email.toLowerCase());
  } else {
    isAdmin = await legacyIsAdmin(session);
  }
  if(!isAdmin) return res.status(403).json({ error:'Forbidden' });

  if(req.method==='GET'){
    const doc = await meta.findOne({ key:'sync-controls' }) || {
      spotifyTTLMinutes:60,
      youtubeTTLMinutes:1440,
      jitterPct:20,
      spotifyTrackLimit:50,
      youtubeLikesLimit:50,
      youtubePlaylistsLimit:50
    };
    return res.status(200).json(doc);
  }
  if(req.method==='POST'){
    const { spotifyTTLMinutes, youtubeTTLMinutes, jitterPct, spotifyTrackLimit, youtubeLikesLimit, youtubePlaylistsLimit } = req.body || {};
    await meta.updateOne(
      { key:'sync-controls' },
      { $set: {
          key:'sync-controls',
          spotifyTTLMinutes: Number(spotifyTTLMinutes)||60,
          youtubeTTLMinutes: Number(youtubeTTLMinutes)||1440,
          jitterPct: Number(jitterPct)||20,
          spotifyTrackLimit: Math.min(50, Math.max(1, Number(spotifyTrackLimit)||50)),
          youtubeLikesLimit: Math.min(50, Math.max(1, Number(youtubeLikesLimit)||50)),
          youtubePlaylistsLimit: Math.min(50, Math.max(1, Number(youtubePlaylistsLimit)||50)),
          updatedAt:new Date()
        }
      },
      { upsert:true }
    );
    return res.status(200).json({ ok:true });
  }

  return res.status(405).json({ error:'Method not allowed' });
}
