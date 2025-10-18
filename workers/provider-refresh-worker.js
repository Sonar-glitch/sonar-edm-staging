/*
 Minimal provider refresh worker
 - Polls provider_refresh_requests
 - Spotify: refresh top tracks/artists/recent, update user_sound_profiles and cached dataSources.spotify
 - YouTube (feature-flagged via ENABLE_YOUTUBE): fetch likes + user playlists, normalize to user_provider_library, update cached counts
*/

require('dotenv').config();
const { connectToDatabase } = require('../lib/mongodb');

const ENABLE_YOUTUBE = (process.env.ENABLE_YOUTUBE === '1' || process.env.NEXT_PUBLIC_ENABLE_YOUTUBE === '1' || process.env.NEXT_PUBLIC_ENABLE_YOUTUBE === 'true');

async function getUserTokens(db, email){
  const p = await db.collection('userProfiles').findOne({ email }, { projection: { spotifyAuth:1, googleAuth:1 } });
  return {
    spotify: p?.spotifyAuth || {},
    google: p?.googleAuth || {}
  };
}

async function refreshSpotifyAccess(current){
  if (!current?.refreshToken) return null;
  const body = new URLSearchParams({ grant_type: 'refresh_token', refresh_token: current.refreshToken });
  const resp = await fetch('https://accounts.spotify.com/api/token', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      Authorization: 'Basic ' + Buffer.from(`${process.env.SPOTIFY_CLIENT_ID}:${process.env.SPOTIFY_CLIENT_SECRET}`).toString('base64')
    },
    body
  });
  if (!resp.ok) return null;
  const j = await resp.json();
  return {
    accessToken: j.access_token,
    refreshToken: j.refresh_token || current.refreshToken,
    expiresAt: Math.floor(Date.now()/1000) + (j.expires_in||3600)
  };
}

// App-level token (client credentials) for public Spotify endpoints (tracks, artists, audio-features)
async function getSpotifyAppToken(){
  try{
    const body = new URLSearchParams({ grant_type: 'client_credentials' });
    const resp = await fetch('https://accounts.spotify.com/api/token', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Authorization: 'Basic ' + Buffer.from(`${process.env.SPOTIFY_CLIENT_ID}:${process.env.SPOTIFY_CLIENT_SECRET}`).toString('base64')
      },
      body
    });
    if(!resp.ok) return null;
    const j = await resp.json();
    return { accessToken: j.access_token, expiresAt: Math.floor(Date.now()/1000) + (j.expires_in||3600) };
  } catch { return null; }
}

async function getSyncControls(db){
  const doc = await db.collection('meta').findOne({ key:'sync-controls' }) || {
    spotifyTTLMinutes:60, youtubeTTLMinutes:1440,
    spotifyTrackLimit:50, youtubeLikesLimit:50, youtubePlaylistsLimit:50, youtubeGenreWeight:0.4
  };
  return {
    spotifyTTLMinutes: Number(doc.spotifyTTLMinutes)||60,
    youtubeTTLMinutes: Number(doc.youtubeTTLMinutes)||1440,
    spotifyTrackLimit: Math.min(50, Math.max(1, Number(doc.spotifyTrackLimit)||50)),
    youtubeLikesLimit: Math.min(50, Math.max(1, Number(doc.youtubeLikesLimit)||50)),
    youtubePlaylistsLimit: Math.min(50, Math.max(1, Number(doc.youtubePlaylistsLimit)||50)),
    youtubeGenreWeight: Math.max(0, Math.min(1, Number(doc.youtubeGenreWeight) ?? 0.4))
  };
}

async function logUpdate(db, requestId, patch){
  try{
    await db.collection('provider_refresh_logs').updateOne(
      { requestId },
      { $setOnInsert: { requestId, createdAt: new Date() }, ...patch },
      { upsert: true }
    );
  } catch {}
}

