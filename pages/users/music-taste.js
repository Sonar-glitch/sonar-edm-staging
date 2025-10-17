import { useEffect, useState } from 'react';
import { useSession } from 'next-auth/react';
import { useRouter } from 'next/router';
import { getServerSession } from 'next-auth/next';
import { authOptions } from '../api/auth/[...nextauth]';
import Head from 'next/head';
import CompactMusicTaste from '@/components/CompactMusicTaste';
import Navigation from '@/components/Navigation';
import { useCallback } from 'react';

export default function MusicTastePage() {
  const { data: session, status } = useSession();
  const router = useRouter();
  const [profile, setProfile] = useState(null);
  const [dataSource, setDataSource] = useState({});
  const [providerPrefs, setProviderPrefs] = useState(null);
  const [dash, setDash] = useState(null); // cached-dashboard-data
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [genreOverrides, setGenreOverrides] = useState({});
  const [vibePrefs, setVibePrefs] = useState({ venue: [], eventType: [], ticketPrice: [], distance: [] });
  const [saving, setSaving] = useState(false);
  const [orderSaving, setOrderSaving] = useState(false);
  const [topArtists, setTopArtists] = useState([]);
  const [topTracks, setTopTracks] = useState([]);
  const [recentTracks, setRecentTracks] = useState([]);
  const [manualOrder, setManualOrder] = useState({ artists: [], tracks: [] });
  const [tasteSummary, setTasteSummary] = useState(null);
  const [artistInfoByName, setArtistInfoByName] = useState({}); // { [lowerName]: { sourceShares:{spotify,youtube} } }
  const [tasteHints, setTasteHints] = useState({ artistGenresByName:{} });

  // Hard-auth gate: if not authenticated, redirect and render no stats
  useEffect(() => {
    if (status === 'unauthenticated') {
      try {
        const cb = encodeURIComponent('/users/music-taste');
  router.replace(`/?callbackUrl=${cb}`);
      } catch {}
    }
  }, [status, router]);

  useEffect(() => {
    const load = async () => {
      // Do not fetch or render profile-dependent data when not authenticated
      if (status !== 'authenticated') { setLoading(false); setProfile(null); return; }
      try {
        setLoading(true);
        setError(null);
  // Use taste-combined which returns blended genres/sound across sources
  const res = await fetch('/api/user/taste-combined');
  if (!res.ok) throw new Error(`Failed to load taste data (${res.status})`);
  const up = await res.json();

  // Build quick lookup for artist source shares for tooltips
  try{
    const info = {};
    if (Array.isArray(up?.artists)) {
      for (const a of up.artists) {
        const k = (a?.name||'').toLowerCase(); if(!k) continue;
        info[k] = { sourceShares: a?.sourceShares||null };
      }
    }
    setArtistInfoByName(info);
  } catch{}

  // Persist hints for genres-by-artist tooltip
  try{ setTasteHints(up?.hints || { artistGenresByName:{} }); }catch{}

  // Top 5 genres from unified taste data
        const rawGenres = Array.isArray(up?.genres) ? up.genres : (Array.isArray(up?.genrePreferences)? up.genrePreferences: []);
        const sorted = rawGenres
          .filter(g => g && (g.final != null || g.weight != null))
          .sort((a, b) => ((b.final ?? b.weight ?? 0) - (a.final ?? a.weight ?? 0)))
          .slice(0, 5);
        const totalWeight = sorted.reduce((acc, g) => acc + ((g.final ?? g.weight) || 0), 0) || 1;
        const topGenres = sorted.map(g => ({
          genre: g.name || g.label || g.genre || 'unknown',
          percentage: Math.round(((((g.final ?? g.weight) || 0) / totalWeight) * 100))
        }));

        // Sound characteristics from unified taste
        const sc = up?.sound || up?.soundCharacteristics || {};
        const soundCharacteristics = {
          energy: Math.round(((sc.energy?.final ?? sc.energy?.value ?? sc.energy) ?? 0.65) * 100),
          danceability: Math.round(((sc.danceability?.final ?? sc.danceability?.value ?? sc.danceability) ?? 0.7) * 100),
          positivity: Math.round(((sc.valence?.final ?? sc.valence?.value ?? sc.valence) ?? 0.5) * 100),
          acoustic: Math.round(((sc.acousticness?.final ?? sc.acousticness?.value ?? sc.acousticness) ?? 0.3) * 100),
        };

        const seasonalProfile = up.temporalPattern?.seasonalProfile || up.seasonalProfile || { spring: 25, summer: 25, autumn: 25, winter: 25 };
        const normalized = { topGenres, soundCharacteristics, seasonalProfile };

        setProfile(normalized);
        setDataSource({
          spotify: { isReal: true, lastFetch: Date.now() },
          soundstat: { isReal: true }
        });

        // Load additional data we need for Blend + lists
        let tp = null; let prefs = null; let cd = null;
        try {
          const [tpRes, prefRes, cdRes] = await Promise.all([
            fetch('/api/user/taste-profile'),
            fetch('/api/user/provider-preferences'),
            fetch('/api/user/cached-dashboard-data')
          ]);
          if (tpRes.ok) tp = await tpRes.json();
          if (prefRes.ok) { const pr = await prefRes.json(); prefs = pr; setProviderPrefs(pr?.providerInclusion||{}); }
          if (cdRes.ok) { const dj = await cdRes.json(); cd = dj; setDash(dj); }
        } catch {}

        // Fetch compact taste summary (tracks count, contributions, ranges)
        try {
          const tsRes = await fetch('/api/user/taste-summary');
          if (tsRes.ok) {
            const ts = await tsRes.json();
            setTasteSummary(ts);
          }
        } catch {}

        // Load current order sources
        try {
          const ord = await fetch('/api/user/manual-order');
          if(ord.ok){
            const j = await ord.json();
            setTopArtists(Array.isArray(j.topArtists)? j.topArtists.map(a=> (a?.name||a)) : []);
            setTopTracks(Array.isArray(j.topTracks)? j.topTracks.map(t=> ({ id: t.id||t.uri, name: t.name||t.title||t.track, artist: t.artist||t.artistName })) : []);
            setManualOrder({
              artists: Array.isArray(j.manualOrder?.artists)? j.manualOrder.artists: [],
              tracks: Array.isArray(j.manualOrder?.tracks)? j.manualOrder.tracks: []
            });
            // Fallbacks: if manual lists are empty, populate from combined taste/profile
            if ((!j.topArtists || j.topArtists.length===0) && Array.isArray(up?.artists)) {
              setTopArtists(up.artists.slice(0,20).map(a=> a.name));
            }
            if ((!j.topTracks || j.topTracks.length===0)) {
              const fromCombined = Array.isArray(up?.topTracks) ? up.topTracks.slice(0,20).map(t=> ({ id: t.id||t.uri, name: t.name||t.title||t.track, artist: t.artist||t.artists?.[0]?.name })) : [];
              const fromProfile = Array.isArray(tp?.topTracks) ? tp.topTracks.slice(0,20).map(t=> ({ id: t.id||t.uri, name: t.name||t.title||t.track, artist: t.artist||t.artistName||t.artists?.[0]?.name })) : [];
              const pick = fromCombined.length? fromCombined : fromProfile;
              if (pick.length) setTopTracks(pick);
            }
          }
        } catch {}

        // Recent tracks list: use unified recentCombined (has sources), fallback to profile recent
        if (Array.isArray(up?.recentCombined) && up.recentCombined.length) {
          setRecentTracks(up.recentCombined.slice(0,20));
        } else if (Array.isArray(tp?.recentTracks)) {
          const seen = new Set(); const out = [];
          for (const t of tp.recentTracks) {
            const name=(t.name||t.track||t.title||'').trim();
            const artist=(t.artist||t.artists?.[0]?.name||'').trim();
            const id=t.id||t.uri||'';
            const key = id? `id:${id}` : `na:${name.toLowerCase()}|${artist.toLowerCase()}`;
            if(!name) continue; if(seen.has(key)) continue; seen.add(key); out.push({ name, artist, id, when: t.playedAt||t.played_at, source:'spotify' }); if(out.length>=20) break;
          }
          setRecentTracks(out);
        }

        // Load manual genre overrides
        try {
          const r = await fetch('/api/user/genre-overrides');
          if (r.ok) {
            const j = await r.json();
            setGenreOverrides(j.overrides || {});
          }
        } catch {}

        // Load vibe preferences
        try {
          const r2 = await fetch('/api/user/vibe-preferences');
          if (r2.ok) {
            const j2 = await r2.json();
            setVibePrefs({
              venue: j2?.vibe?.venue || [],
              eventType: j2?.vibe?.eventType || [],
              ticketPrice: j2?.vibe?.ticketPrice || [],
              distance: j2?.vibe?.distance || [],
            });
          }
        } catch {}
      } catch (e) {
        setError(e.message);
      } finally {
        setLoading(false);
      }
    };
    load();
  }, [status, session?.user?.email]);

  // Poll builder status for progress banner while on page (only if running)
  const [build, setBuild] = useState({ state:'idle', progress:0, sections:{} });
  useEffect(()=>{
    if(status!=='authenticated') return;
    let cancel=false; let id=null;
    const poll = async()=>{
      try{ const r=await fetch('/api/user/taste-build'); if(r.ok){ const j=await r.json(); if(!cancel){ setBuild(j.status||{state:'idle',progress:0,sections:{}}); }
        const running = ['queued','fetching_spotify','essentia_analyzing'].includes(j?.status?.state);
        if(running && !id){ id=setInterval(async()=>{ await poll(); }, 4000); }
        if(!running && id){ clearInterval(id); id=null; }
      } }catch{}
    };
    (async()=>{ await poll(); })();
    return ()=>{ cancel=true; if(id) clearInterval(id); };
  },[status]);

  const toKey = (g) => String(g || '').trim().toLowerCase();
  const setOverride = (genre, value) => {
    setGenreOverrides((prev) => ({ ...prev, [toKey(genre)]: Math.max(0, Math.min(100, Number(value) || 0)) }));
  };

  const toggleVibe = (bucket, value) => {
    setVibePrefs((prev) => {
      const list = new Set(prev[bucket] || []);
      if (list.has(value)) list.delete(value); else list.add(value);
      return { ...prev, [bucket]: Array.from(list) };
    });
  };

  const saveAll = async () => {
    try {
      setSaving(true);
      // Save genre overrides
      await fetch('/api/user/genre-overrides', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ overrides: genreOverrides })
      });
      // Save vibe prefs
      await fetch('/api/user/vibe-preferences', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(vibePrefs)
      });
    } catch (e) {
      console.warn('Save failed', e);
    } finally {
      setSaving(false);
    }
  };

  // Simple drag handlers without external deps
  const onDragStart = (type, index) => (e) => { e.dataTransfer.setData('text/plain', JSON.stringify({ type, index })); };
  const onDrop = (type, index) => async (e) => {
    e.preventDefault();
    const data = JSON.parse(e.dataTransfer.getData('text/plain')||'{}');
    if(data.type!==type) return;
    if(type==='artist'){
      const list = [...topArtists];
      const [moved] = list.splice(data.index,1);
      list.splice(index,0,moved);
      setTopArtists(list);
      setManualOrder((m)=> ({...m, artists: list.map(a=> String(a).toLowerCase())}));
    } else {
      const list = [...topTracks];
      const [moved] = list.splice(data.index,1);
      list.splice(index,0,moved);
      setTopTracks(list);
      setManualOrder((m)=> ({...m, tracks: list.map(t=> String(t.id))}));
    }
  };
  const onDragOver = (e)=> e.preventDefault();
  const saveOrder = async () => {
    try{
      setOrderSaving(true);
      await fetch('/api/user/manual-order', { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ artists: manualOrder.artists, tracks: manualOrder.tracks }) });
    } finally { setOrderSaving(false); }
  };
  const resetOrder = async () => {
    try{
      setOrderSaving(true);
      await fetch('/api/user/manual-order', { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ reset:true }) });
      // reload order
      const ord = await fetch('/api/user/manual-order');
      if(ord.ok){ const j = await ord.json(); setTopArtists(Array.isArray(j.topArtists)? j.topArtists.map(a=> (a?.name||a)) : []); setTopTracks(Array.isArray(j.topTracks)? j.topTracks.map(t=> ({ id: t.id||t.uri, name: t.name||t.title||t.track, artist: t.artist||t.artistName })) : []); setManualOrder({ artists: [], tracks: [] }); }
    } finally { setOrderSaving(false); }
  };

  // While session is restoring or redirecting, avoid showing any stats UI
  if (status !== 'authenticated') {
    return (
      <div className="min-h-screen" style={{ background:'var(--tiko-page-bg)', color:'var(--tiko-text-primary)', fontFamily:'var(--tiko-font-family)' }}>
        <Head>
          <title>TIKO • Music Taste</title>
        </Head>
        <Navigation />
        <main className="max-w-4xl mx-auto px-4 py-6">
          <h1 className="text-xl font-semibold mb-4" style={{ background:'linear-gradient(135deg,var(--tiko-gradient-start),var(--tiko-gradient-end))', WebkitBackgroundClip:'text', WebkitTextFillColor:'transparent' }}>Your Music Taste</h1>
          <div className="text-white/70">Redirecting to sign in…</div>
        </main>
      </div>
    );
  }

  return (
    <div className="min-h-screen" style={{ background:'var(--tiko-page-bg)', color:'var(--tiko-text-primary)', fontFamily:'var(--tiko-font-family)' }}>
      <Head>
        <title>TIKO • Music Taste</title>
      </Head>
      <Navigation />
      <main className="max-w-4xl mx-auto px-4 py-6">
  <h1 className="text-xl font-semibold mb-4" style={{ background:'linear-gradient(135deg,var(--tiko-gradient-start),var(--tiko-gradient-end))', WebkitBackgroundClip:'text', WebkitTextFillColor:'transparent' }}>Your Music Taste</h1>
        {build?.state && build.state!=='complete' && (
          <div className="mb-4 text-xs bg-white/5 border border-white/10 rounded-md p-2 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <span className="px-2 py-0.5 rounded bg-white/10">Building</span>
              <span>{Math.round(build.progress||0)}%</span>
            </div>
            <div className="opacity-70">spotify: {build?.sections?.spotify?.state||'idle'} • audio: {build?.sections?.audio?.state||'idle'} • persist: {build?.sections?.persist?.state||'idle'}</div>
          </div>
        )}
        {loading && <div className="text-white/70">Loading…</div>}
        {error && <div className="text-red-400">{error}</div>}
        {!loading && !error && profile && (
          <>
            {/* Compact Taste Summary header */}
            {tasteSummary && (
              <section className="mb-4">
                <div className="flex items-center justify-between text-sm bg-white/5 border border-white/10 rounded-md p-3" title={`Included: Spotify ${tasteSummary.tracksBySource?.spotify||0} • YouTube ${(tasteSummary.tracksBySource?.youtubeLikes||0)+(tasteSummary.tracksBySource?.youtubePlaylists||0)} — Available: Spotify ${tasteSummary.rawCounts?.spotify||0} • YouTube ${(tasteSummary.rawCounts?.youtubeLikes||0)+(tasteSummary.rawCounts?.youtubePlaylists||0)}`}>
                  <div className="flex items-center gap-3">
                    <span className="text-white/80 font-medium">Tracks</span>
                    <span className="text-white/90">{tasteSummary.tracksTotal}</span>
                    <span className="text-white/50">•</span>
                    <span className="text-white/70">{tasteSummary.isReal ? 'Real' : 'Demo'}</span>
                  </div>
                  <div className="text-white/60">
                    {(()=>{ // Blend calculation mirrored from Profile card
                      const ds = dash?.dataSources || {};
                      const isIncluded = (p,k,def=false)=>{ const v=p?.[k]; if(typeof v==='boolean') return v; if(v&&typeof v.include==='boolean') return v.include; return !!def; };
                      const included = { spotify: isIncluded(providerPrefs,'spotify',true), youtube: isIncluded(providerPrefs,'youtube',false) };
                      const counts = { spotify: (ds.spotify&&(ds.spotify.tracksAnalyzed||ds.spotify.totalTracks||ds.spotify.trackCount||0))||0, youtube: (ds.youtube&&(ds.youtube.tracksAnalyzed||ds.youtube.totalTracks||ds.youtube.trackCount||0))||0 };
                      const total = (included.spotify?counts.spotify:0) + (included.youtube?counts.youtube:0);
                      const share = (k)=> total? Math.round(((included[k]? counts[k]:0)/total)*100): 0;
                      return (
                        <span>
                          Blend: {included.spotify? `Spotify ${share('spotify')}% (${counts.spotify})` : (counts.spotify>0? 'Spotify off ('+counts.spotify+')':'Spotify off')} • {included.youtube? `YouTube ${share('youtube')}% (${counts.youtube})` : (counts.youtube>0? 'YouTube off ('+counts.youtube+')':'YouTube off')}
                        </span>
                      );
                    })()}
                  </div>
                </div>
                <div className="text-[11px] text-white/50 mt-1">Counts reflect sources included in your blend. Tooltip shows available vs included. YouTube Likes are always counted when YouTube is included; selected playlists add more after Save & Refresh.</div>
                <div className="mt-2 grid grid-cols-3 gap-2 text-[11px] text-white/70">
                  {(tasteSummary.contributions||[]).map((c)=> (
                    <div key={c.dimension} className="bg-white/5 border border-white/10 rounded p-2 flex items-center justify-between">
                      <span className="capitalize">{c.dimension}</span>
                      <span>{Math.round(c.weight*100)}%</span>
                    </div>
                  ))}
                </div>
              </section>
            )}

            {/* Sound characteristics at top with source counts */}
            <section className="mt-2">
              <h2 className="text-lg font-medium mb-2">Sound Characteristics</h2>
              <div className="text-xs text-white/60 mb-2">
                Sources: Spotify {tasteSummary?.tracksBySource?.spotify || 0} • YouTube Likes {tasteSummary?.tracksBySource?.youtubeLikes || 0}{typeof tasteSummary?.tracksBySource?.youtubePlaylists==='number' ? ` • YouTube Playlists ${tasteSummary.tracksBySource.youtubePlaylists}`:''}
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {['energy','danceability','positivity','acoustic'].map((k) => (
                  <div key={k} className="bg-white/5 border border-white/10 rounded-xl p-3">
                    <div className="flex justify-between text-sm">
                      <span className="capitalize text-white/80">{k}</span>
                      <span className="text-white/60">Weighted: {Math.round(profile.soundCharacteristics[k] || 0)}%</span>
                    </div>
                    <div className="mt-2 flex items-center gap-2">
                      <span className="text-cyan-300 text-xs">7d Δ</span>
                      <input className="w-full" type="range" min="-10" max="10" defaultValue={0} />
                      <span className="text-white/70 text-xs">%</span>
                    </div>
                  </div>
                ))}
              </div>
            </section>

            <CompactMusicTaste userProfile={profile} dataSource={dataSource} />
            {/* Reorder Top Artists */}
            <section className="mt-6">
              <div className="flex items-center justify-between mb-2">
                <h2 className="text-lg font-medium">Top Artists (Drag to reorder)</h2>
                <div className="flex items-center gap-2">
                  <button onClick={resetOrder} disabled={orderSaving} className="text-xs px-2 py-1 rounded border border-white/20 hover:bg-white/10">Reset</button>
                  <button onClick={saveOrder} disabled={orderSaving} className="text-xs px-2 py-1 rounded bg-white/10 border border-white/20">{orderSaving? 'Saving…':'Save Order'}</button>
                </div>
              </div>
              <ul className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {topArtists.map((name, idx)=> {
                  const key = String(name||'').toLowerCase();
                  const shares = artistInfoByName?.[key]?.sourceShares || null;
                  const sp = Number(shares?.spotify||0)||0; const yt = Number(shares?.youtube||0)||0; const total = sp+yt;
                  const spPct = total>0? Math.round((sp/total)*100): null; const ytPct = total>0? (100-spPct): null;
                  const genres = Array.isArray(tasteHints?.artistGenresByName?.[key])? tasteHints.artistGenresByName[key]: [];
                  const parts = [];
                  if (total>0) parts.push(`Sources: Spotify ${spPct}% (${sp}) • YouTube ${ytPct}% (${yt})`);
                  if (genres.length) parts.push(`Genres: ${genres.join(', ')}`);
                  const title = parts.join(' \n ');
                  return (
                    <li key={name+idx} draggable onDragStart={onDragStart('artist', idx)} onDragOver={onDragOver} onDrop={onDrop('artist', idx)} className="bg-white/5 border border-white/10 rounded-md p-2 flex items-center justify-between" title={title}>
                      <span className="text-sm text-white/80">{name}</span>
                      <span className="text-[10px] opacity-60">#{idx+1}</span>
                    </li>
                  );
                })}
              </ul>
            </section>

            {/* Reorder Top Tracks */}
            <section className="mt-4">
              <div className="flex items-center justify-between mb-2"><h2 className="text-lg font-medium">Top Tracks (Drag to reorder)</h2></div>
              <ul className="space-y-2">
                {topTracks.map((t, idx)=> (
                  <li key={(t.id||t.name)+idx} draggable onDragStart={onDragStart('track', idx)} onDragOver={onDragOver} onDrop={onDrop('track', idx)} className="bg-white/5 border border-white/10 rounded-md p-2">
                    <div className="flex items-center justify-between text-sm">
                      <span className="text-white/80">{t.name} <span className="text-white/50">— {t.artist}</span></span>
                      <span className="text-[10px] opacity-60">#{idx+1}</span>
                    </div>
                  </li>
                ))}
              </ul>
            </section>

            {/* Real lists: Artists & Recent Tracks */}
            <section className="mt-6">
              <h2 className="text-lg font-medium mb-2">Recently Liked</h2>
              <div className="text-[11px] text-white/50 mb-1">Includes Spotify recent plays and YouTube Likes/selected playlists. Timestamps reflect when the play/like was recorded by the source.</div>
              {recentTracks.length===0 ? (
                <div className="text-sm text-white/50">No recent play data.</div>
              ) : (
                <ul className="space-y-1">
                  {recentTracks.map((t,idx)=> (
                    <li key={(t.when||'')+(t.id||t.name)} className="text-sm flex items-center justify-between bg-white/5 border border-white/10 rounded-md px-2 py-1">
                      <span className="truncate">
                        {t.name} <span className="opacity-60">— {t.artist}</span>
                        {t.source && (
                          <span className={`ml-2 text-[10px] px-1.5 py-0.5 rounded border ${t.source==='youtube'? 'bg-red-500/20 border-red-400/30 text-red-200':'bg-green-500/20 border-green-400/30 text-green-200'}`}>{t.source==='youtube'?'YouTube':'Spotify'}</span>
                        )}
                      </span>
                      <span className="opacity-40 text-[10px]">{t.when? new Date(t.when).toLocaleDateString(): ''}</span>
                    </li>
                  ))}
                </ul>
              )}
            </section>
            {/* Baseline + Weekly Boosts UI */}
            <section className="mt-6">
              <h2 className="text-lg font-medium mb-2">Weekly Boosts</h2>
              <div className="text-sm text-white/70 mb-3">Weighted baseline; boosts reflect your last 7 days of listening.</div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {(profile.topGenres || []).slice(0, 5).map((g, idx) => (
                  <div key={idx} className="bg-white/5 border border-white/10 rounded-xl p-3">
                    <div className="flex justify-between text-sm">
                      <span className="text-white/80">{g.genre}</span>
                      <span className="text-white/60">Weight: {Math.round(g.percentage)}%</span>
                    </div>
                    <div className="mt-2 flex items-center gap-2">
                      <span className="text-cyan-300 text-xs">Manual</span>
                      <input
                        className="w-full"
                        type="range"
                        min="0"
                        max="100"
                        value={Number(genreOverrides[toKey(g.genre)] ?? 50)}
                        onChange={(e) => setOverride(g.genre, e.target.value)}
                      />
                      <span className="text-white/70 text-xs">{Number(genreOverrides[toKey(g.genre)] ?? 50)}%</span>
                    </div>
                  </div>
                ))}
              </div>
            </section>
            {/* Sound Characteristics moved to top */}

            {/* Vibe Preferences with 'Any' semantics */}
            <section className="mt-6">
              <h2 className="text-lg font-medium mb-2">Vibe Preferences</h2>
              <div className="text-sm text-white/70 mb-3">Select any that apply; leaving a group empty means Any.</div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="bg-white/5 border border-white/10 rounded-xl p-3">
                  <div className="font-medium mb-2">Venue</div>
                  {['edm_club','warehouse','theatre','festival'].map((v) => (
                    <label key={v} className="flex items-center gap-2 text-sm text-white/80">
                      <input type="checkbox" checked={vibePrefs.venue.includes(v)} onChange={()=>toggleVibe('venue', v)} /> {v}
                    </label>
                  ))}
                </div>
                <div className="bg-white/5 border border-white/10 rounded-xl p-3">
                  <div className="font-medium mb-2">Event Type</div>
                  {['club_night','live_set','dj_set','day_party'].map((v) => (
                    <label key={v} className="flex items-center gap-2 text-sm text-white/80">
                      <input type="checkbox" checked={vibePrefs.eventType.includes(v)} onChange={()=>toggleVibe('eventType', v)} /> {v}
                    </label>
                  ))}
                </div>
              </div>
            </section>

            <div className="mt-6 flex justify-end">
              <button
                onClick={saveAll}
                disabled={saving}
                className={`px-4 py-2 rounded-md border ${saving ? 'opacity-60' : 'hover:bg-white/10'} border-white/20 text-white`}
              >
                {saving ? 'Saving…' : 'Save Preferences'}
              </button>
            </div>
          </>
        )}
      </main>
    </div>
  );
}

// Enforce authentication at SSR to avoid any client-side flash of stats
export async function getServerSideProps(ctx){
  const session = await getServerSession(ctx.req, ctx.res, authOptions);
  if(!session){
    const cb = encodeURIComponent('/users/music-taste');
  return { redirect: { destination: `/?callbackUrl=${cb}`, permanent:false } };
  }
  return { props: {} };
}
