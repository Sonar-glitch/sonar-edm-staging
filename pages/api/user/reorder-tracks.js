import { getServerSession } from 'next-auth/next';
import { authOptions } from '../auth/[...nextauth]';
import { connectToDatabase } from '../../../lib/mongodb';

// Accepts { tracks: [...], recent: [...] } where each item: { id, name, artist, artists, genres }
// Both arrays are treated as ordered by priority (top 10). Recent array has a smaller impact (0.6x).
export default async function handler(req,res){
  if(req.method!=='POST') return res.status(405).json({ error:'Method not allowed' });
  try{
    const session = await getServerSession(req,res,authOptions);
    if(!session?.user?.email) return res.status(401).json({ error:'Unauthorized' });
  const list = Array.isArray(req.body?.tracks)? req.body.tracks: [];
  const recent = Array.isArray(req.body?.recent)? req.body.recent: [];
  if(!list.length && !recent.length) return res.status(400).json({ error:'tracks or recent array required' });
    const { db } = await connectToDatabase();
    const coll = db.collection('user_taste_profiles');
    const userEmail = session.user.email.toLowerCase();
    // Higher ranked tracks grant higher deltas; distribute between artist and genres.
    const artistDelta = {}; const genreDelta = {};
    const applyList = (arr, scale=1)=>{
      const n = Math.min(10, arr.length);
      for(let i=0;i<n;i++){
        const t = arr[i]; const rankWeight = (1 - (i/(n-1||1))) * scale; // 1..0 scaled
        const artists = Array.from(new Set([t?.artist, ...(Array.isArray(t?.artists)? t.artists.map(a=>a?.name||a): [])])).filter(Boolean);
        const genres = Array.isArray(t?.genres)? t.genres: [];
        for(const a of artists){ const k = String(a).toLowerCase(); artistDelta[k] = (artistDelta[k]||0) + rankWeight; }
        for(const g of genres){ const k = String(g).toLowerCase(); genreDelta[k] = (genreDelta[k]||0) + rankWeight; }
      }
    };
    applyList(list, 1);
    applyList(recent, 0.6);
    const doc = await coll.findOne({ userEmail }) || {};
    const base = doc.incrementalInterest || { genres:{}, artists:{} };
    for(const [k,v] of Object.entries(artistDelta)){ base.artists[k] = (base.artists[k]||0) + Math.round(v*3); }
    for(const [k,v] of Object.entries(genreDelta)){ base.genres[k] = (base.genres[k]||0) + Math.round(v*2); }
    await coll.updateOne({ userEmail }, { $set: { incrementalInterest: base, lastReorderTracksAt: new Date() } }, { upsert:true });
    return res.status(200).json({ ok:true, artistsUpdated:Object.keys(artistDelta).length, genresUpdated:Object.keys(genreDelta).length });
  }catch(e){ console.error('reorder-tracks error', e); return res.status(500).json({ error:'Internal error', message:e.message }); }
}
