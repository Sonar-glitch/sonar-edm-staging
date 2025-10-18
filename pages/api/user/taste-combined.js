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
  const wantDebug = (req.query && (req.query.debug==='1' || req.query.debug==='true'));
  const { db } = await connectToDatabase();

    // Collections
  const tasteDoc = await db.collection('user_sound_profiles').findOne({ $or:[{ userId:userKey }, { email:userKey }] }); // baseline + weekly
  const prefsDoc = await db.collection('user_taste_profiles').findOne({ $or:[{ userId:userKey }, { userEmail: session.user.email.toLowerCase() }] }, { projection:{ providerInclusion:1 } });
  const incl = prefsDoc?.providerInclusion || {};
  // Prefer unified taste profile store for manual overrides; fall back to legacy collection
  const tasteProfileDoc = await db.collection('user_taste_profiles').findOne({ $or:[{ userId:userKey }, { userEmail: session.user.email.toLowerCase() }] }, { projection:{ manual_adjustments:1, manualGenreOverrides:1 } });
  const manualLegacyDoc = await db.collection('user_manual_adjustments').findOne({ userKey });
    const fullProfile = await db.collection('user_taste_profiles').findOne({ userEmail: session.user.email.toLowerCase() }); // holds incrementalInterest
  // Deprecated: old collection that stored absolute genre overrides. We now use user_taste_profiles.manualGenreOverrides only.
  // const overridesDoc = await db.collection('user_genre_overrides')?.findOne?.({ userKey }) || null;

    // Normalize manual adjustments: convert manualGenreOverrides (0..100, 50=neutral) to buckets for compatibility
  // STRICT: only trust unified manualGenreOverrides to avoid resurrecting stale legacy data
  const overridesMap = (tasteProfileDoc?.manualGenreOverrides && typeof tasteProfileDoc.manualGenreOverrides==='object') ? tasteProfileDoc.manualGenreOverrides : null;
    const toBuckets = (overrides)=>{ if(!overrides) return null; const boosted={}, disliked={}; for(const [k,raw] of Object.entries(overrides)){ const v=Number(raw); if(!Number.isFinite(v)) continue; if(v>50) boosted[k]=+(((v-50)/50).toFixed(2)); else if(v<50) disliked[k]=+(((50-v)/50).toFixed(2)); }
      return { boosted_genres: boosted, disliked_genres: disliked };
    };
  const manual = toBuckets(overridesMap) || {};
  const overrides = {}; // ignore deprecated absolute overrides to keep views in sync
    const interest = fullProfile?.incrementalInterest || { genres:{}, artists:{} };
  const weekly = tasteDoc?.weeklyDeltas || {};

    // Opportunistic: auto-queue refresh when stale or missing
    try {
      const ctrl = await db.collection('meta').findOne({ key:'sync-controls' }) || {};
      const spTTL = Number(ctrl.spotifyTTLMinutes)||60; const ytTTL = Number(ctrl.youtubeTTLMinutes)||1440;
      const libYT = await db.collection('user_provider_library').findOne({ $or:[ { email:userKey }, { userId:userKey } ], provider:'youtube' }, { projection: { updatedAt:1, items:1 } });
      const now = Date.now();
      const lastYT = libYT?.updatedAt? new Date(libYT.updatedAt).getTime(): 0;
      const ytStale = (incl.youtube===true) && (!lastYT || (now-lastYT) > ytTTL*60*1000);
      const ytGenresMissing = (incl.youtube===true) && (!tasteDoc?.genreSources?.youtube || Object.keys(tasteDoc.genreSources.youtube||{}).length===0);
      let kickedYT = false, kickedSP = false;
      if (ytStale || ytGenresMissing) {
        await db.collection('provider_refresh_requests').insertOne({ provider:'youtube', userEmail: session.user.email.toLowerCase(), requestedAt: new Date(), source:'taste-combined' });
        kickedYT = true;
      }
      const lastSP = tasteDoc?.expiresAt? new Date(tasteDoc.expiresAt).getTime(): 0;
      const spStale = (incl.spotify!==false) && (!lastSP || (now-lastSP) > spTTL*60*1000);
      if (spStale) {
        await db.collection('provider_refresh_requests').insertOne({ provider:'spotify', userEmail: session.user.email.toLowerCase(), requestedAt: new Date(), source:'taste-combined' });
        kickedSP = true;
      }
      // Optional inline drain to speed up staging troubleshooting
      const inline = (process.env.ENABLE_INLINE_PROVIDER_REFRESH==='1' || process.env.ENABLE_INLINE_PROVIDER_REFRESH==='true');
      if (inline && (kickedYT || kickedSP)) {
        try { const mod = require('../../../workers/provider-refresh-worker.js'); if (typeof mod.runOnce==='function'){ for(let i=0;i<4;i++){ const had=await mod.runOnce({ userEmail: session.user.email.toLowerCase() }); if(!had) break; } } } catch {}
      }
    } catch {}

    // Build base genres list
  const rawGenres = Array.isArray(tasteDoc?.genrePreferences) ? tasteDoc.genrePreferences : (Array.isArray(tasteDoc?.topGenres)? tasteDoc.topGenres: []);
  const src = tasteDoc?.genreSources || {};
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
  const overridePct = null; // absolute overrides removed
  const preFinal = base + weeklyDelta + manualNet + interestAdj;
  const final = clamp01(preFinal);
      // per-source shares (normalized within genre)
  const sp = Number(src.spotify?.[name]||0) || 0; 
  const yt = Number(src.youtube?.[name]||0) || 0; 
  const sumSrc = (sp + yt);
  const spShare = sumSrc>0 ? +(sp/sumSrc).toFixed(3) : 0; 
  const ytShare = sumSrc>0 ? +(yt/sumSrc).toFixed(3) : 0;
      genreRows.push({ name, base, weekly: weeklyDelta, manual: manualNet, interest: interestAdj, interest_raw: interestCount, override: overridePct, final, sourceShares:{ spotify: spShare, youtube: ytShare }, contributions:{ base, weekly:weeklyDelta, manual:manualNet, interest:interestAdj, override:overridePct, interest_raw: interestCount } });
    }

    // Normalize finals to sum 1 (only genres without explicit override? for simplicity: normalize all)
    const sumFinal = genreRows.reduce((s,g)=> s + g.final, 0) || 1;
    genreRows.forEach(g=> { g.weight = +(g.final / sumFinal).toFixed(4); });

    // Artists contributions
    let baseArtistsRaw = Array.isArray(tasteDoc?.topArtists)? tasteDoc.topArtists: [];
    // Fallback: derive artist weights from topTracks when topArtists missing
    if (baseArtistsRaw.length === 0 && Array.isArray(tasteDoc?.topTracks) && tasteDoc.topTracks.length){
      const counts = {};
      for(const t of tasteDoc.topTracks){
        const a = t?.artist || t?.artists?.[0]?.name || t?.artistName; if(!a) continue;
        const key = String(a).toLowerCase();
        counts[key] = (counts[key]||0) + (t.weight||1);
      }
      const max = Object.values(counts).reduce((m,v)=> v>m? v:m, 1);
      baseArtistsRaw = Object.entries(counts).map(([name,score])=>({ name, weight: +(score/max).toFixed(3) }));
    }
  const baseArtistMap={}; baseArtistsRaw.forEach(a=>{ const name=(a.name||a.artist||'').toLowerCase(); if(!name) return; const w=(a.weight||a.score||a.value||0); baseArtistMap[name]= w>1? w/100: w; });
  // Optional per-artist counts per source if worker persisted
  const artistSource = (tasteDoc?.artistSources && typeof tasteDoc.artistSources==='object') ? tasteDoc.artistSources : null;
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
  const spc = Number(artistSource?.spotify?.[name]||0)||0; const ytc = Number(artistSource?.youtube?.[name]||0)||0; const totc = spc+ytc;
  const shares = totc>0? { spotify: +(spc/totc).toFixed(3), youtube: +(ytc/totc).toFixed(3) } : null;
  artistRows.push({ name, base, manual: manualNet, interest: interestAdj, interest_raw: interestCount, final, trackCounts:{ spotify: spc, youtube: ytc, total: totc }, sourceShares: shares, contributions:{ base, manual:manualNet, interest:interestAdj, interest_raw: interestCount } });
    }
    const sumArtist = artistRows.reduce((s,a)=> s + a.final, 0) || 1; artistRows.forEach(a=> a.weight = +(a.final / sumArtist).toFixed(4));

    // Sound characteristics (baseline only for now; manual & interest placeholders)
  const scSum = tasteDoc?.soundCharacteristicsSummary || {};
  const scRaw = tasteDoc?.soundCharacteristics || scSum || {};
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

    const tracksAnalyzed = (
      scSum?.tracksAnalyzed ||
      tasteDoc?.soundCharacteristics?.tracksAnalyzed ||
      tasteDoc?.tracksAnalyzed ||
      tasteDoc?.trackCount ||
      fullProfile?.tracksAnalyzed ||
      fullProfile?.trackCount ||
      (Array.isArray(topTracks)? topTracks.length:0)
    ) || 0;

    // Build combined recent tracks across sources (Spotify recent plays + YouTube likes/selected playlist tracks by addedAt)
    let recentCombined = [];
    let recentCounts = { spotify:0, youtube:0 };
    try{
      const sp = Array.isArray(tasteDoc?.recentTracks) ? tasteDoc.recentTracks.map(t=>({
        id: t.id||t.trackId||t.uri,
        name: t.name||t.track||t.title,
        artist: t.artist||t.artists?.[0]?.name||t.artistName,
        when: t.playedAt||t.played_at||null,
        source: 'spotify'
      })) : [];
      recentCounts.spotify = sp.length;
      const ytLib = await db.collection('user_provider_library').findOne({ $or:[ { email:userKey }, { userId:userKey } ], provider:'youtube' }, { projection: { items:1 } });
      const ytItems = Array.isArray(ytLib?.items)? ytLib.items: [];
      const yt = ytItems
        .filter(it=> it && (it.type==='like' || it.type==='playlistTrack'))
        .map(it=> ({
          id: it.videoId,
          name: it.title,
          artist: it.channel || it.playlistTitle || 'YouTube',
          when: it.addedAt || null,
          source: 'youtube'
        }));
      recentCounts.youtube = yt.length;
      // Merge and de-duplicate: prefer (id+source), fallback to name|artist key
      const merged = [...sp, ...yt].filter(x=> !!x.name);
      const seen = new Set();
      const deduped = [];
      for (const t of merged) {
        const key = (t.id && t.source) ? `id:${t.id}|${t.source}` : `na:${String(t.name||'').toLowerCase()}|${String(t.artist||'').toLowerCase()}`;
        if (seen.has(key)) continue;
        seen.add(key);
        deduped.push(t);
      }
      recentCombined = deduped
        .sort((a,b)=> new Date(b.when||0) - new Date(a.when||0))
        .slice(0, 30);
    } catch{}

    // Diagnostics
    const weeklyObj = Array.isArray(weekly.genres||weekly.topGenres) ? null : (weekly.genres||weekly.topGenres||{});
    const hasWeekly = weeklyObj ? Object.keys(weeklyObj).length > 0 : false;
    const manualCount = Object.keys(manual.boosted_genres||{}).length + Object.keys(manual.disliked_genres||{}).length;
    const interestCounts = {
      genres: Object.keys(interest.genres||{}).length,
      artists: Object.keys(interest.artists||{}).length
    };
    const metaDiag = {
      hasWeekly,
      weeklyUpdatedAt: tasteDoc?.weeklyDeltas?.updatedAt || null,
      manualBuckets: manualCount,
      interestCounts,
    };

    // Hints for UI: which artists appear in YouTube mappings (if worker persisted names/genres)
    const hints = {
      youtubeMappedArtistNames: Array.isArray(tasteDoc?.youtubeMappedArtistNames) ? tasteDoc.youtubeMappedArtistNames : [],
      artistGenresByName: (tasteDoc?.youtubeArtistGenresByName && typeof tasteDoc.youtubeArtistGenresByName==='object') ? tasteDoc.youtubeArtistGenresByName : {}
    };

    const response = {
      genres: genreRows.sort((a,b)=> b.final - a.final),
      artists: artistRows.sort((a,b)=> b.final - a.final),
      sound,
      topTracks,
      recentCombined,
      hints,
      meta:{ generatedAt:new Date(), totalGenres:genreRows.length, totalArtists:artistRows.length, tracksAnalyzed, providerTracks: (scSum?.providerTracks||null), lastComputeAt: (scSum?.lastComputeAt||scSum?.lastFetch||null), normalization:'final_sum_1', interestScaling:'log_capped_0.18', recentCounts, ...metaDiag }
    };
    if (wantDebug) {
      response.debug = {
        hasArtistSources: !!artistSource,
        artistSourcesKeys: artistSource? { spotify: Object.keys(artistSource.spotify||{}).length, youtube: Object.keys(artistSource.youtube||{}).length } : null,
        recentBySource: recentCombined.reduce((acc,t)=>{ acc[t.source]=(acc[t.source]||0)+1; return acc; },{}),
        genreSourceKeys: { spotify: Object.keys(tasteDoc?.genreSources?.spotify||{}).length, youtube: Object.keys(tasteDoc?.genreSources?.youtube||{}).length },
      };
    }
    return res.status(200).json(response);
  } catch(e){
    console.error('taste-combined error', e);
    return res.status(500).json({ error:'Internal error', message:e.message });
  }
}
