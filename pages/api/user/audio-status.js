import { getServerSession } from 'next-auth/next';
import { authOptions } from '../auth/[...nextauth]';
import { connectToDatabase } from '../../../lib/mongodb';

export default async function handler(req,res){
  try{
    const session = await getServerSession(req,res,authOptions);
    if(!session?.user?.email){
      // If direct browser navigation (html request) send redirect to login; else JSON 401
      const accept = req.headers['accept']||'';
      if(/text\/html/.test(accept)){
        res.writeHead(302, { Location: '/login?next='+ encodeURIComponent('/users/profile') });
        return res.end();
      }
      return res.status(401).json({ ok:false, auth:false, error:'Unauthorized' });
    }
    const userId = session.user.id || session.user.email;
    const email = (session.user.email||'').toLowerCase();
    const { db } = await connectToDatabase();
    const sound = await db.collection('user_sound_profiles').findOne({ $or:[ { userId }, { userId: email }, { email } ] }, { projection:{ trackCount:1, tracksAnalyzed:1, profileBuiltAt:1, soundCharacteristicsSummary:1, genrePreferences:1, topGenres:1 } });
    const taste = await db.collection('user_taste_profiles').findOne({ userEmail: email }, { projection:{ _id:1 } });
    const now = Date.now();
    const builtAt = sound?.profileBuiltAt ? new Date(sound.profileBuiltAt) : null;
    const ageHrs = builtAt ? ((now - builtAt.getTime())/3600000).toFixed(2) : null;
    const tracks = sound?.tracksAnalyzed || sound?.trackCount || sound?.soundCharacteristicsSummary?.tracksAnalyzed || 0;
    const freshness = builtAt ? ((now - builtAt.getTime()) < 21600000 ? 'fresh' : 'stale') : 'absent';
    const source = tracks>0? 'real':'fallback';
    return res.status(200).json({
      ok:true,
      auth:true,
      userId,
      tracksAnalyzed: tracks,
      profileAgeHours: ageHrs,
      freshness,
      hasGenres: !!(sound?.genrePreferences?.length || sound?.topGenres?.length),
      soundCharacteristicsSummary: sound?.soundCharacteristicsSummary || null,
      tasteProfilePresent: !!taste,
      source,
      demoMode: source==='fallback',
      advice: tracks===0 ? 'Call /api/user/taste-profile?force=1 after confirming Spotify connection.' : null
    });
  }catch(e){
    console.error('audio-status error', e);
    return res.status(500).json({ error:'Internal error', message:e.message });
  }
}