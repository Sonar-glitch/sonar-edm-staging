import { getServerSession } from 'next-auth/next';
import { authOptions } from '../auth/[...nextauth]';
import { isAdmin as legacyIsAdmin } from '../../../lib/admin';
const { connectToDatabase } = require('../../../lib/mongodb');

export default async function handler(req, res){
  if(req.method !== 'GET') return res.status(405).json({ error:'Method not allowed' });
  const session = await getServerSession(req, res, authOptions).catch(()=>null);
  if(!session?.user?.email) return res.status(401).json({ error:'Unauthorized' });
  const email = session.user.email.toLowerCase();
  const adminEmails = (process.env.ADMIN_EMAILS||'').split(',').map(s=> s.trim().toLowerCase()).filter(Boolean);
  const ok = adminEmails.length? adminEmails.includes(email) : (await legacyIsAdmin(session));
  if(!ok) return res.status(403).json({ error:'Forbidden' });

  const { db } = await connectToDatabase();

  const sound = await db.collection('user_sound_profiles').findOne({ $or:[ { email }, { userId: email } ] }, { projection: { tracksAnalyzed:1, trackCount:1, topGenres:1, createdAt:1, expiresAt:1, profileBuiltAt:1, confidence:1 } }).catch(()=>null);
  const prof = await db.collection('userProfiles').findOne({ email }, { projection: { spotifyAuth:1, googleAuth:1 } }).catch(()=>null);

  // last 5 refresh requests for this user
  const reqs = await db.collection('provider_refresh_requests').find({ userEmail: email }).sort({ requestedAt:-1 }).limit(5).toArray().catch(()=>[]);
  let logs = [];
  if (reqs.length) {
    const ids = reqs.map(r=> r._id);
    logs = await db.collection('provider_refresh_logs').find({ requestId: { $in: ids } }).sort({ createdAt:-1 }).limit(10).toArray().catch(()=>[]);
  }

  // YouTube library counts
  const yt = await db.collection('user_provider_library').findOne({ email, provider:'youtube' }, { projection: { items:1, updatedAt:1 } }).catch(()=>null);
  const ytItems = Array.isArray(yt?.items)? yt.items: [];
  const ytLikes = ytItems.filter(x=> x && x.type==='like').length;
  const ytPlTracks = ytItems.filter(x=> x && x.type==='playlistTrack').length;

  // Derived status similar to cached-dashboard
  const tgArr = Array.isArray(sound?.topGenres)? sound.topGenres: [];
  const derivedTracks = sound?.tracksAnalyzed || sound?.trackCount || tgArr.reduce((a,g)=> a + (typeof g.count==='number'? g.count: 0), 0) || 0;
  const MIN_REAL_TRACKS = +(process.env.MIN_REAL_TRACKS || 5);
  const realDataReason = derivedTracks===0? 'ZERO_TRACKS' : (derivedTracks>=MIN_REAL_TRACKS? 'OK':'BELOW_THRESHOLD');

  return res.status(200).json({
    user: email,
    spotify: {
      cache: {
        tracksAnalyzed: sound?.tracksAnalyzed||0,
        trackCount: sound?.trackCount||0,
        topGenresLen: tgArr.length,
        derivedTracks,
        createdAt: sound?.createdAt||sound?.profileBuiltAt||null,
        expiresAt: sound?.expiresAt||null,
        confidence: sound?.confidence||null,
        realDataReason,
        minReal: MIN_REAL_TRACKS
      },
      tokens: {
        hasRefresh: !!prof?.spotifyAuth?.refreshToken,
        hasAccess: !!prof?.spotifyAuth?.accessToken,
      },
      queue: {
        recentRequests: reqs.filter(r=> r.provider==='spotify').map(r=> ({ id: r._id, at: r.requestedAt, source:r.source }))
      },
      logs: logs.filter(l=> String(l.provider||'')==='spotify').map(l=> ({ requestId:l.requestId, status:l.status, steps:l.steps?.slice(-3) }))
    },
    youtube: {
      items: ytItems.length,
      likes: ytLikes,
      playlistTracks: ytPlTracks,
      updatedAt: yt?.updatedAt||null,
      tokens: {
        hasRefresh: !!prof?.googleAuth?.refreshToken
      },
      queue: {
        recentRequests: reqs.filter(r=> r.provider==='youtube').map(r=> ({ id: r._id, at: r.requestedAt, source:r.source }))
      },
      logs: logs.filter(l=> String(l.provider||'')==='youtube').map(l=> ({ requestId:l.requestId, status:l.status, summary:l.summary||null, steps:l.steps?.slice(-3) }))
    }
  });
}
