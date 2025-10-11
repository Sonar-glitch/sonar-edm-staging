import { getServerSession } from 'next-auth/next';
import { authOptions } from '../auth/[...nextauth]';
import { connectToDatabase } from '@/lib/mongodb';

const ESSENTIA_SERVICE_URL = process.env.ESSENTIA_SERVICE_URL || 'https://tiko-essentia-audio-service-2eff1b2af167.herokuapp.com';

async function updateStatus(db, userKey, patch){
  const now = new Date();
  const set = { 'buildStatus.updatedAt': now, ...Object.fromEntries(Object.entries(patch).map(([k,v])=> [`buildStatus.${k}`, v])) };
  await db.collection('user_sound_profiles').updateOne(
    { $or:[ { userId: userKey }, { email: userKey } ] },
    { $set: set, $setOnInsert: { userId: userKey, email: userKey, createdAt: now } },
    { upsert: true }
  );
}

async function startBuild(db, accessToken, userKey){
  try {
    await updateStatus(db, userKey, { state:'queued', progress:0, error:null, sections:{ spotify:{state:'queued', progress:0}, audio:{state:'queued', progress:0}, persist:{state:'queued', progress:0} }, startedAt: new Date() });
    if (!accessToken) {
      await updateStatus(db, userKey, { state:'error', error:'NO_SPOTIFY_TOKEN', progress:0 });
      return;
    }

    // STEP 1: Spotify top tracks/artists
    await updateStatus(db, userKey, { state:'fetching_spotify', progress:10, sections:{ spotify:{state:'running', progress:10} } });
    const headers = { Authorization:`Bearer ${accessToken}` };
    const [rt, ra] = await Promise.all([
      fetch('https://api.spotify.com/v1/me/top/tracks?limit=50&time_range=medium_term', { headers }),
      fetch('https://api.spotify.com/v1/me/top/artists?limit=20&time_range=medium_term', { headers })
    ]);
    let topTracks = [], topArtists = [];
    if (rt.ok) {
      const j = await rt.json();
      topTracks = Array.isArray(j?.items)? j.items.map(t=>({ id:t.id, name:t.name, artist:t.artists?.[0]?.name })) : [];
    }
    if (ra.ok) {
      const j = await ra.json();
      const items = Array.isArray(j?.items)? j.items: [];
      const n = items.length || 1;
      topArtists = items.map((a,idx)=>({ name:a?.name, weight:+((n-idx)/n).toFixed(3) })).filter(a=> !!a.name);
    }
    await db.collection('user_sound_profiles').updateOne(
      { $or:[ { userId: userKey }, { email: userKey } ] },
      { $set: { topTracks, topArtists, trackCount: topTracks.length, profileBuiltAt: new Date(), sourceType:'builder_v1' } },
      { upsert: true }
    );
    await updateStatus(db, userKey, { progress:35, sections:{ spotify:{state:'complete', progress:100} } });

    // STEP 2: Essentia analysis
    await updateStatus(db, userKey, { state:'essentia_analyzing', sections:{ audio:{state:'running', progress:40} } });
    let essentiaOk = false; let essentiaProfile = null;
    try {
      const resp = await fetch(`${ESSENTIA_SERVICE_URL}/api/user-profile`, {
        method:'POST', headers:{ 'Content-Type':'application/json' },
        body: JSON.stringify({ userId: userKey, recentTracks: topTracks, maxTracks: 20 }), timeout: 120000
      });
      if (resp.ok) { const j = await resp.json(); if (j && j.success) { essentiaOk = true; essentiaProfile = j; } }
    } catch {}
    if (essentiaOk && essentiaProfile) {
      await db.collection('user_sound_profiles').updateOne(
        { $or:[ { userId: userKey }, { email: userKey } ] },
        { $set: {
          soundPreferences: essentiaProfile.soundPreferences || {},
          soundCharacteristicsSummary: {
            danceability: essentiaProfile.soundPreferences?.danceability || 0,
            energy: essentiaProfile.soundPreferences?.energy || 0,
            valence: essentiaProfile.soundPreferences?.valence || 0,
            acousticness: essentiaProfile.soundPreferences?.acousticness || 0,
            tracksAnalyzed: essentiaProfile.trackCount || 0,
            lastFetch: new Date()
          },
          tracksAnalyzed: essentiaProfile.trackCount || 0
        } }
      );
      await updateStatus(db, userKey, { progress:90, sections:{ audio:{state:'complete', progress:100} } });
    } else {
      await updateStatus(db, userKey, { sections:{ audio:{state:'error', progress:0, error:'ESSENTIA_UNAVAILABLE'} } });
    }

    // STEP 3: finalize
    await updateStatus(db, userKey, { state:'complete', progress:100, sections:{ persist:{state:'complete', progress:100} } });
  } catch (e) {
    try { await updateStatus(db, userKey, { state:'error', error: e?.message || 'UNKNOWN' }); } catch {}
  }
}

export default async function handler(req,res){
  const session = await getServerSession(req,res,authOptions);
  if (!session?.user?.email) return res.status(401).json({ error:'Unauthorized' });
  const userKey = (session.user.id || session.user.email).toLowerCase();
  const { db } = await connectToDatabase();

  if (req.method === 'GET') {
    const doc = await db.collection('user_sound_profiles').findOne({ $or:[ { userId: userKey }, { email: userKey } ] }, { projection:{ buildStatus:1, trackCount:1, tracksAnalyzed:1, soundCharacteristicsSummary:1 } });
    return res.status(200).json({ ok:true, status: doc?.buildStatus || { state:'idle', progress:0 }, trackCount: doc?.trackCount||0, tracksAnalyzed: doc?.tracksAnalyzed || doc?.soundCharacteristicsSummary?.tracksAnalyzed || 0 });
  }
  if (req.method === 'POST') {
    // Idempotent start: if already running or recently completed, do not start
    const force = req.query.force === '1' || req.query.force === 'true' || req.body?.force === true;
    const doc = await db.collection('user_sound_profiles').findOne({ $or:[ { userId: userKey }, { email: userKey } ] }, { projection:{ buildStatus:1, profileBuiltAt:1 } });
    const state = doc?.buildStatus?.state;
    if (state && ['queued','fetching_spotify','essentia_analyzing'].includes(state)) {
      return res.status(202).json({ ok:true, started:false, status: doc.buildStatus });
    }
    const lastBuilt = doc?.buildStatus?.updatedAt || doc?.profileBuiltAt;
    const freshMs = 6 * 60 * 60 * 1000; // 6h freshness window
    if (!force && lastBuilt && (Date.now() - new Date(lastBuilt).getTime()) < freshMs) {
      return res.status(200).json({ ok:true, started:false, status: doc?.buildStatus || { state:'complete', progress:100 } });
    }
    // Mark queued and kick off async build
    await updateStatus(db, userKey, { state:'queued', progress:0, error:null });
    setTimeout(()=>{ startBuild(db, session.accessToken, userKey); }, 10);
    return res.status(202).json({ ok:true, started:true });
  }
  return res.status(405).json({ error:'Method not allowed' });
}
