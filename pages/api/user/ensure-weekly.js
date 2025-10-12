import { getServerSession } from 'next-auth/next';
import { authOptions } from '../auth/[...nextauth]';
import { connectToDatabase } from '@/lib/mongodb';

// GET /api/user/ensure-weekly -> triggers weekly-deltas compute if stale (>24h or missing)
export default async function handler(req,res){
  try{
    const session = await getServerSession(req,res,authOptions);
    if(!session?.user?.email) return res.status(401).json({ ok:false, error:'UNAUTHORIZED' });
    const userKey = (session.user.id || session.user.email).toLowerCase();
    const { db } = await connectToDatabase();
    const profile = await db.collection('user_sound_profiles').findOne({ $or:[{userId:userKey},{email:session.user.email.toLowerCase()}] }, { projection:{ weeklyDeltas:1, lastWeeklyDeltaAt:1 } });
    const last = profile?.lastWeeklyDeltaAt || profile?.weeklyDeltas?.updatedAt || null;
    const stale = !last || (Date.now() - new Date(last).getTime()) > (24*60*60*1000);
    let triggered=false; let status='fresh';
    if(stale){
      // Call internal weekly-deltas endpoint with user session cookie forwarded
      try{
        const base = `${process.env.NEXTAUTH_URL || (req.headers['x-forwarded-proto']? `${req.headers['x-forwarded-proto']}://${req.headers.host}`: `http://${req.headers.host}`)}`;
        const r = await fetch(`${base}/api/user/weekly-deltas`, { headers:{ Cookie: req.headers.cookie||'' } });
        if(r.ok) { triggered=true; status='recomputed'; }
        else { status=`weekly-deltas ${r.status}`; }
      } catch(e){ status='error'; }
    }
    return res.status(200).json({ ok:true, stale, triggered, status, last });
  } catch(e){
    console.error('ensure-weekly error', e);
    return res.status(500).json({ ok:false, error:e.message });
  }
}