async function processSpotify(db, email, req){
  console.log('[worker] spotify: start', { email });
  if (req?._id) await logUpdate(db, req._id, { $set: { provider:'spotify', email, startedAt: new Date(), status:'running' }, $push: { steps: { at: new Date(), name:'start', info:'spotify refresh started' } } });
  const creds = await getUserTokens(db, email);
  const tok = await refreshSpotifyAccess({ refreshToken: creds.spotify?.refreshToken });
  if (!tok?.accessToken) {
    console.warn('[worker] spotify: no access token for', email);
    if (req?._id) await logUpdate(db, req._id, { $push: { steps: { at: new Date(), name:'token', error:'no access token' } }, $set: { status:'failed', finishedAt: new Date() } });
    return;
  }
  const { spotifyTrackLimit } = await getSyncControls(db);
  const headers = { Authorization: `Bearer ${tok.accessToken}` };
  const [topTracksR, topArtistsR, recentR] = await Promise.all([
    fetch(`https://api.spotify.com/v1/me/top/tracks?limit=${spotifyTrackLimit}&time_range=medium_term`, { headers }),
    fetch(`https://api.spotify.com/v1/me/top/artists?limit=${spotifyTrackLimit}&time_range=medium_term`, { headers }),
    fetch(`https://api.spotify.com/v1/me/player/recently-played?limit=${Math.min(50, Math.max(1, spotifyTrackLimit))}`, { headers })
  ]);
  const [topTracks, topArtists, recent] = await Promise.all([
    topTracksR.ok ? topTracksR.json() : null,
    topArtistsR.ok ? topArtistsR.json() : null,
    recentR.ok ? recentR.json() : null
  ]);

  const lightweightTopTracks = Array.isArray(topTracks?.items)? topTracks.items.map(t=>({ id:t.id, name:t.name, artist:t.artists?.[0]?.name })) : [];
  const recentTracks = Array.isArray(recent?.items)? recent.items.map(x=>({ id:x.track?.id, name:x.track?.name, artist:x.track?.artists?.[0]?.name, playedAt: x.played_at })) : [];
  const counts = {};
  (Array.isArray(lightweightTopTracks)?lightweightTopTracks:[]).forEach(t=>{ const k=(t.artist||'').toLowerCase(); if(!k) return; counts[k]=(counts[k]||0)+1; });
  const entries = Object.entries(counts).sort((a,b)=> b[1]-a[1]);
  const maxCnt = entries[0]?.[1] || 1;
  const derivedTopArtists = entries.map(([name,count])=>({ name, weight:+(count/maxCnt).toFixed(3) }));
  const trackCount = lightweightTopTracks.length;
  const { spotifyTTLMinutes } = await getSyncControls(db);
  const expiresAt = new Date(Date.now() + spotifyTTLMinutes*60*1000);

  // Derive Spotify genre weights from topArtists when available
  const spGenreWeights = (()=>{
    const out = {};
    if(Array.isArray(topArtists?.items)){
      for(const a of topArtists.items){
        const w = 1; // equal weight per artist occurrence
        (Array.isArray(a.genres)? a.genres: []).forEach(g=>{
          const k=(g||'').toLowerCase(); if(!k) return; out[k]=(out[k]||0)+w;
        });
      }
    }
    // normalize to [0,1]
    const sum = Object.values(out).reduce((s,v)=> s+v, 0) || 1;
    Object.keys(out).forEach(k=> out[k] = +(out[k]/sum).toFixed(4));
    return out;
  })();

  // Persist in user_sound_profiles and cached-dashboard-style shape
  // Also persist per-artist counts for Spotify and providerTracks.spotify for sound summary
  const spArtistSources = counts; // map name->count
  const now = new Date();
  const profPrev = await db.collection('user_sound_profiles').findOne({ email }, { projection: { soundCharacteristicsSummary:1, artistSources:1 } });
  const prevSummary = profPrev?.soundCharacteristicsSummary || {};
  const prevYt = Math.max(0, Number(prevSummary?.providerTracks?.youtube||0)) || 0;
  const providerTracks = { spotify: trackCount, youtube: prevYt };
  await db.collection('user_sound_profiles').updateOne(
    { email },
    { $set: {
        topTracks: lightweightTopTracks,
        recentTracks,
        topArtists: derivedTopArtists,
        trackCount,
        tracksAnalyzed: Math.max(trackCount, 0),
        profileBuiltAt: now,
        expiresAt,
        genreSources: { ...(spGenreWeights && Object.keys(spGenreWeights).length? { spotify: spGenreWeights }: {}) },
        'artistSources.spotify': spArtistSources,
        soundCharacteristicsSummary: { ...(prevSummary||{}), providerTracks, lastFetch: now }
      }
    },
    { upsert: true }
  );
  // Compute Spotify sound characteristics using audio-features of top tracks
  try {
    const trackIds = lightweightTopTracks.map(t=> t.id).filter(Boolean);
    const feats = await fetchSpotifyAudioFeatures(tok.accessToken, trackIds);
    const agg = computeSoundFromFeatures(feats, null);
    if (agg.values) {
      const prof = await db.collection('user_sound_profiles').findOne({ email }, { projection: { soundCharacteristicsSummary:1 } });
      const prev = prof?.soundCharacteristicsSummary || {};
      const providerTracks2 = { spotify: trackCount, youtube: Math.max(0, Number(prev?.providerTracks?.youtube||0))||0 };
      await db.collection('user_sound_profiles').updateOne(
        { email },
        { $set: { soundCharacteristics: { ...agg.values, tracksAnalyzed: agg.tracks, lastFetch: now }, soundCharacteristicsSummary: { ...prev, ...agg.values, tracksAnalyzed: agg.tracks, providerTracks: providerTracks2, lastComputeAt: now }, soundPreferences: { ...agg.values } } }
      );
      if (req?._id) await logUpdate(db, req._id, { $push: { steps: { at: now, name:'spotifySoundComputed', info:`tracks=${agg.tracks}` } } });
    }
  } catch (e) {
    console.warn('[worker] spotify: sound compute error', e.message);
  }
  console.log('[worker] spotify: updated user_sound_profiles', { email, trackCount });
  if (req?._id) await logUpdate(db, req._id, { $push: { steps: { at: new Date(), name:'persist', info:`updated user_sound_profiles trackCount=${trackCount}` } }, $set: { status:'ok', finishedAt: new Date() } });
}

// ----- YouTube helpers -----
async function refreshGoogleAccess(current){
  if (!current?.refreshToken) return null;
  const body = new URLSearchParams({
    client_id: process.env.GOOGLE_CLIENT_ID,
    client_secret: process.env.GOOGLE_CLIENT_SECRET,
    refresh_token: current.refreshToken,
    grant_type: 'refresh_token'
  });
  const resp = await fetch('https://oauth2.googleapis.com/token', { method:'POST', headers:{ 'Content-Type':'application/x-www-form-urlencoded' }, body });
  if (!resp.ok) return null;
  const j = await resp.json();
  return {
    accessToken: j.access_token,
    expiresAt: Math.floor(Date.now()/1000) + (j.expires_in||3600)
  };
}

function normalizeYouTubeItems(likes, playlists){
  const lib = [];
  if (Array.isArray(likes)) {
    for (const it of likes) {
      const id = it?.contentDetails?.videoId || it?.id?.videoId || it?.id;
      const title = it?.snippet?.title;
      const channel = it?.snippet?.channelTitle || it?.snippet?.videoOwnerChannelTitle;
      if (!id || !title) continue;
      lib.push({ provider:'youtube', type:'like', videoId: id, title, channel, addedAt: it?.snippet?.publishedAt || null });
    }
  }
  if (Array.isArray(playlists)) {
    for (const pl of playlists) {
      lib.push({ provider:'youtube', type:'playlist', playlistId: pl?.id, title: pl?.snippet?.title, count: pl?.contentDetails?.itemCount||0, addedAt: pl?.snippet?.publishedAt||null });
    }
  }
  return lib;
}

