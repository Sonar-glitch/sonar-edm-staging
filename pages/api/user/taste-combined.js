// /pages/api/user/taste-combined.js
// Aggregates user taste components: base, weekly, manual (boost/dislike), interest (incremental), overrides.
// Output schema: { genres:[{name, base, weekly, manual, interest, override, final, contributions:{...}}], artists:[...], sound:{ key:{ base, weekly, manual, interest, final } }, meta:{ generatedAt, normalization, totalGenres, totalArtists } }

import { getServerSession } from 'next-auth/next';
import { authOptions } from '../auth/[...nextauth]';
import { connectToDatabase } from '../../../lib/mongodb';

// Interest scaling: signed counts (can be negative) -> additive adjustment before normalization
function scaleInterest(count){
  if(!count) return 0;
  const sign = count < 0 ? -1 : 1;
  const mag = Math.min(0.18, Math.log(1+Math.abs(count))/Math.log(1+25) * 0.18); // cap ~18%
  return +(mag * sign).toFixed(4);
}

function clamp01(x){ return x<0?0:(x>1?1:x); }

export default async function handler(req,res){
  try {
    const session = await getServerSession(req,res,authOptions);
    if(!session?.user?.email) return res.status(401).json({ error:'Unauthorized' });
    const userKey = (session.user.id || session.user.email).toLowerCase();
    const { db } = await connectToDatabase();

    // Collections
    const tasteDoc = await db.collection('user_sound_profiles').findOne({ $or:[{ userId:userKey }, { email:userKey }] }); // baseline + weekly
    const manualDoc = await db.collection('user_manual_adjustments').findOne({ userKey });
    const fullProfile = await db.collection('user_taste_profiles').findOne({ userEmail: session.user.email.toLowerCase() }); // holds incrementalInterest
    const overridesDoc = await db.collection('user_genre_overrides')?.findOne?.({ userKey }) || null;

    const manual = manualDoc?.manual_adjustments || {};
    const overrides = overridesDoc?.overrides || {};
    const interest = fullProfile?.incrementalInterest || { genres:{}, artists:{} };
    const weekly = tasteDoc?.weeklyDeltas || {};

    // Build base genres list
    const rawGenres = Array.isArray(tasteDoc?.genrePreferences) ? tasteDoc.genrePreferences : (Array.isArray(tasteDoc?.topGenres)? tasteDoc.topGenres: []);
    const baseMap = {};
    rawGenres.forEach(g=>{ if(!g) return; const name=(g.name||g.genre||g.label||'').toLowerCase(); if(!name) return; const w=(g.weight||g.value||g.score||0); baseMap[name]= w>1? w/100: w; });

    // Merge contributions per genre
    const genreNames = new Set([
      ...Object.keys(baseMap),
      ...Object.keys(weekly.genres||weekly.topGenres||{}),
      ...Object.keys(manual.boosted_genres||{}),
      ...Object.keys(manual.disliked_genres||{}),
      ...Object.keys(interest.genres||{}),
      ...Object.keys(overrides||{})
    ]);

    const genreRows = [];
    for(const name of genreNames){
      const base = baseMap[name] || 0;
      // Weekly delta shape: can be array or object
      let weeklyDelta = 0;
      const weeklyObj = Array.isArray(weekly.genres||weekly.topGenres)? null : (weekly.genres||weekly.topGenres||{});
      if(weeklyObj && weeklyObj[name]) weeklyDelta = (weeklyObj[name].delta||weeklyObj[name].change||weeklyObj[name]) || 0;
      const manualBoost = (manual.boosted_genres?.[name]||0);
      const manualDislike = (manual.disliked_genres?.[name]||0) * -1; // negative
      const manualNet = manualBoost + manualDislike; // dislike subtracts
      const interestCount = interest.genres?.[name] || 0; // can be positive or negative once we support negative counts
      const interestAdj = scaleInterest(interestCount);
      const overridePct = overrides[name] != null ? (overrides[name] > 1 ? overrides[name]/100 : overrides[name]) : null;

      let preFinal = base + weeklyDelta + manualNet + interestAdj;
      if(overridePct!=null) preFinal = overridePct; // overrides dominate
      const final = clamp01(preFinal);
      genreRows.push({ name, base, weekly: weeklyDelta, manual: manualNet, interest: interestAdj, interest_raw: interestCount, override: overridePct, final, contributions:{ base, weekly:weeklyDelta, manual:manualNet, interest:interestAdj, override:overridePct, interest_raw: interestCount } });
    }

    // Normalize finals to sum 1 (only genres without explicit override? for simplicity: normalize all)
    const sumFinal = genreRows.reduce((s,g)=> s + g.final, 0) || 1;
    genreRows.forEach(g=> { g.weight = +(g.final / sumFinal).toFixed(4); });

    // Artists contributions (with Spotify fallback)
    let baseArtistsRaw = Array.isArray(tasteDoc?.topArtists)? tasteDoc.topArtists: [];
    if((!baseArtistsRaw || baseArtistsRaw.length===0) && Array.isArray(fullProfile?.spotifyData?.topArtists?.items)){
      // Map Spotify top artists into a weighted list (simple linear decay)
      const items = fullProfile.spotifyData.topArtists.items.slice(0,50);
      baseArtistsRaw = items.map((a,idx)=> ({ name: a.name, weight: +(Math.max(0.15, 1 - (idx/(items.length||1)))) }));
    }
    // If still no artists, derive from Spotify top tracks by counting artist frequencies
    if((!baseArtistsRaw || baseArtistsRaw.length===0) && Array.isArray(fullProfile?.spotifyData?.topTracks?.items)){
      const items = fullProfile.spotifyData.topTracks.items.slice(0,50);
      const counts = {};
      items.forEach(t=>{ (t.artists||[]).forEach(a=>{ const name=(a.name||'').toLowerCase(); if(!name) return; counts[name]=(counts[name]||0)+1; }); });
      const entries = Object.entries(counts).sort((a,b)=> b[1]-a[1]).slice(0,50);
      const max = entries[0]?.[1] || 1;
      baseArtistsRaw = entries.map(([name,count])=> ({ name, weight: +(count/max).toFixed(3) }));
    }
    const baseArtistMap={}; baseArtistsRaw.forEach(a=>{ const name=(a.name||a.artist||'').toLowerCase(); if(!name) return; const w=(a.weight||a.score||a.value||0); baseArtistMap[name]= w>1? w/100: w; });
    const artistNames = new Set([
      ...Object.keys(baseArtistMap),
      ...Object.keys(manual.boosted_artists||{}),
      ...Object.keys(manual.disliked_artists||{}),
      ...Object.keys(interest.artists||{})
    ]);
    const artistRows=[];
    for(const name of artistNames){
      const base= baseArtistMap[name] || 0;
      const manualBoost = manual.boosted_artists?.[name]||0;
      const manualDislike = (manual.disliked_artists?.[name]||0)*-1;
      const manualNet = manualBoost + manualDislike;
      const interestCount = interest.artists?.[name] || 0;
      const interestAdj = scaleInterest(interestCount);
      let preFinal = base + manualNet + interestAdj; // no weekly concept for artists currently
      const final = clamp01(preFinal);
      artistRows.push({ name, base, manual: manualNet, interest: interestAdj, interest_raw: interestCount, final, contributions:{ base, manual:manualNet, interest:interestAdj, interest_raw: interestCount } });
    }
    // If we still have no artists and we have Spotify access, fetch top artists on the fly.
    if(artistRows.length===0 && session.accessToken){
      try {
        const r = await fetch('https://api.spotify.com/v1/me/top/artists?limit=50&time_range=medium_term', { headers:{ Authorization: `Bearer ${session.accessToken}` } });
        if(r.ok){
          const j = await r.json();
          const items = Array.isArray(j.items)? j.items: [];
          if(items.length){
            items.forEach((a,idx)=>{
              const name = (a.name||'').toLowerCase(); if(!name) return;
              const base = Math.max(0.10, 1 - (idx/Math.max(1,items.length)));
              artistRows.push({ name, base, manual:0, interest:0, interest_raw:0, final: clamp01(base), contributions:{ base } });
            });
          }
        }
      } catch(e){ /* ignore spotify errors */ }
    }
    const sumArtist = artistRows.reduce((s,a)=> s + a.final, 0) || 1; artistRows.forEach(a=> a.weight = +(a.final / sumArtist).toFixed(4));

    // Sound characteristics (baseline only for now; manual & interest placeholders)
    const scRaw = tasteDoc?.soundCharacteristics || tasteDoc?.soundCharacteristicsSummary || {};
    const scKeys = ['energy','danceability','valence','acousticness'];
    const sound={};
    for(const key of scKeys){
      const base = (()=>{ const v=scRaw[key]; if(!v) return 0; if(typeof v==='number') return v>1? v/100: v; if(typeof v==='object'){ const val=v.value!=null? v.value: v.avg||v.mean; if(val!=null) return val>1? val/100: val; } return 0; })();
      sound[key]={ base, weekly:0, manual:0, interest:0, final:base, contributions:{ base } };
    }

    // Top tracks (lightweight) - derive from tasteDoc or fullProfile if available
    let topTracks = [];
    if(Array.isArray(tasteDoc?.topTracks)) topTracks = tasteDoc.topTracks.slice(0,50).map(t=>({ id: t.id||t.trackId||t.uri, name: t.name||t.track||t.title, artist: t.artist||t.artists?.[0]?.name||t.artistName, weight: t.weight||t.score||undefined }));
    else if(fullProfile?.spotifyData?.topTracks?.items?.length){
      topTracks = fullProfile.spotifyData.topTracks.items.slice(0,50).map(t=>({ id: t.id, name: t.name, artist: t.artists?.[0]?.name }));
    }
    // If still empty and we have Spotify access, fetch user's top tracks
    if(topTracks.length===0 && session.accessToken){
      try {
        const rt = await fetch('https://api.spotify.com/v1/me/top/tracks?limit=50&time_range=medium_term', { headers:{ Authorization: `Bearer ${session.accessToken}` } });
        if(rt.ok){ const jt = await rt.json(); const items = Array.isArray(jt.items)? jt.items: []; topTracks = items.slice(0,50).map(t=> ({ id:t.id, name:t.name, artist:t.artists?.[0]?.name })); }
      } catch(e){ /* ignore spotify errors */ }
    }

    let tracksAnalyzed = (
      tasteDoc?.soundCharacteristicsSummary?.tracksAnalyzed ||
      tasteDoc?.soundCharacteristics?.tracksAnalyzed ||
      tasteDoc?.tracksAnalyzed ||
      tasteDoc?.trackCount ||
      fullProfile?.tracksAnalyzed ||
      fullProfile?.trackCount ||
      (Array.isArray(topTracks)? topTracks.length:0)
    ) || 0;
    if(!tracksAnalyzed && topTracks.length) tracksAnalyzed = topTracks.length;

    return res.status(200).json({
      genres: genreRows.sort((a,b)=> b.final - a.final),
      artists: artistRows.sort((a,b)=> b.final - a.final),
      sound,
      topTracks,
      meta:{ generatedAt:new Date(), totalGenres:genreRows.length, totalArtists:artistRows.length, tracksAnalyzed, normalization:'final_sum_1', interestScaling:'log_capped_0.18' }
    });
  } catch(e){
    console.error('taste-combined error', e);
    return res.status(500).json({ error:'Internal error', message:e.message });
  }
}
