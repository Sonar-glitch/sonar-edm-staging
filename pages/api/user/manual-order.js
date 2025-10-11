import { getServerSession } from 'next-auth/next';
import { authOptions } from '../auth/[...nextauth]';
import { connectToDatabase } from '@/lib/mongodb';

// Contract:
// GET -> { topArtists: string[] | {name:string}[], topTracks: {id:string,name:string,artist:string}[], manualOrder: { artists?: string[], tracks?: string[] }, updatedAt }
// POST -> { artists?: string[], tracks?: string[], reset?: boolean }

export default async function handler(req,res){
  const session = await getServerSession(req,res,authOptions);
  if(!session?.user) return res.status(401).json({ error:'Unauthorized' });
  const userKey = (session.user.id || session.user.email).toLowerCase();
  const { db } = await connectToDatabase();

  const coll = db.collection('user_sound_profiles');
  if(req.method==='GET'){
    const doc = await coll.findOne({ $or:[ { userId:userKey }, { email:userKey } ] }, { projection:{ topArtists:1, topTracks:1, manualOrder:1, profileBuiltAt:1 } });
    return res.status(200).json({
      topArtists: doc?.topArtists || [],
      topTracks: doc?.topTracks || [],
      manualOrder: doc?.manualOrder || {},
      updatedAt: doc?.profileBuiltAt || null
    });
  }
  if(req.method==='POST' || req.method==='PATCH'){
    const body = typeof req.body==='object' && req.body? req.body: {};
    const reset = !!body.reset;
    if(reset){
      await coll.updateOne({ $or:[ { userId:userKey }, { email:userKey } ] }, { $unset: { manualOrder:'' } });
      return res.status(200).json({ ok:true, reset:true });
    }
    const artists = Array.isArray(body.artists)? body.artists.map(x=> String(x?.name||x).toLowerCase()).filter(Boolean): undefined;
    const tracks = Array.isArray(body.tracks)? body.tracks.map(x=> String(x?.id||x)).filter(Boolean): undefined;
    const patch = {};
    if(artists) patch['manualOrder.artists'] = artists;
    if(tracks) patch['manualOrder.tracks'] = tracks;
    if(Object.keys(patch).length===0) return res.status(400).json({ error:'No changes' });
    await coll.updateOne({ $or:[ { userId:userKey }, { email:userKey } ] }, { $set: patch });
    return res.status(200).json({ ok:true });
  }
  return res.status(405).json({ error:'Method not allowed' });
}