function parseISODurationToSeconds(iso){
  // e.g., PT3M45S
  const m = /^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/.exec(iso||'');
  if (!m) return null;
  const h = +(m[1]||0), min = +(m[2]||0), s = +(m[3]||0);
  return h*3600 + min*60 + s;
}

async function mapYouTubeToSpotify(db, email, lib){
  // get spotify access token
  const creds = await getUserTokens(db, email);
  const st = await refreshSpotifyAccess({ refreshToken: creds.spotify?.refreshToken });
  if (!st?.accessToken) return null;
  const headers = { Authorization: `Bearer ${st.accessToken}` };
  const mappings = [];
  const likes = lib.filter(x=> x.type==='like');
  const plTracks = lib.filter(x=> x.type==='playlistTrack');
  // Cap combined to avoid rate limiting (favor likes first, then playlist tracks)
  const cap = 50;
  const queue = likes.slice(0, Math.min(likes.length, cap));
  if (queue.length < cap) queue.push(...plTracks.slice(0, Math.min(plTracks.length, cap - queue.length)));
  for (const item of queue) {
    const qTitle = (item.title||'').replace(/\s*\([^)]*\)\s*/g,' ').replace(/\s+\[.*?\]/g,' ').trim();
    if (!qTitle) continue;
    const url = `https://api.spotify.com/v1/search?type=track&limit=5&q=${encodeURIComponent(qTitle)}`;
    try {
      const r = await fetch(url, { headers });
      if (!r.ok) continue;
      const j = await r.json();
      const cand = Array.isArray(j?.tracks?.items)? j.tracks.items : [];
      const ytDur = typeof item.durationSec==='number' ? item.durationSec : parseISODurationToSeconds(item.durationISO||'');
      let best = null, bestScore = Infinity;
      for (const t of cand) {
        const dur = (t?.duration_ms||0)/1000;
        const diff = ytDur ? Math.abs(dur - ytDur) : 0;
        if (diff < bestScore) { bestScore = diff; best = t; }
      }
      if (best) {
        mappings.push({ videoId: item.videoId, spotifyTrackId: best.id, title: item.title, channel: item.channel, type: item.type, durationSec: ytDur||null, matchedDurationSec: (best.duration_ms||0)/1000, score: bestScore });
      }
    } catch {}
  }
  if (mappings.length) {
    await db.collection('track_mappings').updateOne(
      { email, provider:'youtube' },
      { $set: { email, provider:'youtube', items: mappings, updatedAt: new Date(), stats: { likes: mappings.filter(m=> m.type==='like').length, playlist: mappings.filter(m=> m.type==='playlistTrack').length, total: mappings.length } } },
      { upsert: true }
    );
  }
  return { total: mappings.length, likes: mappings.filter(m=> m.type==='like').length, playlist: mappings.filter(m=> m.type==='playlistTrack').length };
}

async function fetchSpotifyAudioFeatures(accessToken, trackIds){
  if (!accessToken || !Array.isArray(trackIds) || trackIds.length===0) return [];
  const headers = { Authorization: `Bearer ${accessToken}` };
  const out = [];
  const ids = Array.from(new Set(trackIds.filter(Boolean)));
  for (let i=0;i<ids.length;i+=100){
    const chunk = ids.slice(i, i+100);
    try {
      const r = await fetch(`https://api.spotify.com/v1/audio-features?ids=${encodeURIComponent(chunk.join(','))}`, { headers });
      if (!r.ok) { try { const t = await r.text(); console.warn('[worker] spotify: audio-features failed', r.status, (t||'').slice(0,120)); } catch{}; continue; }
      const j = await r.json();
      if (Array.isArray(j?.audio_features)) out.push(...j.audio_features.filter(Boolean));
    } catch (e) { console.warn('[worker] spotify: audio-features exception', e.message); }
  }
  return out;
}

function computeSoundFromFeatures(features, weightById){
  const keys = ['energy','danceability','valence','acousticness'];
  let sumW = 0; const acc = { energy:0, danceability:0, valence:0, acousticness:0 };
  for (const f of features){
    if (!f || !f.id) continue;
    const w = Math.max(0, Number(weightById?.[f.id] ?? 1));
    sumW += w;
    for (const k of keys){
      const v = (typeof f[k]==='number')? f[k] : 0;
      acc[k] += w * v;
    }
  }
  if (sumW<=0) return { values:null, tracks:0 };
  const values = {}; for (const k of Object.keys(acc)) values[k] = +(acc[k]/sumW).toFixed(4);
  return { values, tracks: features.length };
}

