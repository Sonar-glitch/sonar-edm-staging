// /pages/api/user/interaction-update.js
// Lightweight endpoint to record interest / recency genre counts when user toggles favourites/interested.

import { getServerSession } from 'next-auth/next';
import { authOptions } from '../auth/[...nextauth]';
import { connectToDatabase } from '../../../lib/mongodb';

export default async function handler(req,res){
  try {
    if (req.method !== 'POST') return res.status(405).json({ error:'Method not allowed' });
    const session = await getServerSession(req,res,authOptions);
    if(!session?.user) return res.status(401).json({ error:'Unauthorized' });
    const userKey = (session.user.id || session.user.email || '').toLowerCase();
    const { genres = [], interested = true } = await parseBody(req);
    if (!Array.isArray(genres) || genres.length === 0) return res.status(400).json({ error:'No genres provided' });

    const normGenres = Array.from(new Set(genres.map(g=> String(g).toLowerCase()).filter(Boolean)));

    const { db } = await connectToDatabase();
    const coll = db.collection('user_sound_profiles');

    const incRec = {}; const incInt = {};
    for (const g of normGenres){ incRec[`interaction_stats.recency_genre_counts.${g}`] = 1; if (interested) incInt[`interaction_stats.interest_genre_counts.${g}`] = 1; }

    const updateDoc = { $inc: { ...incRec, ...incInt }, $set:{ 'interaction_stats.updatedAt': new Date() } };
    await coll.updateOne({ $or:[ { userId:userKey }, { email:userKey } ] }, updateDoc, { upsert:true });
    return res.status(200).json({ ok:true, updated: normGenres.length });
  } catch(e){
    console.error('interaction-update error', e);
    return res.status(500).json({ error:'Internal error', message: e.message });
  }
}

function parseBody(req){
  return new Promise((resolve,reject)=>{
    let data='';
    req.on('data', chunk => { data += chunk; if (data.length > 1e6) req.connection.destroy(); });
    req.on('end', ()=>{ try { resolve(data? JSON.parse(data):{}); } catch(e){ reject(e);} });
    req.on('error', reject);
  });
}
