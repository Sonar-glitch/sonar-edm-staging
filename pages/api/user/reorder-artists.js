import { getServerSession } from 'next-auth/next';
import { authOptions } from '../auth/[...nextauth]';
import { connectToDatabase } from '../../../lib/mongodb';

// Accepts { artists: [name1,name2,...] } top 10 in desired order. Updates user_taste_profiles.incrementalInterest.artists with rank-based weights.
export default async function handler(req,res){
  if(req.method!=='POST') return res.status(405).json({ error:'Method not allowed' });
  try{
    const session = await getServerSession(req,res,authOptions);
    if(!session?.user?.email) return res.status(401).json({ error:'Unauthorized' });
    const body = req.body||{}; const list = Array.isArray(body.artists)? body.artists: [];
    if(!list.length) return res.status(400).json({ error:'artists array required' });
    const { db } = await connectToDatabase();
    const coll = db.collection('user_taste_profiles');
    const userEmail = session.user.email.toLowerCase();
    // Rank to weight: first gets 1.0, last gets 0.1 (linear). We accumulate into incrementalInterest.artists_rank.
    const weights = {}; const n = Math.min(10, list.length);
    for(let i=0;i<n;i++){ const name=String(list[i]||'').toLowerCase(); if(!name) continue; const w = +( (1 - (i/(n-1||1))) ).toFixed(3); weights[name]=w; }
    const doc = await coll.findOne({ userEmail }) || {};
    const base = doc.incrementalInterest || { genres:{}, artists:{} };
    // Blend: set to scaled integers for incrementalInterest, store continuous in artists_rank map
    const rankMap = doc.artists_rank || {};
    for(const [k,w] of Object.entries(weights)){
      base.artists[k] = (base.artists[k]||0) + Math.round(w*5); // small positive bump per reorder
      rankMap[k] = w;
    }
    await coll.updateOne({ userEmail }, { $set: { incrementalInterest: base, artists_rank: rankMap, lastReorderArtistsAt: new Date() } }, { upsert:true });
    return res.status(200).json({ ok:true, applied:Object.keys(weights).length });
  }catch(e){ console.error('reorder-artists error', e); return res.status(500).json({ error:'Internal error', message:e.message }); }
}