async function processYouTube(db, email, req){
  // If the platform flag is off, still allow explicit user-initiated refreshes
  if (!ENABLE_YOUTUBE && (!req || req.provider !== 'youtube')) { 
    console.log('[worker] youtube: skipped (flag disabled)'); 
    return; 
  }
  console.log('[worker] youtube: start', { email });
  if (req?._id) await logUpdate(db, req._id, { $set: { provider:'youtube', email, startedAt: new Date(), status:'running' }, $push: { steps: { at: new Date(), name:'start', info:'youtube refresh started' } } });
  const creds = await getUserTokens(db, email);
  const tok = await refreshGoogleAccess({ refreshToken: creds.google?.refreshToken });
  if (!tok?.accessToken) { 
    console.warn('[worker] youtube: no access token for', email); 
    if (req?._id) await logUpdate(db, req._id, { $push: { steps: { at: new Date(), name:'token', error:'no access token' } }, $set: { status:'failed', finishedAt: new Date() } });
    return; 
  }
  const { youtubeLikesLimit, youtubePlaylistsLimit } = await getSyncControls(db);
  const headers = { Authorization: `Bearer ${tok.accessToken}` };
  // Likes robust strategy:
  // 1) Get the liked playlist id via channels?mine=true -> relatedPlaylists.likes
  // 2) Page through playlistItems until we reach youtubeLikesLimit or no more pages
  // 3) Fetch details for collected video IDs
  // 4) Fallback: if liked playlist path yields 0 items, use videos?myRating=like pagination
  let likedPlaylistId = 'LL';
  try {
    const chR = await fetch('https://www.googleapis.com/youtube/v3/channels?mine=true&part=contentDetails', { headers });
    if (!chR.ok) {
      let errTxt=null; try { errTxt = await chR.text(); } catch {}
      console.warn('[worker] youtube: channels mine failed', { status: chR.status, body: (errTxt||'').slice(0,300) });
      if (req?._id) await logUpdate(db, req._id, { $push: { steps: { at: new Date(), name:'channelsError', info:`status=${chR.status}`, errorBody: (errTxt||'').slice(0,300) } } });
    }
    const chJ = chR.ok ? await chR.json() : null;
    const rel = chJ?.items?.[0]?.contentDetails?.relatedPlaylists;
    if (rel?.likes) likedPlaylistId = rel.likes;
    if (req?._id) await logUpdate(db, req._id, { $push: { steps: { at: new Date(), name:'discoverLikesPlaylist', info:`likedPlaylistId=${likedPlaylistId}` } } });
  } catch (e) {
    console.warn('[worker] youtube: channels lookup failed', e.message);
    if (req?._id) await logUpdate(db, req._id, { $push: { steps: { at: new Date(), name:'discoverLikesPlaylist', error:e.message } } });
  }
  let likedItems = [];
  if (likedPlaylistId) {
    let next = undefined;
    while (likedItems.length < youtubeLikesLimit) {
      const url = new URL('https://www.googleapis.com/youtube/v3/playlistItems');
      url.searchParams.set('playlistId', likedPlaylistId);
      url.searchParams.set('part', 'snippet,contentDetails');
      url.searchParams.set('maxResults', String(Math.min(50, youtubeLikesLimit - likedItems.length)));
      if (next) url.searchParams.set('pageToken', next);
  const r = await fetch(url.toString(), { headers });
  if (!r.ok) { let t=null; try { t = await r.text(); } catch {}; console.warn('[worker] youtube: playlistItems failed', { status: r.status, body: (t||'').slice(0,300) }); if (req?._id) await logUpdate(db, req._id, { $push: { steps: { at: new Date(), name:'playlistItemsError', info:`status=${r.status}`, errorBody:(t||'').slice(0,300) } } }); break; }
      const j = await r.json();
      likedItems.push(...(Array.isArray(j?.items)? j.items: []));
      next = j?.nextPageToken;
      if (!next) break;
    }
    if (req?._id) await logUpdate(db, req._id, { $push: { steps: { at: new Date(), name:'pageLikesPlaylist', info:`playlistItems=${likedItems.length}` } } });
  }
  let likes = [];
  const ids = likedItems.map(it=> it?.contentDetails?.videoId).filter(Boolean).slice(0, youtubeLikesLimit);
  if (ids.length) {
    try {
    const vidsR = await fetch(`https://www.googleapis.com/youtube/v3/videos?id=${encodeURIComponent(ids.join(','))}&part=snippet,contentDetails`, { headers });
    if (!vidsR.ok) { let t=null; try{ t=await vidsR.text(); }catch{}; console.warn('[worker] youtube: videos details failed', { status: vidsR.status, body: (t||'').slice(0,300) }); if (req?._id) await logUpdate(db, req._id, { $push: { steps: { at: new Date(), name:'videosDetailsError', info:`status=${vidsR.status}`, errorBody:(t||'').slice(0,300) } } }); }
      const vidsJ = vidsR.ok? await vidsR.json(): null;
      likes = Array.isArray(vidsJ?.items)? vidsJ.items : [];
    } catch (e) {
      console.warn('[worker] youtube: videos details exception', e.message);
    }
  }
  // Fallback: use myRating=like if liked playlist path yielded nothing
  if (!likes.length) {
    try {
      let next = undefined;
      while (likes.length < youtubeLikesLimit) {
        const url = new URL('https://www.googleapis.com/youtube/v3/videos');
        url.searchParams.set('myRating', 'like');
        url.searchParams.set('part', 'snippet,contentDetails');
        url.searchParams.set('maxResults', String(Math.min(50, youtubeLikesLimit - likes.length)));
        if (next) url.searchParams.set('pageToken', next);
  const r = await fetch(url.toString(), { headers });
  if (!r.ok) { let t=null; try { t = await r.text(); } catch {}; console.warn('[worker] youtube: videos?myRating=like failed', { status: r.status, body:(t||'').slice(0,300) }); if (req?._id) await logUpdate(db, req._id, { $push: { steps: { at: new Date(), name:'myRatingError', info:`status=${r.status}`, errorBody:(t||'').slice(0,300) } } }); break; }
        const j = await r.json();
  const arr = Array.isArray(j?.items)? j.items : [];
  // Mark that these entries don't have a reliable like timestamp; stamp firstSeen
  for (const it of arr) { if (it && !it.snippet) it.snippet = {}; if (it && it.snippet && !it.snippet.firstSeen) it.snippet.firstSeen = new Date().toISOString(); }
  likes.push(...arr);
        next = j?.nextPageToken;
        if (!next) break;
      }
      console.log('[worker] youtube: fallback myRating collected', { count: likes.length });
      if (req?._id) await logUpdate(db, req._id, { $push: { steps: { at: new Date(), name:'fallbackMyRating', info:`likes=${likes.length}` } } });
    } catch (e) {
      console.warn('[worker] youtube: fallback myRating exception', e.message);
      if (req?._id) await logUpdate(db, req._id, { $push: { steps: { at: new Date(), name:'fallbackMyRating', error:e.message } } });
    }
  }

  // Fetch user playlists (mine=true) with pagination
  let playlists = [];
  try {
    let nextPl = undefined;
    while (playlists.length < youtubePlaylistsLimit) {
      const url = new URL('https://www.googleapis.com/youtube/v3/playlists');
      url.searchParams.set('mine', 'true');
      url.searchParams.set('part', 'snippet,contentDetails');
      url.searchParams.set('maxResults', String(Math.min(50, youtubePlaylistsLimit - playlists.length)));
      if (nextPl) url.searchParams.set('pageToken', nextPl);
  const r = await fetch(url.toString(), { headers });
  if (!r.ok) { let t=null; try { t = await r.text(); } catch {}; console.warn('[worker] youtube: playlists mine failed', { status: r.status, body:(t||'').slice(0,300) }); if (req?._id) await logUpdate(db, req._id, { $push: { steps: { at: new Date(), name:'playlistsError', info:`status=${r.status}`, errorBody:(t||'').slice(0,300) } } }); break; }
      const j = await r.json();
      playlists.push(...(Array.isArray(j?.items)? j.items : []));
      nextPl = j?.nextPageToken;
      if (!nextPl) break;
    }
    if (req?._id) await logUpdate(db, req._id, { $push: { steps: { at: new Date(), name:'fetchPlaylists', info:`playlists=${playlists.length}` } } });
  } catch (e) {
    console.warn('[worker] youtube: playlists fetch exception', e.message);
    if (req?._id) await logUpdate(db, req._id, { $push: { steps: { at: new Date(), name:'fetchPlaylists', error:e.message } } });
  }
  // Determine user-selected playlists to include for track-level ingestion
  let selectedPlIds = [];
  try {
    const pref = await db.collection('user_taste_profiles').findOne({ $or:[ { userEmail: email }, { email } ] }, { projection: { 'providerInclusion.youtubePlaylists':1 } });
    selectedPlIds = (pref?.providerInclusion?.youtubePlaylists || []).map(String).filter(Boolean);
  } catch {}

  // For selected playlists, fetch playlistItems (tracks) and details, capped by youtubePlaylistsLimit total
  let playlistTracks = [];
  if (selectedPlIds.length) {
    try {
      const titleById = new Map(playlists.map(pl=> [pl.id, pl?.snippet?.title]));
      let collected = 0;
      for (const plId of selectedPlIds) {
        if (collected >= youtubePlaylistsLimit) break;
        let nextTok = undefined;
        while (collected < youtubePlaylistsLimit) {
          const url = new URL('https://www.googleapis.com/youtube/v3/playlistItems');
          url.searchParams.set('playlistId', plId);
          url.searchParams.set('part', 'snippet,contentDetails');
          url.searchParams.set('maxResults', String(Math.min(50, youtubePlaylistsLimit - collected)));
          if (nextTok) url.searchParams.set('pageToken', nextTok);
          const r = await fetch(url.toString(), { headers });
          if (!r.ok) { let t=null; try{ t=await r.text(); }catch{}; console.warn('[worker] youtube: playlistTracks playlistItems failed', { status:r.status, body:(t||'').slice(0,300) }); break; }
          const j = await r.json();
          const items = Array.isArray(j?.items) ? j.items : [];
          playlistTracks.push(...items.map(x=> ({ ...x, __playlistId: plId })));
          collected += items.length;
          nextTok = j?.nextPageToken;
          if (!nextTok) break;
        }
      }
      if (req?._id) await logUpdate(db, req._id, { $push: { steps: { at: new Date(), name:'fetchPlaylistTracks', info:`playlistTrackItems=${playlistTracks.length}` } } });
    } catch (e) {
      console.warn('[worker] youtube: fetchPlaylistTracks exception', e.message);
      if (req?._id) await logUpdate(db, req._id, { $push: { steps: { at: new Date(), name:'fetchPlaylistTracks', error:e.message } } });
    }
  }

  // Build normalized library: likes + playlist metadata (for titles) + selected playlist tracks
  // We include playlist metadata so UI can display proper titles; tracks still only come from selected playlists
  const libRaw = normalizeYouTubeItems(likes, playlists);
  // augment with durations when available
  const lib = libRaw.map(x=> x);
  for (let i=0;i<lib.length;i++){
    if (lib[i].type==='like') {
      const src = likes.find(it=> (it?.contentDetails?.videoId||it?.id) === lib[i].videoId);
      const iso = src?.contentDetails?.duration || null;
      lib[i].durationISO = iso;
      lib[i].durationSec = iso ? parseISODurationToSeconds(iso) : null;
      // If publishedAt is the video publish time (fallback path), use firstSeen as addedAt
      if (!lib[i].addedAt && src?.snippet?.firstSeen) lib[i].addedAt = src.snippet.firstSeen;
    }
  }

  // Append playlistTracks normalized as type=playlistTrack
  if (playlistTracks.length) {
    // fetch details for collected video IDs
    const ids = playlistTracks.map(it=> it?.contentDetails?.videoId).filter(Boolean);
    const batched = [];
    for (let i=0; i<ids.length; i+=50) batched.push(ids.slice(i,i+50));
    const detailsMap = new Map();
    for (const batch of batched) {
      try {
        const vidsR = await fetch(`https://www.googleapis.com/youtube/v3/videos?id=${encodeURIComponent(batch.join(','))}&part=snippet,contentDetails`, { headers });
        const vidsJ = vidsR.ok? await vidsR.json() : null;
        const arr = Array.isArray(vidsJ?.items)? vidsJ.items: [];
        for (const v of arr) detailsMap.set(v.id, v);
      } catch {}
    }
    for (const it of playlistTracks) {
      const vid = it?.contentDetails?.videoId; if (!vid) continue;
      const det = detailsMap.get(vid) || {};
      const title = det?.snippet?.title || it?.snippet?.title;
      const channel = det?.snippet?.channelTitle || it?.snippet?.videoOwnerChannelTitle || it?.snippet?.channelTitle;
      const iso = det?.contentDetails?.duration || null;
      // Resolve playlist title when possible using the earlier fetched playlists list
      const playlistTitle = (()=>{
        try{
          const t = playlists?.find?.(p=> p?.id===it.__playlistId)?.snippet?.title;
          return t || det?.snippet?.playlistTitle || it?.snippet?.playlistTitle || null;
        } catch { return null; }
      })();
      lib.push({ provider:'youtube', type:'playlistTrack', videoId: vid, title, channel, playlistId: it.__playlistId, playlistTitle, durationISO: iso, durationSec: iso? parseISODurationToSeconds(iso): null, addedAt: it?.snippet?.publishedAt||null });
    }
  }

  if (lib.length) {
    await db.collection('user_provider_library').updateOne(
      { email, provider:'youtube' },
      { $set: { email, provider:'youtube', items: lib, updatedAt: new Date() } },
      { upsert: true }
    );
    console.log('[worker] youtube: saved library', { email, items: lib.length });
    if (req?._id) await logUpdate(db, req._id, { $push: { steps: { at: new Date(), name:'persistLibrary', info:`itemsSaved=${lib.length}` } } });
  }
  // Attempt Spotify mapping for YouTube items (likes + selected playlist tracks)
  let mapped = { total: 0, likes: 0, playlist: 0 };
  try { const m = await mapYouTubeToSpotify(db, email, lib); mapped = m||mapped; if (req?._id) await logUpdate(db, req._id, { $push: { steps: { at: new Date(), name:'mapToSpotify', info:`mappedTotal=${mapped.total} mappedLikes=${mapped.likes} mappedPlaylist=${mapped.playlist}` } } }); } catch (e) { if (req?._id) await logUpdate(db, req._id, { $push: { steps: { at: new Date(), name:'mapToSpotify', error:e.message } } }); }
  // Update derived taste_profile metrics
  try {
    const likesCount = lib.filter(x=> x.type==='like').length;
    const playlistsCount = lib.filter(x=> x.type==='playlistTrack').length;
    await db.collection('user_taste_profiles').updateOne(
      { $or:[ { userEmail: email }, { email } ] },
      { $set: { 'derived.youtube': { likesCount, playlistsCount, mappedCount: mapped.total, mappedLikes: mapped.likes, mappedPlaylist: mapped.playlist, updatedAt: new Date() } } },
      { upsert: true }
    );
    console.log('[worker] youtube: updated derived counts', { email, likesCount, playlistsCount, mappedTotal: mapped.total, mappedLikes: mapped.likes, mappedPlaylist: mapped.playlist });
    if (req?._id) await logUpdate(db, req._id, { $set: { status:'ok', finishedAt: new Date(), summary: { likedPlaylistId, likesFromPlaylist: (Array.isArray(likedItems)? likedItems.length: 0), likesFromMyRating: Math.max(0, (likes?.length||0) - (Array.isArray(likedItems)? likedItems.length: 0)), playlistsCount, itemsSaved: lib.length, mappedTotal: mapped.total, mappedLikes: mapped.likes, mappedPlaylist: mapped.playlist } } });
  } catch {}

  // First, compute/persist genreSources.youtube and blended genrePreferences (independent of audio-features)
  try {
    if (mapped.total > 0) {
      const creds = await getUserTokens(db, email);
      let tokenInfo = await refreshSpotifyAccess({ refreshToken: creds.spotify?.refreshToken });
      let tokenKind = tokenInfo?.accessToken ? 'user' : 'none';
      if (!tokenInfo?.accessToken) {
        tokenInfo = await getSpotifyAppToken();
        tokenKind = tokenInfo?.accessToken ? 'app' : 'none';
      }
      if (req?._id) await logUpdate(db, req._id, { $push: { steps: { at: new Date(), name:'tokenFallback', info:`spotifyTokenKind=${tokenKind}` } } });
      if (tokenInfo?.accessToken) {
        const mapDoc = await db.collection('track_mappings').findOne({ email, provider:'youtube' }, { projection: { items:1 } });
        const trackIds = Array.isArray(mapDoc?.items)? mapDoc.items.map(m=> m.spotifyTrackId).filter(Boolean): [];
        if (trackIds.length) {
          const headers = { Authorization: `Bearer ${tokenInfo.accessToken}` };
          const uniq = Array.from(new Set(trackIds.filter(Boolean)));
          const artistIds = [];
          const ytArtistCountByName = {};
          for(let i=0;i<uniq.length;i+=50){
            try {
              const r = await fetch(`https://api.spotify.com/v1/tracks?ids=${encodeURIComponent(uniq.slice(i,i+50).join(','))}`, { headers });
              if(!r.ok) break; const j=await r.json();
              const arr = Array.isArray(j?.tracks)? j.tracks: [];
              for(const t of arr){
                const arts = Array.isArray(t.artists)? t.artists: [];
                arts.forEach(a=> { if(a?.id) artistIds.push(a.id); const nm=(a?.name||'').toLowerCase(); if(nm) ytArtistCountByName[nm]=(ytArtistCountByName[nm]||0)+1; });
              }
            } catch{}
          }
          const uniqArtists = Array.from(new Set(artistIds));
          const ytGenres = {};
          for(let i=0;i<uniqArtists.length;i+=50){
            try {
              const r = await fetch(`https://api.spotify.com/v1/artists?ids=${encodeURIComponent(uniqArtists.slice(i,i+50).join(','))}`, { headers });
              if(!r.ok) break; const j=await r.json();
              const arr = Array.isArray(j?.artists)? j.artists: [];
              for(const a of arr){ (Array.isArray(a.genres)? a.genres: []).forEach(g=>{ const k=(g||'').toLowerCase(); if(!k) return; ytGenres[k]=(ytGenres[k]||0)+1; }); }
            } catch{}
          }
          const sumYT = Object.values(ytGenres).reduce((s,v)=> s+v, 0) || 1;
          Object.keys(ytGenres).forEach(k=> ytGenres[k] = +(ytGenres[k]/sumYT).toFixed(4));
          const { youtubeGenreWeight } = await getSyncControls(db);
          const now = new Date();
          // Merge genre sources and recompute blended preferences
          const prof2 = await db.collection('user_sound_profiles').findOne({ email }, { projection: { genreSources:1 } });
          const merged = { ...(prof2?.genreSources||{}) };
          merged.youtube = ytGenres;
          const allKeys = new Set([ ...Object.keys(merged.spotify||{}), ...Object.keys(merged.youtube||{}) ]);
          const genrePrefs = [];
          for(const g of allKeys){
            const sp = merged.spotify?.[g]||0; const yt = merged.youtube?.[g]||0;
            const v = +(sp*(1-youtubeGenreWeight) + yt*(youtubeGenreWeight)).toFixed(4);
            genrePrefs.push({ name:g, weight:v });
          }
          genrePrefs.sort((a,b)=> b.weight-a.weight);
          await db.collection('user_sound_profiles').updateOne(
            { email },
            { $set: { genreSources: merged, genrePreferences: genrePrefs, genreUpdatedAt: now, youtubeMappedTrackIds: trackIds.slice(0,500), 'artistSources.youtube': ytArtistCountByName }, $setOnInsert: { createdAt: now } },
            { upsert: true }
          );
          if (req?._id) await logUpdate(db, req._id, { $push: { steps: { at: now, name:'genreSourcesUpdated', info:`ytGenres=${Object.keys(ytGenres).length}` } } });
        }
      }
    }
  } catch (e) {
    console.warn('[worker] youtube: genreSources update error', e.message);
  }

  // Then, best-effort compute soundCharacteristics using audio-features with temporal weighting; non-blocking for UI Blend
  try {
    const mapDoc = await db.collection('track_mappings').findOne({ email, provider:'youtube' }, { projection: { items:1 } });
    const mappingItems = Array.isArray(mapDoc?.items)? mapDoc.items: [];
    const trackIds = mappingItems.map(m=> m.spotifyTrackId).filter(Boolean);
    if (!trackIds.length) return;
    const creds = await getUserTokens(db, email);
    let tokenInfo = await refreshSpotifyAccess({ refreshToken: creds.spotify?.refreshToken });
    if (!tokenInfo?.accessToken) tokenInfo = await getSpotifyAppToken();
    if (!tokenInfo?.accessToken) return;
    // Build temporal weights from YouTube addedAt (likes/playlists). Newer items weigh more.
    const libDoc = await db.collection('user_provider_library').findOne({ email, provider:'youtube' }, { projection: { items:1 } });
    const libItems = Array.isArray(libDoc?.items)? libDoc.items: [];
    const addedAtByVideo = new Map();
    for (const it of libItems) {
      if ((it?.type==='like' || it?.type==='playlistTrack') && it?.videoId) {
        const dt = it.addedAt ? new Date(it.addedAt) : null;
        if (dt) addedAtByVideo.set(it.videoId, dt);
      }
    }
    const nowMs = Date.now();
    // Allow runtime override from admin sync-controls: ytRecencyHalfLifeDays
    let HALF_LIFE_DAYS = Number(process.env.YT_RECENCY_HALFLIFE_DAYS||90);
    try{
      const sc = await db.collection('meta').findOne({ key:'sync-controls' }, { projection:{ ytRecencyHalfLifeDays:1 } });
      if (sc && Number.isFinite(Number(sc.ytRecencyHalfLifeDays))) HALF_LIFE_DAYS = Number(sc.ytRecencyHalfLifeDays);
    } catch{}
    const halfLifeMs = HALF_LIFE_DAYS * 24*60*60*1000;
    const weightById = {};
    for (const m of mappingItems) {
      const tid = m?.spotifyTrackId; if (!tid) continue;
      const added = m?.videoId ? addedAtByVideo.get(m.videoId) : null;
      let w = 1;
      if (added) { const age = Math.max(0, nowMs - added.getTime()); const decay = Math.exp(-age/Math.max(1,halfLifeMs)); w = 1 + decay; }
      weightById[tid] = (weightById[tid]||0) + w;
    }
  let feats = await fetchSpotifyAudioFeatures(tokenInfo.accessToken, trackIds);
  let featPath = 'direct';
    // Fallback: approximate via artists' top-tracks features if none returned
    if (!Array.isArray(feats) || feats.length===0) {
      try {
        const headers = { Authorization: `Bearer ${tokenInfo.accessToken}` };
        const uniq = Array.from(new Set(trackIds.filter(Boolean)));
        const artistIds = [];
        for (let i=0;i<uniq.length;i+=50) {
          const r = await fetch(`https://api.spotify.com/v1/tracks?ids=${encodeURIComponent(uniq.slice(i,i+50).join(','))}`, { headers });
          if(!r.ok) break; const j=await r.json();
          const arr = Array.isArray(j?.tracks)? j.tracks: [];
          for (const t of arr) { (Array.isArray(t.artists)? t.artists: []).forEach(a=> a?.id && artistIds.push(a.id)); }
        }
        const uniqArtists = Array.from(new Set(artistIds)).slice(0,20);
        const topIds = [];
        for (const aId of uniqArtists) {
          try {
            const rr = await fetch(`https://api.spotify.com/v1/artists/${encodeURIComponent(aId)}/top-tracks?market=US`, { headers });
            if (!rr.ok) continue; const jj = await rr.json();
            const ids = Array.isArray(jj?.tracks)? jj.tracks.slice(0,3).map(t=> t.id).filter(Boolean): [];
            topIds.push(...ids);
          } catch {}
        }
        feats = await fetchSpotifyAudioFeatures(tokenInfo.accessToken, topIds);
        featPath = 'artist-top-tracks-fallback';
      } catch {}
    }
    // Log feature count for diagnostics
    if (req?._id) {
      await logUpdate(db, req._id, { $push: { steps: { at: new Date(), name:'audioFeaturesFetched', info:`features=${Array.isArray(feats)? feats.length:0} path=${featPath}` } } });
    }
  const agg = computeSoundFromFeatures(feats, weightById);
    if (agg.values) {
      const now = new Date();
      // Weekly deltas vs previous
      const prof = await db.collection('user_sound_profiles').findOne({ email }, { projection: { soundCharacteristics:1, soundCharacteristicsSummary:1 } });
  const prev = (prof?.soundCharacteristicsSummary) || (prof?.soundCharacteristics) || null;
  const prevSp = Math.max(0, Number(prev?.providerTracks?.spotify || prev?.tracksAnalyzed || 0)) || 0;
  const providerTracks = { spotify: prevSp, youtube: agg.tracks };
      const wk = {};
      if (prev) {
        for (const k of ['energy','danceability','valence','acousticness']){
          const pv = (typeof prev[k]==='number')? prev[k] : (typeof prev[k]?.value==='number'? prev[k].value : null);
          if (pv!=null) wk[k] = +(agg.values[k] - (pv>1? pv/100: pv)).toFixed(4);
        }
      }
      await db.collection('user_sound_profiles').updateOne(
        { email },
  { $set: { soundCharacteristics: { ...agg.values, tracksAnalyzed: agg.tracks, lastFetch: now }, soundCharacteristicsSummary: { ...agg.values, tracksAnalyzed: agg.tracks, providerTracks, lastComputeAt: now }, soundPreferences: { ...agg.values }, profileBuiltAt: now, 'weeklyDeltas.sound': wk, lastWeeklyDeltaAt: now } },
        { upsert: true }
      );
      if (req?._id) await logUpdate(db, req._id, { $push: { steps: { at: now, name:'soundFromMapped', info:`tracks=${agg.tracks}` } } });
    } else {
      // Explicitly record skip to make diagnostics clear
      if (req?._id) await logUpdate(db, req._id, { $push: { steps: { at: new Date(), name:'soundFromMapped', info:'skipped_no_features' } } });
    }
  } catch (e) {
    console.warn('[worker] youtube: sound compute error', e.message);
    if (req?._id) await logUpdate(db, req._id, { $push: { steps: { at: new Date(), name:'soundFromMapped', error: e.message } } });
  }
}

async function runOnce(filter){
  const { db } = await connectToDatabase();
  // If a filter is provided (e.g., { provider:'youtube', userEmail: 'me@example.com' }),
  // prioritize draining that specific request first for a snappier inline UX.
  let query = {};
  if (filter && (filter.provider || filter.userEmail)) {
    query = { ...(filter.provider ? { provider: filter.provider } : {}), ...(filter.userEmail ? { userEmail: (filter.userEmail||'').toLowerCase() } : {}) };
  }
  let reqDoc = await db.collection('provider_refresh_requests').findOneAndDelete(query, { sort: { requestedAt: 1 } });
  // Fallback to any request if a targeted one wasn't found
  if (!reqDoc.value && (filter && (filter.provider || filter.userEmail))) {
    reqDoc = await db.collection('provider_refresh_requests').findOneAndDelete({}, { sort: { requestedAt: 1 } });
  }
  const r = reqDoc.value;
  if (!r) return false;
  try {
    const email = (r.userEmail||'').toLowerCase();
    if (!email) return true; // drop malformed
    // initialize log doc for this request
    await logUpdate(db, r._id, { $set: { provider: r.provider, email, requestedAt: r.requestedAt || new Date(), status:'running' } });
    if (r.provider === 'spotify') await processSpotify(db, email, r);
    if (r.provider === 'youtube') await processYouTube(db, email, r);
    console.log('[worker] processed request', { provider: r.provider, email });
  } catch (e) {
    console.error('[worker] failed processing request:', e);
    try { if (r?._id) await logUpdate(db, r._id, { $set: { status:'failed', finishedAt: new Date(), error: e.message } }); } catch {}
  }
  return true;
}

async function main(){
  console.log('[worker] provider refresh worker started');
  // Simple poll loop + daily scheduler
  let lastSchedule = 0;
  while (true) {
    const had = await runOnce().catch(()=>false);
    const now = Date.now();
    if (now - lastSchedule > 24*60*60*1000) {
      try {
        const { db } = await connectToDatabase();
        const cutoff = new Date(Date.now() - 24*60*60*1000);
        const users = await db.collection('user_taste_profiles').find({}, { projection: { userEmail:1, providerInclusion:1 } }).toArray();
        for (const u of users) {
          const email = (u.userEmail||'').toLowerCase(); if(!email) continue;
          const incl = u.providerInclusion||{};
          if (incl.spotify !== false) {
            const prof = await db.collection('user_sound_profiles').findOne({ email }, { projection: { expiresAt:1 } });
            if (!prof?.expiresAt || prof.expiresAt < cutoff) {
              await db.collection('provider_refresh_requests').insertOne({ provider:'spotify', userEmail: email, requestedAt: new Date() });
            }
          }
          if (ENABLE_YOUTUBE && (incl.youtube === true)) {
            const lib = await db.collection('user_provider_library').findOne({ email, provider:'youtube' }, { projection: { updatedAt:1 } });
            if (!lib?.updatedAt || lib.updatedAt < cutoff) {
              await db.collection('provider_refresh_requests').insertOne({ provider:'youtube', userEmail: email, requestedAt: new Date() });
            }
          }
        }
        lastSchedule = now;
        console.log('[worker] scheduled daily refresh for eligible users');
      } catch (e) { console.warn('[worker] scheduler error', e.message); }
    }
    await new Promise(r=> setTimeout(r, had ? 250 : 2000));
  }
}

if (require.main === module) {
  main().catch(e=>{ console.error('worker crashed', e); process.exit(1); });
}

module.exports = { runOnce };
