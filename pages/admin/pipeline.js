import React, { useEffect, useState } from 'react';
import { getServerSession } from 'next-auth/next';
import { authOptions } from '../api/auth/[...nextauth]';
import { isAdmin } from '../../lib/admin';
import AdminTabs from '../../components/AdminTabs';

// Main pipeline admin component
export async function getServerSideProps(ctx) {
  const session = await getServerSession(ctx.req, ctx.res, authOptions);
  if (!session) return { redirect: { destination: '/api/auth/signin', permanent: false } };
  const ok = await isAdmin(session);
  if (!ok) return { notFound: true };
  return { props: {} };
}

function RuntimeEdmtrainToggle() {
  const [loading,setLoading]=useState(true);
  const [enabled,setEnabled]=useState(true);
  const [source,setSource]=useState('env');
  const [saving,setSaving]=useState(false);
  const [error,setError]=useState(null);
  const load= async()=>{
    try { setLoading(true); const r=await fetch('/api/admin/edmtrain-toggle'); if(r.ok){ const j=await r.json(); setEnabled(!!j.enabled); setSource(j.source||'env'); } }
    catch(e){ setError(e.message);} finally { setLoading(false);} };
  useEffect(()=>{ load(); },[]);
  const toggle= async()=>{ try { setSaving(true); const r=await fetch('/api/admin/edmtrain-toggle',{method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({ enabled: !enabled })}); const j=await r.json(); if(!r.ok||!j.ok) throw new Error(j.error||'toggle failed'); setEnabled(j.enabled); setSource('db'); } catch(e){ setError(e.message);} finally { setSaving(false);} };
  return <div className="flex items-center gap-2 mt-2 p-2 rounded-md" style={{background:'#0f1420',border:'1px solid rgba(255,0,204,0.25)'}}>
    <div className="text-xs" style={{color:'#E6E6E6'}}>EDMtrain Ingestion: <span style={{color:enabled?'#00ffaa':'#ff4d67'}}>{enabled? 'ENABLED':'DISABLED'}</span> <span className="opacity-60">[{source}]</span></div>
    <button disabled={loading||saving} onClick={toggle} className="px-2 py-1 rounded text-xs" style={{background: enabled? '#ff4d67':'#00ffaa', color:'#101522', fontWeight:600}}>{saving? 'Saving…': (enabled? 'Disable':'Enable')}</button>
    {error && <div className="text-[10px] text-red-400">{error}</div>}
  </div>;
}

// --- Visualization helpers ---
function Bar({ pct, color = '#00FFFF' }) {
  const width = Math.max(0, Math.min(100, Number(pct) || 0));
  return (
    <div style={{ background:'#101522', border:'1px solid rgba(0,255,255,0.2)', borderRadius:6, height:10, width:'100%', position:'relative' }}>
      <div style={{ position:'absolute', top:0, left:0, height:'100%', width:`${width}%`, background:color, borderRadius:6, opacity:0.7 }} />
    </div>
  );

}


// Top-level small compare component used inside URL/Title Checker results
function CompareBlock({ baseUrl, baseTitle, baseCity }){
  const [artists, setArtists] = React.useState('');
  const [genres, setGenres] = React.useState('');
  const [provider, setProvider] = React.useState('');
  const [venueName, setVenueName] = React.useState('');
  const [text, setText] = React.useState('');
  const [daysUntil, setDaysUntil] = React.useState('');
  const [res, setRes] = React.useState(null);
  const [busy, setBusy] = React.useState(false);

  const run = async () => {
    setBusy(true);
    setRes(null);
    try {
      const overrides = {
        artists: artists ? artists.split(',').map(s=>s.trim()).filter(Boolean) : undefined,
        normalizedGenres: genres ? genres.split(',').map(s=>s.trim()).filter(Boolean) : undefined,
        provider: provider || undefined,
        venueName: venueName || undefined,
        text: text || undefined,
        daysUntil: daysUntil !== '' ? Number(daysUntil) : undefined,
      };
      const q = new URLSearchParams();
      if (baseUrl) q.set('url', baseUrl);
      if (baseTitle) q.set('title', baseTitle);
      if (baseCity) q.set('city', baseCity);
      const r = await fetch(`/api/qa/compare?${q.toString()}`, { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify(overrides) });
      const j = await r.json();
  setRes(j);
  try { window.dispatchEvent(new CustomEvent('simulated-profile-updated', { detail: { at: Date.now() } })); } catch {}
    } catch (e) {
      setRes({ error: e.message });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mt-2 p-2 rounded" style={{background:'#0f1420',border:'1px solid rgba(0,255,255,0.15)'}}>
      <div className="text-[11px] mb-2" style={{color:'#8B93A6'}}>
        Diagnostic only: not personalized. Stored = DB fields, Derived = current ingest classification, What‑If = local overrides.
      </div>
      <div className="grid grid-cols-1 md:grid-cols-6 gap-2">
        <input value={artists} onChange={e=>setArtists(e.target.value)} placeholder="Artists (comma-separated)" className="px-2 py-1 rounded text-xs" style={{background:'#101522',color:'#E6E6E6',border:'1px solid rgba(0,255,255,0.2)'}} />
        <input value={genres} onChange={e=>setGenres(e.target.value)} placeholder="Genres (comma-separated)" className="px-2 py-1 rounded text-xs" style={{background:'#101522',color:'#E6E6E6',border:'1px solid rgba(0,255,255,0.2)'}} />
        <select value={provider} onChange={e=>setProvider(e.target.value)} className="px-2 py-1 rounded text-xs" style={{background:'#101522',color:'#E6E6E6',border:'1px solid rgba(0,255,255,0.2)'}}>
          <option value="">Provider…</option>
          <option value="ticketmaster">ticketmaster</option>
          <option value="ticketweb">ticketweb</option>
          <option value="edmtrain">edmtrain</option>
          <option value="residentadvisor">residentadvisor</option>
          <option value="ra.co">ra.co</option>
        </select>
        <input value={venueName} onChange={e=>setVenueName(e.target.value)} placeholder="Venue name" className="px-2 py-1 rounded text-xs" style={{background:'#101522',color:'#E6E6E6',border:'1px solid rgba(0,255,255,0.2)'}} />
        <input value={text} onChange={e=>setText(e.target.value)} placeholder="Extra text hints" className="px-2 py-1 rounded text-xs" style={{background:'#101522',color:'#E6E6E6',border:'1px solid rgba(0,255,255,0.2)'}} />
        <input value={daysUntil} onChange={e=>{ const v=e.target.value; if (v===''||/^\d{0,3}$/.test(v)) setDaysUntil(v); }} placeholder="Days until event" inputMode="numeric" className="px-2 py-1 rounded text-xs" style={{background:'#101522',color:'#E6E6E6',border:'1px solid rgba(0,255,255,0.2)'}} />
      </div>
      <div className="mt-2 flex items-center gap-2">
        <button onClick={run} disabled={busy} className="px-3 py-1 rounded text-xs" style={{background:'#0f1420',color:'#DADADA',border:'1px solid rgba(0,255,255,0.25)'}}>{busy ? 'Running…' : 'Run Compare'}</button>
        {res?.error && <div className="text-xs" style={{color:'#d39292'}}>{res.error}</div>}
      </div>
      {res && res.results && res.results[0] && (
        <div className="mt-2 overflow-auto">
          <table className="text-xs" style={{width:'100%',color:'#C9D1D9'}}>
            <thead>
              <tr style={{color:'#9CA3AF'}}><th align="left">Aspect</th><th align="left">Stored (DB)</th><th align="left">Derived (Feed)</th><th align="left">What‑If (Overrides)</th></tr>
            </thead>
            <tbody>
              <tr><td>Score</td><td>{res.results[0].stored.score}</td><td>{res.results[0].feed.score}</td><td>{res.results[0].whatIf.score} (Δ {res.results[0].whatIf.score - res.results[0].feed.score})</td></tr>
              <tr><td>Genres</td><td>{(res.results[0].stored.normalizedGenres||[]).join(', ')||'—'}</td><td>{(res.results[0].feed.normalizedGenres||[]).join(', ')||'—'}</td><td>{(res.results[0].whatIf.normalizedGenres||[]).join(', ')||'—'}</td></tr>
              <tr><td>Artists</td><td>{(res.results[0].stored.artists||[]).map(a=>a.name||a).join(', ')||'—'}</td><td>{(res.results[0].feed.artists||[]).map(a=>a.name||a).join(', ')||'—'}</td><td>{(res.results[0].whatIf.artists||[]).map(a=>a.name||a).join(', ')||'—'}</td></tr>
            </tbody>
          </table>
          {/* Removed triple breakdown grid to reduce clutter */}
        </div>
      )}
    </div>
  );
}


function Chip({ label, onRemove }){
  return (
    <span className="inline-flex items-center px-2 py-0.5 mr-1 mb-1 rounded text-[11px]" style={{background:'#122035',border:'1px solid rgba(0,255,255,0.2)',color:'#BBD0E8'}}>
      {label}
      <button onClick={onRemove} className="ml-1" aria-label={`Remove ${label}`} style={{color:'#8FBFE8'}}>×</button>
    </span>
  );
}

function ChipMulti({ value, setValue, placeholder, searchUrl, labelKey='name', max=5 }){
  const [q, setQ] = React.useState('');
  const [opts, setOpts] = React.useState([]);
  const [open, setOpen] = React.useState(false);
  React.useEffect(() => {
    let ac = new AbortController();
    const run = async () => {
      const t = q.trim();
      if (!t) { setOpts([]); return; }
      try {
        const r = await fetch(`${searchUrl}?q=${encodeURIComponent(t)}`, { signal: ac.signal });
        const j = await r.json();
        const items = Array.isArray(j?.results) ? j.results : (Array.isArray(j) ? j : []);
        setOpts(items.slice(0,8));
        setOpen(true);
      } catch {}
    };
    run();
    return () => ac.abort();
  }, [q, searchUrl]);
  const add = (item) => {
    if (value.length >= max) return;
    const key = typeof item === 'string' ? item : (item[labelKey] || item.name || item.id);
    const s = String(key||'').trim(); if (!s) return;
    if (!value.some(v => String(v).toLowerCase() === s.toLowerCase())) setValue([...value, s]);
    setQ(''); setOpen(false); setOpts([]);
  };
  const onKeyDown = (e) => {
    if (e.key === 'Enter' && q.trim()) { e.preventDefault(); add(q.trim()); }
    if (e.key === 'Backspace' && !q && value.length) setValue(value.slice(0,-1));
  };
  return (
    <div>
      <div className="flex flex-wrap">
        {value.map((v,idx)=>(<Chip key={`${v}-${idx}`} label={v} onRemove={()=>setValue(value.filter((_,i)=>i!==idx))} />))}
        <input value={q} onChange={e=>setQ(e.target.value)} onKeyDown={onKeyDown} placeholder={placeholder}
          className="px-2 py-1 rounded text-xs flex-1 min-w-[140px]"
          style={{background:'#101522',color:'#E6E6E6',border:'1px solid rgba(0,255,255,0.2)'}} />
      </div>
      {open && opts.length>0 && (
        <div className="mt-1 p-1 rounded shadow" style={{background:'#0c0f1a',border:'1px solid rgba(0,255,255,0.15)'}}>
          {opts.map((o,i)=>{
            const label = typeof o === 'string' ? o : (o[labelKey] || o.name || o.id);
            return (<div key={i} className="px-2 py-1 cursor-pointer hover:bg-[#122035]" onClick={()=>add(o)}>{label}</div>);
          })}
        </div>
      )}
    </div>
  );
}

function SimulatedUserForm({ baseUrl, baseTitle, baseCity }){
  const [userArtists, setUserArtists] = React.useState([]);
  const [userGenres, setUserGenres] = React.useState([]);
  const [recentGenreUps, setRecentGenreUps] = React.useState([]);
  const [energy, setEnergy] = React.useState('');
  const [danceability, setDanceability] = React.useState('');
  const [valence, setValence] = React.useState('');
  const [venueTypes, setVenueTypes] = React.useState('');
  const [res, setRes] = React.useState(null);
  const [busy, setBusy] = React.useState(false);
  const [useDefaults, setUseDefaults] = React.useState(true);

  const buildOverrides = React.useCallback(() => ({
    userArtists: userArtists.length ? userArtists : undefined,
    userGenres: userGenres.length ? userGenres : undefined,
    recentGenreUps: recentGenreUps.length ? recentGenreUps : undefined,
    userRecentGenreUps: recentGenreUps.length ? recentGenreUps : undefined,
    userAudioProfile: (energy!==''||danceability!==''||valence!=='') ? {
      energy: energy===''? undefined : Number(energy),
      danceability: danceability===''? undefined : Number(danceability),
      valence: valence===''? undefined : Number(valence)
    } : undefined,
    userVenueTypes: venueTypes ? venueTypes.split(',').map(s=>s.trim()).filter(Boolean) : undefined
  }), [userArtists, userGenres, recentGenreUps, energy, danceability, valence, venueTypes]);

  const persistOverrides = React.useCallback((ovr) => {
    try {
      localStorage.setItem('simulated-profile-overrides', JSON.stringify(ovr||{}));
    } catch {}
  }, []);

  React.useEffect(() => {
    let ac = new AbortController();
    const load = async () => {
      try {
        const r = await fetch('/api/user/cached-dashboard-data', { signal: ac.signal });
        const j = await r.json();
        // New cached dashboard shape: genres under genreProfile.topGenres, artists under artistProfile, audio under soundCharacteristics
        const tg = Array.isArray(j?.genreProfile?.topGenres)
          ? j.genreProfile.topGenres.slice(0,5).map(g => g.genre || g.name || g)
          : [];
        const ta = Array.isArray(j?.weightedArtists) && j.weightedArtists.length
          ? j.weightedArtists.slice(0,5).map(a => a?.name || a)
          : (Array.isArray(j?.artistProfile)
            ? j.artistProfile.slice(0,5).map(a => a?.name || a)
            : []);
        const ap = (j && j.soundCharacteristics) ? j.soundCharacteristics : null;
        if (useDefaults) {
          if (tg.length) setUserGenres(tg);
          if (ta.length) setUserArtists(ta);
          // Derive recent genre ups from weekly deltas cache if available; otherwise seed from top genres
          try {
            let ups = [];
            if (j && j.weeklyDeltas && j.weeklyDeltas.genres) {
              ups = Object.entries(j.weeklyDeltas.genres)
                .filter(([_,v]) => v && typeof v.change === 'number' && v.change > 0)
                .sort((a,b) => Math.abs(b[1].change) - Math.abs(a[1].change))
                .slice(0,5)
                .map(([g]) => g);
            }
            if (!ups.length && tg.length) ups = tg.slice(0,2);
            if (ups.length) setRecentGenreUps(ups);
          } catch {}
          if (ap) {
            if (typeof ap.energy==='number') setEnergy(String(Math.round((ap.energy > 1 ? ap.energy : ap.energy*100))));
            if (typeof ap.danceability==='number') setDanceability(String(Math.round((ap.danceability > 1 ? ap.danceability : ap.danceability*100))));
            if (typeof ap.valence==='number') setValence(String(Math.round((ap.valence > 1 ? ap.valence : ap.valence*100))));
          }
          // Auto-apply prefill so Match panel reflects user profile immediately
          setTimeout(() => {
            try {
              const ovr = {
                userArtists: (ta && ta.length) ? ta : undefined,
                userGenres: (tg && tg.length) ? tg : undefined,
                recentGenreUps: (Array.isArray(recentGenreUps) && recentGenreUps.length) ? recentGenreUps : undefined,
                userAudioProfile: ap ? {
                  energy: typeof ap.energy==='number' ? (ap.energy > 1 ? ap.energy : Math.round(ap.energy*100)) : undefined,
                  danceability: typeof ap.danceability==='number' ? (ap.danceability > 1 ? ap.danceability : Math.round(ap.danceability*100)) : undefined,
                  valence: typeof ap.valence==='number' ? (ap.valence > 1 ? ap.valence : Math.round(ap.valence*100)) : undefined
                } : undefined
              };
              persistOverrides(ovr);
              try { window.dispatchEvent(new CustomEvent('simulated-profile-updated', { detail: { at: Date.now() } })); } catch {}
            } catch {}
          }, 0);
        }
      } catch {}
    };
    load();
    return () => ac.abort();
  }, [useDefaults]);

  const run = async () => {
    setBusy(true); setRes(null);
    try {
      const overrides = buildOverrides();
      persistOverrides(overrides);
      const q = new URLSearchParams();
      if (baseUrl) q.set('url', baseUrl);
      if (baseTitle) q.set('title', baseTitle);
      if (baseCity) q.set('city', baseCity);
      const r = await fetch(`/api/qa/compare?${q.toString()}`, { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify(overrides) });
      const j = await r.json();
      setRes(j);
      // Notify match view to refresh with updated simulated profile
      try { window.dispatchEvent(new CustomEvent('simulated-profile-updated', { detail: { at: Date.now() } })); } catch {}
    } catch (e) { setRes({ error: e.message }); }
    finally { setBusy(false); }
  };

  return (
    <div className="space-y-2">
      <div className="flex items-center gap-2 text-[11px]" style={{color:'#8B93A6'}}>
        <input id="useDefaults" type="checkbox" checked={useDefaults} onChange={e=>setUseDefaults(e.target.checked)} />
        <label htmlFor="useDefaults">Pre-fill from my profile</label>
      </div>
      <ChipMulti value={userArtists} setValue={setUserArtists} placeholder="Add artist (type to search)" searchUrl="/api/search/artists" labelKey="name" />
      <ChipMulti value={userGenres} setValue={setUserGenres} placeholder="Add genre (type to search)" searchUrl="/api/search/genres" labelKey="name" />
      <div>
        <div className="text-xs mb-1" style={{color:'#9CA3AF'}}>Recent genre ups (7d)</div>
        <ChipMulti value={recentGenreUps} setValue={setRecentGenreUps} placeholder="Add recent genre (type to search)" searchUrl="/api/search/genres" labelKey="name" />
      </div>
      <div className="grid grid-cols-3 gap-2">
        <input value={energy} onChange={e=>{ const v=e.target.value; if (v===''||/^\d{0,3}$/.test(v)) setEnergy(v); }} placeholder="Energy (0-100)" className="px-2 py-1 rounded text-xs" style={{background:'#101522',color:'#E6E6E6',border:'1px solid rgba(0,255,255,0.2)'}} />
        <input value={danceability} onChange={e=>{ const v=e.target.value; if (v===''||/^\d{0,3}$/.test(v)) setDanceability(v); }} placeholder="Danceability (0-100)" className="px-2 py-1 rounded text-xs" style={{background:'#101522',color:'#E6E6E6',border:'1px solid rgba(0,255,255,0.2)'}} />
        <input value={valence} onChange={e=>{ const v=e.target.value; if (v===''||/^\d{0,3}$/.test(v)) setValence(v); }} placeholder="Valence (0-100)" className="px-2 py-1 rounded text-xs" style={{background:'#101522',color:'#E6E6E6',border:'1px solid rgba(0,255,255,0.2)'}} />
      </div>
      <input value={venueTypes} onChange={e=>setVenueTypes(e.target.value)} placeholder="Preferred venue types (comma sep)" className="px-2 py-1 rounded text-xs w-full" style={{background:'#101522',color:'#E6E6E6',border:'1px solid rgba(0,255,255,0.2)'}} />
      <div className="flex items-center gap-2">
        <button onClick={run} disabled={busy} className="px-3 py-1 rounded text-xs" style={{background:'#0f1420',color:'#DADADA',border:'1px solid rgba(0,255,255,0.25)'}}>{busy ? 'Update Profile…' : 'Update Profile'}</button>
  <button onClick={()=>{ setUserArtists([]); setUserGenres([]); setRecentGenreUps([]); setEnergy(''); setDanceability(''); setValence(''); setVenueTypes(''); }} className="px-3 py-1 rounded text-xs" style={{background:'#0f1420',color:'#9CA3AF',border:'1px solid rgba(0,255,255,0.15)'}}>Clear</button>
      </div>
      {res?.error && <div className="text-xs" style={{color:'#d39292'}}>{res.error}</div>}
    </div>
  );
}

function SimulatedMatchView({ baseUrl, baseTitle, baseCity }){
  const [last, setLast] = React.useState(null);
  const refresh = async () => {
    try {
      const q = new URLSearchParams();
      if (baseUrl) q.set('url', baseUrl);
      if (baseTitle) q.set('title', baseTitle);
      if (baseCity) q.set('city', baseCity);
      // If simulated overrides are present, POST them so scoring uses user profile
      let overrides = null;
      try { const raw = localStorage.getItem('simulated-profile-overrides'); overrides = raw ? JSON.parse(raw) : null; } catch {}
      const hasOverrides = overrides && Object.values(overrides).some(v => (Array.isArray(v) ? v.length>0 : (v && typeof v==='object' ? Object.keys(v).length>0 : !!v)));
      const r = hasOverrides
        ? await fetch(`/api/qa/compare?${q.toString()}`, { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify(overrides) })
        : await fetch(`/api/qa/compare?${q.toString()}`);
      const j = await r.json();
      setLast(j);
    } catch {}
  };
  React.useEffect(() => { refresh(); }, [baseUrl, baseTitle, baseCity]);
  React.useEffect(() => {
    const h = () => refresh();
    window.addEventListener('simulated-profile-updated', h);
    return () => window.removeEventListener('simulated-profile-updated', h);
  }, []);
  const row = last && last.results && last.results[0];
  if (!row) return <div className="text-[12px]" style={{color:'#9CA3AF'}}>—</div>;
  const base = Number(row?.match?.base ?? NaN);
  const recency = Number(row?.match?.recencyBoost ?? NaN);
  const shown = Number(row?.match?.score ?? NaN);
  const sum = (Number.isFinite(base) ? base : 0) + (Number.isFinite(recency) ? recency : 0);
  const mismatch = Number.isFinite(shown) && Math.abs((sum) - shown) > 0.5;

  // Derive correlated and unused elements for clarity
  const eventGenres = Array.isArray(row?.event?.normalizedGenres) ? row.event.normalizedGenres : [];
  const eventArtists = Array.isArray(row?.event?.artists) ? row.event.artists : [];
  const eventArtistNames = eventArtists.map(a => (a && typeof a === 'object' ? (a.name || a.id || '') : String(a))).filter(Boolean);
  const eventAudio = (row?.event?.audioProfile && typeof row.event.audioProfile === 'object') ? row.event.audioProfile : null;
  const userGenres = Array.isArray(row?.user?.preferredGenres) ? row.user.preferredGenres : [];
  const userTopArtists = Array.isArray(row?.user?.topArtists) ? row.user.topArtists : [];
  const userArtistNames = userTopArtists.map(a => (a && typeof a === 'object' ? (a.name || a.id || '') : String(a))).filter(Boolean);
  const userVenueTypes = Array.isArray(row?.user?.preferredVenueTypes) ? row.user.preferredVenueTypes : [];
  const eventVenueType = row?.event?.classification?.venueType || null;

  const norm = s => String(s||'').trim().toLowerCase();
  const uniq = arr => Array.from(new Set(arr));

  const matchedGenres = uniq(eventGenres).filter(g => userGenres.map(norm).includes(norm(g)));
  const unmatchedUserGenres = uniq(userGenres).filter(g => !matchedGenres.map(norm).includes(norm(g)));

  const matchedArtists = uniq(eventArtistNames).filter(nm => userArtistNames.map(norm).some(u => u === norm(nm) || norm(nm).includes(u) || u.includes(norm(nm))));
  const unmatchedUserArtists = uniq(userArtistNames).filter(u => !matchedArtists.map(norm).some(m => m === norm(u) || norm(u).includes(m) || m.includes(norm(u))));

  const venueMatched = eventVenueType && userVenueTypes.some(v => norm(v) === norm(eventVenueType));
  const unmatchedUserVenueTypes = userVenueTypes.filter(v => !eventVenueType || norm(v) !== norm(eventVenueType));

  const breakdown = Array.isArray(row?.match?.breakdown) ? row.match.breakdown : [];
  const hardCap = row?.match?.hardCap;
  const sortedBreakdown = breakdown.slice().sort((a,b)=> Math.abs(b?.[1]||0) - Math.abs(a?.[1]||0));

  return (
    <div className="text-[12px]" style={{color:'#9CA3AF'}}>
      <div>Match Score: {row.match?.score ?? '—'}</div>
      <div className="mt-1">Event Score: {row.match?.eventScore ?? '—'} • User Profile Score: {row.match?.userScore ?? '—'}</div>
      <div className="mt-1">Base Match: {Number.isFinite(base) ? base : '—'} • Recency Boost: {Number.isFinite(recency) ? recency : '—'} {mismatch ? (<span className="ml-1" style={{color:'#FFB800'}}>(sum {sum} ≠ shown {shown})</span>) : null}</div>

      <div className="mt-2 grid grid-cols-1 gap-1">
        <div>
          <div className="font-semibold" style={{color:'#E6E6E6'}}>Correlated</div>
          <div className="mt-0.5">
            Genres: {matchedGenres.length ? matchedGenres.join(', ') : '—'}
          </div>
          <div className="mt-0.5">
            Artists: {matchedArtists.length ? matchedArtists.join(', ') : '—'}
          </div>
          {eventArtistNames.length ? (
            <div className="mt-0.5" style={{color:'#8B93A6'}}>
              Lineup: {eventArtists.map(a=>{
                const nm = (a && typeof a==='object') ? (a.name || a.id || '') : String(a);
                const hl = a && typeof a==='object' && a.headliner ? ' (headliner)' : '';
                return nm ? `${nm}${hl}` : null;
              }).filter(Boolean).join(', ')}
            </div>
          ) : null}
          <div className="mt-0.5">
            Venue: {eventVenueType ? `${eventVenueType}${venueMatched ? ' (matched)' : ''}` : '—'}
          </div>
          <div className="mt-0.5">
            Audio: {eventAudio ? `energy ${Math.round((eventAudio.energy??0)*100)} • dance ${Math.round((eventAudio.danceability??0)*100)} • valence ${Math.round((eventAudio.valence??0)*100)}${eventAudio.acousticness!=null?` • acoustic ${Math.round((eventAudio.acousticness)*100)}`:''}` : 'not enriched'}
          </div>
        </div>
        <div className="mt-2">
          <div className="font-semibold" style={{color:'#E6E6E6'}}>Unused (user)</div>
          <div className="mt-0.5">Genres: {unmatchedUserGenres.length ? unmatchedUserGenres.join(', ') : '—'}</div>
          <div className="mt-0.5">Artists: {unmatchedUserArtists.length ? unmatchedUserArtists.join(', ') : '—'}</div>
          <div className="mt-0.5">Venue types: {unmatchedUserVenueTypes.length ? unmatchedUserVenueTypes.join(', ') : '—'}</div>
        </div>
      </div>

      <details className="mt-2">
        <summary className="cursor-pointer" style={{color:'#00d1ff'}}>Contributing Factors</summary>
        <div className="mt-1">
          {sortedBreakdown.map((b,idx)=>(<div key={idx}>{b[0]}: {b[1]}</div>))}
          {hardCap ? <div className="mt-1">Hard Cap: {hardCap}</div> : null}
        </div>
      </details>
    </div>
  );
}

export default function PipelineHealth() {
  const [data, setData] = useState(null);
  const [worker, setWorker] = useState(null);
  const [err, setErr] = useState(null);
  const [workerErr, setWorkerErr] = useState(null);
  const [loading, setLoading] = useState(true);
  const [refreshedAt, setRefreshedAt] = useState(null);
  const [busy, setBusy] = useState(false);
  const [actionMsg, setActionMsg] = useState('');
  const [version, setVersion] = useState(null);
  const [lookupUrl, setLookupUrl] = useState('');
  const [lookupTitle, setLookupTitle] = useState('');
  const [lookupCity, setLookupCity] = useState('Toronto');
  const [lookupResults, setLookupResults] = useState(null);
  const [lookupLoading, setLookupLoading] = useState(false);
  const [lookupErr, setLookupErr] = useState(null);
  const [cityDetailOpen, setCityDetailOpen] = useState(false);
  const [cityProgress, setCityProgress] = useState(null);
  const [throttleBusy, setThrottleBusy] = useState(false);
  const [edmBusy, setEdmBusy] = useState(false);
  const [edmMsg, setEdmMsg] = useState('');
  const [cityMsgs, setCityMsgs] = useState({});

  // Reusable per-source busy/message map
  const [sourceBusy, setSourceBusy] = useState({});
  const [sourceMsg, setSourceMsg] = useState({});

  const [autoMsg, setAutoMsg] = useState('');
  const [autoBusy, setAutoBusy] = useState(false);

  // Shared Auto-Enrich trigger (used in overview + per-source panels)
  const runAutoEnrich = async () => {
    try {
      setAutoBusy(true);
      setAutoMsg('');
      const r = await fetch('/api/admin/auto-enrich', { method: 'POST' });
      const j = await r.json();
      if (!r.ok || !j.ok) throw new Error(j.error || 'Auto-enrich failed');
      const genres = Array.isArray(j?.summary?.invoked?.genres) ? j.summary.invoked.genres : [];
      const genreList = genres.length ? genres.join(',') : '—';
      const audioRan = j?.summary?.invoked?.audio ? 'yes' : 'no';
      setAutoMsg(`Auto-enrich ran • genres: ${genreList} • audio: ${audioRan}`);
      await loadData();
    } catch (e) {
      setAutoMsg(`Error: ${e.message}`);
    } finally {
      setAutoBusy(false);
    }
  };

  async function runLookup(e){
    e && e.preventDefault();
    if (!lookupUrl && !lookupTitle) { setLookupErr('Enter URL or title'); return; }
    setLookupErr(null); setLookupLoading(true); setLookupResults(null);
    try {
      const params = new URLSearchParams();
      if (lookupUrl) params.set('url', lookupUrl.trim());
      if (lookupTitle) params.set('title', lookupTitle.trim());
      if (lookupCity) params.set('city', lookupCity.trim());
      params.set('limit','8');
      const r = await fetch(`/api/events/qa-lookup?${params.toString()}`);
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || 'Lookup failed');
      setLookupResults(j);
    } catch (e) {
      setLookupErr(e.message);
    } finally { setLookupLoading(false); }
  }

  function summarizeClassification(c) {
    if (!c || typeof c !== 'object') return '—';
    const parts = [];
    if (typeof c.isEDM === 'boolean') parts.push(c.isEDM ? 'EDM' : 'Not EDM');
    if (c.venueType && c.venueType !== 'unknown') parts.push(c.venueType);
    const g = (Array.isArray(c.displayGenres) && c.displayGenres.length)
      ? c.displayGenres
      : (Array.isArray(c.normalizedGenres) && c.normalizedGenres.length)
        ? c.normalizedGenres
        : (Array.isArray(c.genres) ? c.genres : []);
    if (g.length) parts.push(g.filter(x=>String(x).toLowerCase()!=='edm').slice(0,3).join('/'));
    if (c.provider) parts.push(c.provider);
    return parts.join(' • ') || '—';
  }

  function formatAgo(ts) {
    if (!ts) return '—';
    const t = (typeof ts === 'string' || typeof ts === 'number') ? new Date(ts) : ts;
    const ms = Date.now() - (t?.getTime?.() || 0);
    if (!isFinite(ms) || ms < 0) return '—';
    const s = Math.floor(ms / 1000);
    if (s < 60) return `${s}s ago`;
    const m = Math.floor(s / 60);
    if (m < 60) return `${m}m ago`;
    const h = Math.floor(m / 60);
    if (h < 48) return `${h}h ago`;
    const d = Math.floor(h / 24);
    return `${d}d ago`;
  }

  function freshnessColor(kind) {
    switch (kind) {
      case 'fresh': return '#22c55e';
      case 'stale': return '#f59e0b';
      case 'dead': return '#ef4444';
      default: return '#9CA3AF';
    }
  }

  async function loadData(signal) {
    try {
      const [r1, r2, r3] = await Promise.all([
        fetch('/api/admin/pipeline-health', { signal }),
        fetch('/api/admin/worker-status', { signal }),
        fetch('/api/admin/city-progress', { signal })
      ]);
      const j1 = await r1.json();
      const j2 = await r2.json();
      const j3 = await r3.json();
      setData(j1); setErr(null); setRefreshedAt(new Date());
      setWorker(j2); setWorkerErr(null);
      setCityProgress(j3);
    } catch (e) {
      if (e.name !== 'AbortError') setErr(e.message);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    const ctrl = new AbortController();
    loadData(ctrl.signal);
    // Load version info with cache-bust
    (async () => {
      try {
        const r = await fetch(`/api/version?t=${Date.now()}`, { signal: ctrl.signal });
        const j = await r.json();
        setVersion(j);
      } catch {}
    })();
    const id = setInterval(() => loadData(ctrl.signal), 60000);
    return () => { ctrl.abort(); clearInterval(id); };
  }, []);

  // --- Derived ingestion KPIs (mapping efficiency, dup suppression ratio, events/min) ---
  const ingestionKPIs = (function(){
    try {
      const w = worker; if(!w || !Array.isArray(w.workers)) return null;
      const now = Date.now();
      return w.workers.map(ws=>{
        const totalUpserts = (ws.upsertsSaved||0)+(ws.upsertsUpdated||0);
        const raw = ws.rawSaved || 0;
        const efficiency = raw>0 ? totalUpserts / raw : null;
        const dupRatio = totalUpserts>0 ? (ws.duplicateKeyErrors||0)/ totalUpserts : null;
        // crude events/min since start
        const uptimeMin = ws.uptimeMinutes || (ws.updatedAt? ((now - new Date(ws.updatedAt).getTime())/60000): null);
        const eventsPerMin = (uptimeMin && uptimeMin>0) ? totalUpserts / uptimeMin : null;
        return { id: ws.id, efficiency, dupRatio, eventsPerMin, totalUpserts, raw, dup: ws.duplicateKeyErrors||0 };
      });
    } catch { return null; }
  })();

  function HealthBadge({ health }) {
    if (!health) return null;
    return (
      <span className="px-2 py-0.5 rounded text-xs font-medium" style={{ background: 'rgba(255,255,255,0.06)', border:'1px solid ${health.color}', color:health.color }}>
        <span style={{display:'inline-block',width:8,height:8,borderRadius:6,background:health.color,marginRight:6}} />
        {health.status}
      </span>
    );
  }

  function pct(n) { return Math.max(0, Math.min(100, Math.round(Number(n) || 0))); }

  // Lightweight classifier mirroring API logic for city-level hints
  function classifyError(msg) {
    const s = String(msg || '');
    if (/429|rate limit|Too Many Requests/i.test(s)) return { category: 'rate_limited', transient: true };
    if (/5\d{2}\b|ECONNRESET|ETIMEDOUT|timeout|network|ENOTFOUND|ECONNREFUSED|fetch failed/i.test(s)) return { category: 'network_or_5xx', transient: true };
    if (/403|401|unauthorized|forbidden|captcha|blocked|access denied/i.test(s)) return { category: 'auth_or_blocked', transient: false };
    if (/404|not found|no events/i.test(s)) return { category: 'not_found', transient: false };
    return { category: 'unknown', transient: false };
  }

  // Generic, reusable panel for a data source
  function SourcePanel({ s, globalRateLimit }) {
    if (!s) return null;
    const srcKey = (s.source || '').toLowerCase();
    const busy = !!sourceBusy[srcKey];
    const msg = sourceMsg[srcKey] || '';
    const mergedInfo = (data && data.mergedAwayBySource) ? data.mergedAwayBySource[srcKey] : null;

    // Fallbacks for rate limit diagnostics
    const prov = Array.isArray(globalRateLimit?.providers)
      ? globalRateLimit.providers.find(p => (p.key||'').toLowerCase() === srcKey || (p.name||'').toLowerCase() === srcKey)
      : null;
    const rl = s.rateLimit || { recentRateLimitedCount15m: prov?.count15 || 0, recentRateLimitedCount60m: prov?.count60 || 0, throttleRequest: s.throttleRequest || null };

    const cov = s.coverage || {};
    const totals = s.totals || {};

    async function throttle(source, factor, desiredLoopSleepMs, reason) {
      try {
        setSourceBusy(x=>({ ...x, [srcKey]: true }));
        setSourceMsg(x=>({ ...x, [srcKey]: '' }));
        const body = { source, factor, reason };
        if (typeof desiredLoopSleepMs === 'number') body.desiredLoopSleepMs = desiredLoopSleepMs;
        const r = await fetch('/api/admin/source-throttle', { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify(body) });
        const j = await r.json();
        if (!r.ok || !j.ok) throw new Error(j.error || 'Throttle failed');
        setSourceMsg(x=>({ ...x, [srcKey]: `Throttle ${factor === 1 ? 'reset' : `x${factor}`} requested` }));
        await loadData();
      } catch(e) { setSourceMsg(x=>({ ...x, [srcKey]: `Error: ${e.message}` })); }
      finally { setSourceBusy(x=>({ ...x, [srcKey]: false })); }
    }

    async function setAllocation(source, policy) {
      try {
        setSourceBusy(x=>({ ...x, [srcKey]: true }));
        setSourceMsg(x=>({ ...x, [srcKey]: '' }));
        const r = await fetch('/api/admin/source-allocation', { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ source, policy }) });
        const j = await r.json();
        if (!r.ok || !j.ok) throw new Error(j.error || 'Allocation update failed');
        setSourceMsg(x=>({ ...x, [srcKey]: `Allocation set: ${policy}` }));
        await loadData();
      } catch(e) { setSourceMsg(x=>({ ...x, [srcKey]: `Error: ${e.message}` })); }
      finally { setSourceBusy(x=>({ ...x, [srcKey]: false })); }
    }

    const gap = s.vibeGaps || null;

    // Derive a primary cause for low readiness
    let primaryGap = null;
    if (s?.vibeGaps) {
      const entries = Object.entries(s.vibeGaps).sort((a,b)=> b[1]-a[1]);
      if (entries.length && entries[0][1] > 0) primaryGap = `${entries[0][0]} (${entries[0][1]})`;
    }

    return (
      <section className="rounded-md p-4" style={{background:'#0c0d14', border:'1px solid rgba(0,255,255,0.15)'}}>
        <div className="flex items-center justify-between mb-2">
          <h2 className="text-xl" style={{color:'#DADADA'}}>{s.source}</h2>
          <div className="text-xs" style={{color:'#9CA3AF'}}>
            upcoming {totals.totalUpcoming || 0} • EDM {totals.edmUpcoming || 0}
            {typeof totals.contributedUpcoming === 'number' && (
              <>
                {' '}• contributed {totals.contributedUpcoming}
              </>
            )}
            {mergedInfo && typeof mergedInfo.total === 'number' && mergedInfo.total > 0 && (
              <>
                {' '}• merged-away {mergedInfo.total}
                <span title={`by primary: ${Object.entries(mergedInfo.byPrimary||{}).map(([k,v])=>`${k}: ${v}`).join(', ')}`}></span>
              </>
            )}
          </div>
        </div>
        <div className="grid grid-cols-6 gap-3">
          <div>
            <div className="text-xs mb-1" style={{color:'#9CA3AF'}}>Vibe ready</div>
            <Bar pct={pct(cov.vibeReadyPct)} color="#fcbf49" />
            <div className="text-xs mt-1" style={{color:'#8B93A6'}}>{cov.vibeReadyPct || 0}%</div>
          </div>
          <div>
            <div className="text-xs mb-1" style={{color:'#9CA3AF'}}>Vibe best</div>
            <Bar pct={pct(cov.vibeBestPct)} color="#ffd166" />
            <div className="text-xs mt-1" style={{color:'#8B93A6'}}>{cov.vibeBestPct || 0}%</div>
          </div>
          <div>
            <div className="text-xs mb-1" style={{color:'#9CA3AF'}}>Gap</div>
            <Bar pct={pct(100 - (cov.vibeReadyPct || 0))} color="#ef4444" />
            <div className="text-xs mt-1" style={{color:'#8B93A6'}}>
              {Math.max(0, 100 - (cov.vibeReadyPct || 0))}% not ready
              {s.notReady && (
                <>
                  {' '}• missing genres {s.notReady.missingNormalizedGenres || 0}
                  {' '}• missing audio {s.notReady.missingAudioProfile || 0}
                </>
              )}
            </div>
          </div>
          <div>
            <div className="text-xs mb-1" style={{color:'#9CA3AF'}}>EDM share</div>
            <Bar pct={pct((totals.edmUpcoming && totals.totalUpcoming) ? (totals.edmUpcoming / totals.totalUpcoming) * 100 : 0)} color="#ff00cc" />
            <div className="text-xs mt-1" style={{color:'#8B93A6'}}>{(totals.edmUpcoming && totals.totalUpcoming) ? Math.round((totals.edmUpcoming / totals.totalUpcoming) * 100) : 0}%</div>
          </div>
          <div>
            <div className="text-xs mb-1" style={{color:'#9CA3AF'}}>Rate limits</div>
            <div className="text-xs" style={{color:'#8B93A6'}}>15m {rl.recentRateLimitedCount15m || 0} • 60m {rl.recentRateLimitedCount60m || 0}</div>
          </div>
          <div>
            <div className="text-xs mb-1" style={{color:'#9CA3AF'}}>Worker</div>
            {s.worker ? (
              <div className="text-xs" style={{color:'#8B93A6'}}>
                {s.worker.freshness} • {s.worker.updatedAt ? `${Math.round((Date.now()-new Date(s.worker.updatedAt).getTime())/60000)}m` : '—'} ago
                {s.worker.version?.shortSha && (
                  <div className="mt-0.5">sha {s.worker.version.shortSha} • started {s.worker.version.startedAt ? new Date(s.worker.version.startedAt).toLocaleTimeString() : '—'}</div>
                )}
              </div>
            ) : (
              <div className="text-xs" style={{color:'#8B93A6'}}>—</div>
            )}
          </div>
        </div>

        {/* Readiness gap breakdown */}
        {gap && (
          <div className="mt-3 p-2 rounded" style={{background:'#0b1220', border:'1px solid rgba(0,255,255,0.12)'}}>
            <div className="text-xs mb-1" style={{color:'#9CA3AF'}}>Readiness breakdown</div>
            <div className="text-xs" style={{color:'#8B93A6'}}>
              no_artists: {gap.no_artists || 0} • artists_no_ids: {gap.artists_no_ids || 0} • ids_no_genres: {gap.ids_no_genres || 0} • has_ng_no_ap: {gap.has_ng_no_ap || 0}
              {(srcKey==='edmtrain') && (
                <>
                  {' '}• <a href="/api/admin/audit-edmtrain-readiness?includeMerged=true&upcomingOnly=true&limit=200" className="underline" target="_blank" rel="noreferrer">Audit details</a>
                </>
              )}
            </div>
            {s.noArtistsCauses && (
              <div className="text-xs mt-1" style={{color:'#8B93A6'}}>
                no_artists causes{typeof s.noArtistsCauses.totalNoArtists==='number' ? ` (${s.noArtistsCauses.totalNoArtists})` : ''}: {' '}
                festival_like {s.noArtistsCauses.festival_like || 0} • tba_residency {s.noArtistsCauses.tba_residency || 0} • cityBlank {s.noArtistsCauses.cityBlank || 0} • unknown {s.noArtistsCauses.unknown || 0}
              </div>
            )}
            {primaryGap && (
              <div className="text-xs mt-1" style={{color:'#f59e0b'}}>Primary cause: {primaryGap}</div>
            )}
          </div>
        )}

        {/* Suggested action hint */}
        {s.recommendedAction && (
          <div className="mt-2 text-xs" style={{color:'#9CA3AF'}}>
            Suggested: <span style={{color:'#E6E6E6'}}>{s.recommendedAction.label}</span>
            {s.recommendedAction.reason ? ` • ${s.recommendedAction.reason}` : ''}
          </div>
        )}
        <div className="mt-2 flex items-center gap-2">
          <button
            disabled={busy}
            onClick={()=>throttle(srcKey, 2, undefined, `${s.source} backoff x2`)}
            className="px-2 py-1 rounded text-xs"
            style={{
              background: s.recommendedAction?.key==='backoff_x2' ? 'linear-gradient(90deg,#00cfffb3,#ff00ccb3)' : '#0f1420',
              color:'#DADADA', border:'1px solid rgba(0,255,255,0.2)'
            }}
          >Backoff x2</button>
          <button
            disabled={busy}
            onClick={()=>throttle(srcKey, 4, undefined, `${s.source} backoff x4`)}
            className="px-2 py-1 rounded text-xs"
            style={{background:'#0f1420', color:'#DADADA', border:'1px solid rgba(0,255,255,0.2)'}}
          >Backoff x4</button>
          <button
            disabled={busy}
            onClick={()=>throttle(srcKey, 1, 0, `${s.source} resume normal`)}
            className="px-2 py-1 rounded text-xs"
            style={{background:'#0f1420', color:'#DADADA', border:'1px solid rgba(0,255,255,0.2)'}}
          >Resume</button>
          <label className="text-xs" style={{color:'#9CA3AF', marginLeft:8}}>Allocation:</label>
          <select disabled={busy} defaultValue={s.allocationPlan?.policy || 'proportional-by-edm'} onChange={(e)=>setAllocation(srcKey, e.target.value)} className="px-2 py-1 rounded text-xs" style={{background:'#101522', color:'#E6E6E6', border:'1px solid rgba(0,255,255,0.2)'}}>
            <option value="proportional-by-edm">proportional-by-edm</option>
            <option value="proportional-by-total">proportional-by-total</option>
          </select>
          {msg && <div className="text-xs" style={{color:'#7a8aa0'}}>{msg}</div>}
        </div>
        {/* Per-source admin actions */}
        <div className="mt-2 text-xs" style={{color:'#8B93A6'}}>Admin Actions (this source)</div>
        <div className="flex items-center gap-2 mt-1">
          <button
            onClick={async ()=>{ try { setSourceBusy(x=>({...x,[srcKey]:true})); setSourceMsg(x=>({...x,[srcKey]:''})); const r=await fetch('/api/admin/requeue-recent-errors',{ method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ limit: 10, source: s.source, transientOnly: true })}); const j=await r.json(); if(!r.ok||!j.ok) throw new Error(j.error||'Re-enqueue failed'); setSourceMsg(x=>({...x,[srcKey]:`Queued ${j.requeued||0} transient error cities` })); await loadData(); } catch(e){ setSourceMsg(x=>({...x,[srcKey]:`Error: ${e.message}`})); } finally { setSourceBusy(x=>({...x,[srcKey]:false})); } }}
            className="px-2 py-1 rounded text-xs"
            style={{
              background: s.recommendedAction?.key==='requeue_transient' ? 'linear-gradient(90deg,#00cfffb3,#ff00ccb3)' : '#0f1420',
              color:'#DADADA', border:'1px solid rgba(0,255,255,0.2)'
            }}>
            Auto-resolve transient errors
          </button>
          <button
            disabled={autoBusy}
            onClick={runAutoEnrich}
            className="px-2 py-1 rounded text-xs"
            style={{background:'#0f1420', color:'#DADADA', border:'1px solid rgba(0,255,255,0.2)'}}>
            {autoBusy ? 'Auto-enriching…' : 'Run Auto-Enrich' }
          </button>
          <button
            onClick={async ()=>{
              try {
                setSourceBusy(x=>({...x,[srcKey]:true})); setSourceMsg(x=>({...x,[srcKey]:''}));
                const r = await fetch('/api/admin/recompute-event-audio', { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ source: s.source, limit: 1200 }) });
                const j = await r.json();
                if (!r.ok || !j.ok) throw new Error(j.error || 'Recompute audio failed');
                setSourceMsg(x=>({...x,[srcKey]:`Audio baseline updated ${j.updated}/${j.scanned}`}));
                await loadData();
              } catch(e) { setSourceMsg(x=>({...x,[srcKey]:`Error: ${e.message}`})); }
              finally { setSourceBusy(x=>({...x,[srcKey]:false})); }
            }}
            className="px-2 py-1 rounded text-xs"
            style={{
              background: (gap?.has_ng_no_ap>0) ? 'linear-gradient(90deg,#00cfbf99,#00d1ff99)' : '#0f1420',
              color:'#DADADA', border:'1px solid rgba(0,255,255,0.2)'
            }}>
            Recompute Audio
          </button>
          <button
            onClick={async ()=>{
              try {
                setSourceBusy(x=>({...x,[srcKey]:true})); setSourceMsg(x=>({...x,[srcKey]:''}));
                const r = await fetch('/api/admin/enrich-missing-artists', { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ source: s.source, limit: 5000 }) });
                const j = await r.json();
                if (!r.ok || !j.ok) throw new Error(j.error || 'Seed lineup failed');
                setSourceMsg(x=>({...x,[srcKey]:`Seeded ${j.queued} missing lineup artists (of ${j.missing})`}));
                await loadData();
              } catch(e) { setSourceMsg(x=>({...x,[srcKey]:`Error: ${e.message}`})); }
              finally { setSourceBusy(x=>({...x,[srcKey]:false})); }
            }}
            className="px-2 py-1 rounded text-xs"
            style={{
              background: (gap?.no_artists>0) ? 'linear-gradient(90deg,#3b82f68a,#9333ea8a)' : '#0f1420',
              color:'#DADADA', border:'1px solid rgba(0,255,255,0.2)'
            }}>
            Seed Missing Lineup
          </button>
        </div>
        {/* Per-source cities distribution */}
        {Array.isArray(s.cities) && s.cities.length>0 && (
          <details className="mt-3">
            <summary className="cursor-pointer text-sm" style={{color:'#DADADA'}}>Top cities (by upcoming)</summary>
            <div className="mt-2 grid grid-cols-1 gap-2">
              {s.cities.slice(0,12).map((c,i)=>{
                const cityErrs = data?.citySummary?.byCity?.[c.city]?.errors || [];
                const errForThisSource = cityErrs.find(e => (e.source||'').toLowerCase()===srcKey);
                const cat = errForThisSource ? classifyError(errForThisSource.message) : null;
                const recKey = cat?.category==='rate_limited' ? 'backoff_x2' : (cat?.transient ? 'requeue_source' : null);
                return (
                <div key={i} className="rounded p-2" style={{background:'#0b1220', border:'1px solid rgba(0,255,255,0.12)'}}>
                  <div className="flex items-center justify-between">
                    <div className="text-xs" style={{color:'#9CA3AF'}}>
                      {c.city}: {c.counts.totalUpcoming} upcoming • vibe ready {c.coverage.vibeReadyPct}% • best {c.coverage.vibeBestPct}%
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        onClick={async ()=>{ try { setCityMsgs(x=>({...x,[c.city]:''})); const r=await fetch('/api/admin/requeue-city',{ method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ city: c.city, priority: 95 })}); const j=await r.json(); if(!r.ok||!j.ok) throw new Error(j.error||'Requeue failed'); setCityMsgs(x=>({...x,[c.city]:`Queued` })); await loadData(); } catch(e){ setCityMsgs(x=>({...x,[c.city]:`Error: ${e.message}`})); } }}
                        className="px-2 py-1 rounded text-xs"
                        style={{
                          background: recKey==='requeue_source' ? 'linear-gradient(90deg,#00cfffb3,#ff00ccb3)' : '#0f1420',
                          color:'#DADADA', border:'1px solid rgba(0,255,255,0.2)'
                        }}>
                        Re-enqueue city
                      </button>
                      {Array.isArray(data?.citySummary?.byCity?.[c.city]?.errors) && data.citySummary.byCity[c.city].errors.some(e=> (e.source||'').toLowerCase()===(s.source||'').toLowerCase()) && (
                        <button
                          onClick={async ()=>{ try { setCityMsgs(x=>({...x,[c.city]:''})); const r=await fetch('/api/admin/requeue-recent-errors',{ method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ limit: 3, source: s.source })}); const j=await r.json(); if(!r.ok||!j.ok) throw new Error(j.error||'Re-enqueue failed'); setCityMsgs(x=>({...x,[c.city]:`Queued ${j.requeued||0} error(s)` })); await loadData(); } catch(e){ setCityMsgs(x=>({...x,[c.city]:`Error: ${e.message}`})); } }}
                          className="px-2 py-1 rounded text-xs" style={{background:'#0f1420', color:'#DADADA', border:'1px solid rgba(0,255,255,0.2)'}}>
                          Re-enqueue {s.source}
                        </button>
                      )}
                      {recKey==='backoff_x2' && (
                        <button
                          onClick={()=>throttle(srcKey, 2, undefined, `${s.source} backoff x2 (city hint)`)}
                          className="px-2 py-1 rounded text-xs"
                          style={{background:'linear-gradient(90deg,#00cfffb3,#ff00ccb3)', color:'#DADADA', border:'1px solid rgba(0,255,255,0.2)'}}>
                          Backoff x2
                        </button>
                      )}
                    </div>
                  </div>
                  <div className="text-xs mt-1" style={{color:'#7a8aa0'}}>
                    {cityMsgs[c.city] || (errForThisSource ? `Error: ${errForThisSource.message.slice(0,120)}` : '')}
                    {recKey && <span> • Suggested: {recKey==='backoff_x2' ? 'Adjust rate ×2' : 'Re-enqueue'}</span>}
                  </div>
                </div>
              );})}
            </div>
          </details>
        )}
      </section>
    );
  }

  return (
    <div className="max-w-6xl mx-auto p-4">
      <AdminTabs rightExtra={version ? (
        <span className="ml-auto px-2 py-0.5 rounded text-xs" style={{background:'rgba(255,255,255,0.06)', border:'1px solid rgba(0,255,255,0.2)', color:'#9CA3AF'}}>
          v {version.shortSha || 'unknown'} • built {version.builtAt ? new Date(version.builtAt).toLocaleTimeString() : '—'} • started {version.startedAt ? new Date(version.startedAt).toLocaleTimeString() : '—'}
        </span>
      ) : null} />

      {loading && <div className="alert alert-info">Loading…</div>}
      {err && <div className="alert alert-error">{String(err)}</div>}
      {refreshedAt && (
        <div className="text-xs mb-2" style={{color:'#7a8aa0'}}>Last refreshed: {refreshedAt.toLocaleTimeString()}</div>
      )}
      {data && data.ok && (
        <div className="space-y-6">
          <section className="rounded-md p-4" style={{background:'#0c0d14', border:'1px solid rgba(0,255,255,0.15)'}}>
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-xl" style={{color:'#DADADA'}}>Pipeline Overview</h2>
              </div>
              <HealthBadge health={data.health} />
            </div>
            {/* Auto-enrich trigger */}
            <div className="mt-2 flex items-center gap-2">
              <button
                disabled={autoBusy}
                onClick={runAutoEnrich}
                className="px-2 py-1 rounded text-xs"
                style={{background:'#0f1420', color:'#DADADA', border:'1px solid rgba(0,255,255,0.2)'}}>
                {autoBusy ? 'Auto-enriching…' : 'Run Auto-Enrich' }
              </button>
              {autoMsg && <div className="text-xs" style={{color:'#7a8aa0'}}>{autoMsg}</div>}
            </div>
            <div className="mt-1 text-sm" style={{color:'#9CA3AF'}}>
              Total upcoming: {data.totals.totalUpcoming} • Added (24h): {data.totals.added24h} • Sources (active/integrated): {data.totals.sources}/{data.totals.integratedSources || data.totals.sources}
            </div>
            <div className="mt-1 text-xs" style={{color:'#8B93A6'}}>
              Definitions: Vibe ready = has normalized genres OR audio profile; Vibe best = has both.
            </div>
            {data?.gapKpis?.overall && (
              <div className="mt-2 text-sm" style={{color:'#9CA3AF'}}>
                Vibe readiness gap: {data.gapKpis.overall.gapCount} of {data.gapKpis.overall.totalUpcoming} ({data.gapKpis.overall.gapPct}%) not ready
                {data?.health?.reason && <span> • Reason: {data.health.reason}</span>}
              </div>
            )}
            {/* Combined Collections KPIs */}
            {data.collectionsCombined && (
              <div className="grid grid-cols-6 gap-3 mt-3 p-3 rounded-md" style={{background:'#0b1220', border:'1px solid rgba(0,255,255,0.15)'}}>
                <div>
                  <div className="text-xs mb-1" style={{color:'#9CA3AF'}}>normalizedGenres</div>
                  <Bar pct={data.collectionsCombined.coverage.normalizedGenresPct} color="#00FFFF" />
                  <div className="text-xs mt-1" style={{color:'#8B93A6'}}>{data.collectionsCombined.totals.withNormalizedGenres}/{data.collectionsCombined.totals.totalUpcoming} ({data.collectionsCombined.coverage.normalizedGenresPct}%)</div>
                </div>
                <div>
                  <div className="text-xs mb-1" style={{color:'#9CA3AF'}}>audioProfile</div>
                  <Bar pct={data.collectionsCombined.coverage.audioProfilePct} color="#9bd3ff" />
                  <div className="text-xs mt-1" style={{color:'#8B93A6'}}>{data.collectionsCombined.totals.withAudioProfile}/{data.collectionsCombined.totals.totalUpcoming} ({data.collectionsCombined.coverage.audioProfilePct}%)</div>
                </div>
                <div>
                  <div className="text-xs mb-1" style={{color:'#9CA3AF'}}>artists</div>
                  <Bar pct={data.collectionsCombined.coverage.artistsPct} color="#7affb3" />
                  <div className="text-xs mt-1" style={{color:'#8B93A6'}}>{data.collectionsCombined.totals.withArtists}/{data.collectionsCombined.totals.totalUpcoming} ({data.collectionsCombined.coverage.artistsPct}%)</div>
                </div>
                <div>
                  <div className="text-xs mb-1" style={{color:'#9CA3AF'}}>EDM share</div>
                  <Bar pct={data.collectionsCombined.edmSharePct} color="#ff00cc" />
                  <div className="text-xs mt-1" style={{color:'#8B93A6'}}>{data.collectionsCombined.edmSharePct}% of upcoming</div>
                </div>
                <div>
                  <div className="text-xs mb-1" style={{color:'#9CA3AF'}} title="Has normalized genres OR audio profile">Vibe ready</div>
                  <Bar pct={data.collectionsCombined.coverage.vibeReadyPct} color="#fcbf49" />
                  <div className="text-xs mt-1" style={{color:'#8B93A6'}}>{data.collectionsCombined.totals.withVibeReady}/{data.collectionsCombined.totals.totalUpcoming} ({data.collectionsCombined.coverage.vibeReadyPct}%)</div>
                </div>
                <div>
                  <div className="text-xs mb-1" style={{color:'#9CA3AF'}} title="Has normalized genres AND audio profile">Vibe best</div>
                  <Bar pct={data.collectionsCombined.coverage.vibeBestPct} color="#ffd166" />
                  <div className="text-xs mt-1" style={{color:'#8B93A6'}}>{data.collectionsCombined.totals.withVibeBest}/{data.collectionsCombined.totals.totalUpcoming} ({data.collectionsCombined.coverage.vibeBestPct}%)</div>
                </div>
              </div>
            )}
            {data?.quotaPlan && (
              <details className="mt-2">
                <summary className="cursor-pointer" style={{color:'#00d1ff'}}>Quota plan (fair allocation)</summary>
                <div className="mt-2 text-xs" style={{color:'#8B93A6'}}>
                  Safe RPM: {data.quotaPlan.safeRpm}
                  {Array.isArray(data.quotaPlan.bySource) && data.quotaPlan.bySource.map((q,i)=> (
                    <div key={i} className="py-1">
                      {q.source}: {q.rpm} rpm
                      {Array.isArray(q.cities) && q.cities.length > 0 && (
                        <div className="mt-1 pl-2" style={{borderLeft:'2px solid rgba(0,255,255,0.08)'}}>
                          {q.cities.slice(0,6).map((c,j)=> (<div key={j}>{c.city}: {c.rpm} rpm</div>))}
                          {q.cities.length>6 && <div>… {q.cities.length-6} more</div>}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </details>
            )}
          </section>

          {/* Per-source processing */}
          {/* Per source: same KPIs + actions at same hierarchy level, includes mini worker + per-source actions */}
          {Array.isArray(data.sourceMonitoring) && data.sourceMonitoring.length > 0 && (
            <div className="space-y-4">
              {([...data.sourceMonitoring]
                .sort((a,b)=>{
                  const ak=(a.source||'').toLowerCase(), bk=(b.source||'').toLowerCase();
                  if (ak==='ticketmaster') return -1; if (bk==='ticketmaster') return 1;
                  return ak.localeCompare(bk);
                }))
                .map((s)=> (
                  <SourcePanel key={(s.source||'').toLowerCase()} s={s} globalRateLimit={data.rateLimit} />
                ))}
            </div>
          )}

          {/* Ingestion & queues — lower-level, collapsed by default */}
          <section className="rounded-md p-4" style={{background:'#0c0d14', border:'1px solid rgba(0,255,255,0.15)'}}>
            <details>
              <summary className="text-xl mb-2 cursor-pointer" style={{color:'#DADADA'}}>Ingestion & queues — Worker Status (Combined)</summary>
            {data?.citySummary && (
              <div className="mb-3 text-sm" style={{color:'#9CA3AF'}}>
                <div className="flex items-center gap-2">
                  <HealthBadge health={data.health} />
                  <span>
                    Tracked cities: {data.citySummary.totalTracked} • pending: {data.citySummary.pending || 0} • processing: {data.citySummary.processing || 0} • completed: {data.citySummary.completed || 0} • errors: {data.citySummary.error || 0}
                  </span>
                </div>
                {data?.health?.reason && (<div className="mt-1">Reason: {data.health.reason}</div>)}
                <div>Backlog: {data.citySummary.backlog || 0} • Stalled: {data.citySummary.stalled || 0}</div>
                {Array.isArray(data.citySummary.topErrorReasons) && data.citySummary.topErrorReasons.length > 0 && (
                  <div>Top error reasons: {data.citySummary.topErrorReasons.map(x=>`${x.reason} (${x.count})`).join(' • ')}</div>
                )}
                {data?.rateLimit && (
                  <div className="mt-2 p-2 rounded" style={{background:'#0b1220', border:'1px solid rgba(0,255,255,0.12)'}}>
                    <div className="text-sm mb-1" style={{color:'#DADADA'}}>Rate-limit diagnostics</div>
                    <div>Observed: {String(!!data.rateLimit.observed)} • last: {data.rateLimit.lastRateLimitedAt ? new Date(data.rateLimit.lastRateLimitedAt).toLocaleTimeString() : '—'} • 15m: {data.rateLimit.recentRateLimitedCount15m} • 60m: {data.rateLimit.recentRateLimitedCount60m}</div>
                    {Array.isArray(data.rateLimit.providers) && data.rateLimit.providers.length>0 && (
                      <div className="text-xs mt-1" style={{color:'#8B93A6'}}>
                        Providers: {data.rateLimit.providers.map(p=>`${p.name}: ${p.count15}/${p.count60}`).join(' • ')} (15m/60m)
                      </div>
                    )}
                    {data.rateLimit.lastRateLimitedAt && (
                      <div className="text-xs mt-1" style={{color:'#8B93A6'}}>
                        Cooldown: {data.rateLimit.cooldownMinutes}m • ETA to resume: {(() => {
                          const last = new Date(data.rateLimit.lastRateLimitedAt).getTime();
                          const end = last + (data.rateLimit.cooldownMinutes * 60 * 1000);
                          const remainMs = Math.max(0, end - Date.now());
                          const m = Math.ceil(remainMs / 60000);
                          return m > 0 ? `${m}m` : 'now';
                        })()}
                      </div>
                    )}
                    <div className="mt-2 flex items-center gap-2">
                      <button
                        disabled={throttleBusy}
                        onClick={async ()=>{
                          try {
                            setThrottleBusy(true); setActionMsg('');
                            const factor = 2;
                            const reason = 'Auto backoff (x2) due to rate limit';
                            const desiredLoopSleepMs = (worker?.loopSleepMs ? Math.round(worker.loopSleepMs * factor) : 60000);
                            const r = await fetch('/api/admin/worker-throttle', { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ factor, desiredLoopSleepMs, reason }) });
                            const j = await r.json();
                            if (!r.ok || !j.ok) throw new Error(j.error || 'Throttle request failed');
                            setActionMsg('Requested throttle x2');
                            await loadData();
                          } catch(e) { setActionMsg(`Error: ${e.message}`); } finally { setThrottleBusy(false); }
                        }}
                        className="px-2 py-1 rounded text-xs"
                        style={{background:'#0f1420', color:'#DADADA', border:'1px solid rgba(0,255,255,0.2)'}}
                      >Adjust rate x2</button>
                      <button
                        disabled={throttleBusy}
                        onClick={async ()=>{
                          try {
                            setThrottleBusy(true); setActionMsg('');
                            const factor = 4;
                            const reason = 'Auto backoff (x4) due to rate limit';
                            const desiredLoopSleepMs = (worker?.loopSleepMs ? Math.round(worker.loopSleepMs * factor) : 120000);
                            const r = await fetch('/api/admin/worker-throttle', { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ factor, desiredLoopSleepMs, reason }) });
                            const j = await r.json();
                            if (!r.ok || !j.ok) throw new Error(j.error || 'Throttle request failed');
                            setActionMsg('Requested throttle x4');
                            await loadData();
                          } catch(e) { setActionMsg(`Error: ${e.message}`); } finally { setThrottleBusy(false); }
                        }}
                        className="px-2 py-1 rounded text-xs"
                        style={{background:'#0f1420', color:'#DADADA', border:'1px solid rgba(0,255,255,0.2)'}}
                      >Adjust rate x4</button>
                      <button
                        disabled={throttleBusy}
                        onClick={async ()=>{
                          try {
                            setThrottleBusy(true); setActionMsg('');
                            const reason = 'Resume normal rate';
                            const r = await fetch('/api/admin/worker-throttle', { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ factor: 1, desiredLoopSleepMs: 0, reason }) });
                            const j = await r.json();
                            if (!r.ok || !j.ok) throw new Error(j.error || 'Throttle reset failed');
                            setActionMsg('Requested resume normal rate');
                            await loadData();
                          } catch(e) { setActionMsg(`Error: ${e.message}`); } finally { setThrottleBusy(false); }
                        }}
                        className="px-2 py-1 rounded text-xs"
                        style={{background:'#0f1420', color:'#DADADA', border:'1px solid rgba(0,255,255,0.2)'}}
                      >Resume normal</button>
                    </div>
                    {data?.rateLimit?.throttleRequest && (
                      <div className="text-xs mt-1" style={{color:'#7a8aa0'}}>
                        Pending throttle: factor {data.rateLimit.throttleRequest.factor || '—'} • sleep {typeof data.rateLimit.throttleRequest.desiredLoopSleepMs==='number' ? `${Math.round(data.rateLimit.throttleRequest.desiredLoopSleepMs/1000)}s` : '—'} • by {data.rateLimit.throttleRequest.requestedBy || '—'} at {data.rateLimit.throttleRequest.requestedAt ? new Date(data.rateLimit.throttleRequest.requestedAt).toLocaleTimeString() : '—'}
                      </div>
                    )}
                  </div>
                )}
                {(data?.errorInsights?.transientCount > 0 || data?.errorInsights?.permanentCount > 0) && (
                  <div className="mt-2 flex items-center gap-2">
                    {data?.errorInsights?.canAutoResolve && (
                      <button
                      disabled={busy}
                      onClick={async ()=>{
                        try {
                          setBusy(true); setActionMsg('');
                          const r = await fetch('/api/admin/requeue-recent-errors', { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ limit: 20, transientOnly: true }) });
                          const j = await r.json();
                          if (!r.ok || !j.ok) throw new Error(j.error || 'Re-enqueue failed');
                          setActionMsg(`Auto-resolve queued for ${j.requeued || 0} transient errors`);
                          await loadData();
                        } catch(e) { setActionMsg(`Error: ${e.message}`); } finally { setBusy(false); }
                      }}
                      className="px-2 py-1 rounded text-xs"
                      style={{background:'#0f1420', color:'#DADADA', border:'1px solid rgba(0,255,255,0.2)'}}
                    >Auto-resolve transient errors</button>
                    )}
                    <span className="text-xs" style={{color:'#7a8aa0'}}>
                      {data.errorInsights.transientCount || 0} transient • {data.errorInsights.permanentCount || 0} permanent
                    </span>
                  </div>
                )}
                <div className="mt-2">
                  <button onClick={()=>setCityDetailOpen(v=>!v)} className="px-2 py-1 rounded text-xs" style={{background:'#0f1420', color:'#DADADA', border:'1px solid rgba(0,255,255,0.2)'}}>
                    {cityDetailOpen ? 'Hide City Details' : 'Show City Details'}
                  </button>
                </div>
              </div>
            )}
            {!worker && !workerErr && (
              <div className="text-sm" style={{color:'#9CA3AF'}}>Loading worker…</div>
            )}
            {workerErr && <div className="text-sm" style={{color:'#d39292'}}>Worker error: {String(workerErr)}</div>}
            {worker && worker.ok && worker.found && (
              <div className="text-sm" style={{color:'#9CA3AF'}}>
                <div className="flex items-center gap-2 mb-1">
                  <span style={{display:'inline-block',width:10,height:10,borderRadius:6,background:freshnessColor(worker.freshness)}} />
                  <span>Heartbeat: {worker.freshness} ({formatAgo(worker.updatedAt)})</span>
                </div>
                <div>Last city: {worker.lastCity || '—'} • success: {String(!!worker.lastCitySuccess)} • finished: {formatAgo(worker.lastCityFinishedAt)}</div>
                <div>Mode: {worker.mode || (worker.continuous ? 'continuous' : 'single-run')} • loop: {typeof worker.lastLoopDurationMs==='number' ? `${Math.round(worker.lastLoopDurationMs/1000)}s` : '—'} • sleep: {typeof worker.loopSleepMs==='number' ? `${Math.round(worker.loopSleepMs/1000)}s` : '—'}</div>
                {(worker.crashed || worker.lastLoopError) && (
                  <div className="mt-1" style={{color:'#ef9a9a'}}>Error: {worker.crashMessage || worker.lastLoopError}</div>
                )}
              </div>
            )}
            {worker && worker.ok && worker.found === false && (
              <div className="text-sm" style={{color:'#f59e0b'}}>No heartbeat found (dead). Start the worker or check logs.</div>
            )}
            </details>
          </section>
          {/* Expandable per-city detail under Worker Status */}
          {cityDetailOpen && cityProgress && Array.isArray(cityProgress.cities) && (
            <section className="rounded-md p-4" style={{background:'#0c0d14', border:'1px solid rgba(0,255,255,0.15)'}}>
              <h2 className="text-xl mb-2" style={{color:'#DADADA'}}>City Details</h2>
              <div className="grid grid-cols-1 gap-2">
                {cityProgress.cities.map((c,i)=> (
                  <div key={`${c.city}-${i}`} className="rounded p-2" style={{background:'#101522', border:'1px solid rgba(0,255,255,0.12)'}}>
                    <div className="flex items-center justify-between">
                      <div>
                        <div className="text-sm font-semibold" style={{color:'#E6E6E6'}}>{c.city}</div>
                        <div className="text-xs" style={{color:'#9CA3AF'}}>{c.upcomingEvents} upcoming • status: {c.queueStatus} {typeof c.hoursSinceRequest==='number' ? `• ${c.hoursSinceRequest}h` : ''} {typeof c.lastCompletedHoursAgo==='number' ? `• last completed ${c.lastCompletedHoursAgo}h ago` : ''} {typeof c.recencyHoursAgo==='number' ? `• last upsert ${c.recencyHoursAgo}h ago` : ''}</div>
                  {Array.isArray(worker?.workers) && ingestionKPIs && (
                    <div className="mt-4">
                      <div className="text-sm mb-1" style={{color:'#DADADA'}}>Ingestion KPIs</div>
                      <div className="grid md:grid-cols-3 gap-3">
                        {ingestionKPIs.map(k=> (
                          <div key={k.id} className="p-3 rounded" style={{background:'#0b1220', border:'1px solid rgba(0,255,255,0.12)'}}>
                            <div className="text-xs opacity-60 mb-1">{k.id}</div>
                            <div className="text-[11px] flex flex-col gap-1">
                              <div>Efficiency: {k.efficiency!=null? (k.efficiency*100).toFixed(1)+'%':'—'}</div>
                              <div>Dup Ratio: {k.dupRatio!=null? (k.dupRatio*100).toFixed(2)+'%':'—'}</div>
                              <div>Events/min: {k.eventsPerMin!=null? k.eventsPerMin.toFixed(2):'—'}</div>
                              <div>Total Upserts: {k.totalUpserts}</div>
                              <div>Raw Saved: {k.raw}</div>
                              <div>Duplicate Keys: {k.dup}</div>
                            </div>
                          </div>
                        ))}
                      </div>
                      <div className="mt-2 text-[10px] opacity-60">Efficiency = (saved+updated)/rawSaved • Dup Ratio = duplicateKeyErrors/totalUpserts • Events/min approximated over uptime.</div>
                    </div>
                  )}
                        {c.errorMessage && <div className="text-xs" style={{color:'#d39292'}}>error: {c.errorMessage}</div>}
                        {Array.isArray(data?.citySummary?.byCity?.[c.city]?.errors) && data.citySummary.byCity[c.city].errors.length>0 && (
                          <div className="text-xs mt-1" style={{color:'#9CA3AF'}}>
                            Sources: {data.citySummary.byCity[c.city].errors.map(e => e.source || 'unknown').filter((v,i,a)=>a.indexOf(v)===i).join(', ')}
                          </div>
                        )}
                        {/* Auto suggestions */}
                        <div className="text-xs mt-1" style={{color:'#8B93A6'}}>
                          {c.errorMessage
                            ? 'Suggestion: Retry city; check provider & credentials.'
                            : (
                                c.queueStatus==='pending' ? (c.hoursSinceRequest>6 ? 'Suggestion: Likely stalled — re-enqueue with higher priority.' : 'Suggestion: In backlog — monitor or bump priority.') :
                                c.queueStatus==='healthy' ? 'Suggestion: Up to date.' :
                                c.queueStatus==='stale' ? 'Suggestion: Stale — consider re-enqueue if needed.' :
                                c.queueStatus==='stalled?' ? 'Suggestion: Possibly stalled — re-enqueue.' :
                                'Suggestion: Looks OK.'
                              )}
                        </div>
                      </div>
                      <div className="flex items-center gap-2">
                        <button
                          onClick={async ()=>{ try { await fetch('/api/admin/requeue-city', { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ city: c.city, priority: 95 }) }); await loadData(); } catch(e){} }}
                          className="px-2 py-1 rounded text-xs"
                          style={{background:'#0f1420', color:'#DADADA', border:'1px solid rgba(0,255,255,0.2)'}}
                        >Re-enqueue</button>
                        {Array.isArray(data?.citySummary?.byCity?.[c.city]?.errors) && data.citySummary.byCity[c.city].errors.length>0 && data.citySummary.byCity[c.city].errors.map((e,idx)=> (
                          <button key={idx}
                            onClick={async ()=>{ try { await fetch('/api/admin/requeue-recent-errors', { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ limit: 1, source: e.source }) }); await loadData(); } catch(_e){} }}
                            className="px-2 py-1 rounded text-xs"
                            style={{background:'#0f1420', color:'#DADADA', border:'1px solid rgba(0,255,255,0.2)'}}
                          >Re-enqueue {e.source}</button>
                        ))}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </section>
          )}
          <section className="rounded-md p-4" style={{background:'#0c0d14', border:'1px solid rgba(0,255,255,0.15)'}}>
            <details>
              <summary className="text-xl mb-2 cursor-pointer" style={{color:'#DADADA'}}>Global Admin Actions (advanced)</summary>
            <div className="mt-2 text-xs" style={{color:'#8B93A6'}}>Use source/city actions above first. These are global tools.</div>
            <div className="flex items-center gap-2 flex-wrap">
              <button
                disabled={busy}
                onClick={async ()=>{
                  try {
                    setBusy(true); setActionMsg('');
                    const r = await fetch('/api/admin/backfill-sound-profiles', { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ limit: 0, dryRun: false }) });
                    const j = await r.json();
                    if (!r.ok || !j.ok) throw new Error(j.error || 'Backfill failed');
                    setActionMsg(`Backfill complete • processed ${j.processed}, updated ${j.updated}`);
                    // refresh KPIs
                    await loadData();
                  } catch (e) {
                    setActionMsg(`Error: ${e.message}`);
                  } finally {
                    setBusy(false);
                  }
                }}
                className="px-3 py-2 rounded-md text-sm"
                style={{background:'#0f1420',color:'#DADADA',border:'1px solid rgba(0,255,255,0.25)'}}
              >
                {busy ? 'Running…' : 'Backfill Sound Profiles'}
              </button>
              <button
                disabled={busy}
                onClick={async ()=>{
                  try {
                    setBusy(true); setActionMsg('');
                    const r = await fetch('/api/admin/enrich-missing-artists', { method:'POST' });
                    const j = await r.json();
                    if (!r.ok || !j.ok) throw new Error(j.error || 'Enrich missing artists failed');
                    setActionMsg(`Seeded ${j.queued} missing lineup artists (of ${j.missing})`);
                    await loadData();
                  } catch (e) {
                    setActionMsg(`Error: ${e.message}`);
                  } finally { setBusy(false); }
                }}
                className="px-3 py-2 rounded-md text-sm"
                style={{background:'#0f1420',color:'#DADADA',border:'1px solid rgba(0,255,255,0.25)'}}
              >
                {busy ? 'Running…' : 'Seed Missing Lineup Artists'}
              </button>
              <button
                disabled={busy}
                onClick={async ()=>{
                  try {
                    setBusy(true); setActionMsg('');
                    const r = await fetch('/api/admin/ensure-indexes', { method:'POST' });
                    const j = await r.json();
                    if (!r.ok || !j.ok) throw new Error(j.error || 'Ensure indexes failed');
                    setActionMsg(`Indexes ensured (${j.results?.length || 0})`);
                  } catch (e) {
                    setActionMsg(`Error: ${e.message}`);
                  } finally { setBusy(false); }
                }}
                className="px-3 py-2 rounded-md text-sm"
                style={{background:'#0f1420',color:'#DADADA',border:'1px solid rgba(0,255,255,0.25)'}}
              >
                {busy ? 'Running…' : 'Ensure DB Indexes'}
              </button>
              <button
                disabled={busy}
                onClick={async ()=>{
                  try {
                    setBusy(true); setActionMsg('');
                    const r = await fetch('/api/admin/backfill-artist-links', { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ limit: 2000, upcomingOnly: true, overwrite: false, source: 'ticketmaster', fillMissingArtists: true }) });
                    const j = await r.json();
                    if (!r.ok || !j.ok) throw new Error(j.error || 'Artist links backfill failed');
                    setActionMsg(`Artist links backfill • scanned ${j.scanned}, considered ${j.considered}, updated ${j.updated}${j.source?` • source ${j.source}`:''}`);
                    await loadData();
                  } catch (e) {
                    setActionMsg(`Error: ${e.message}`);
                  } finally {
                    setBusy(false);
                  }
                }}
                className="px-3 py-2 rounded-md text-sm"
                style={{background:'#0f1420',color:'#DADADA',border:'1px solid rgba(0,255,255,0.25)'}}
              >
                {busy ? 'Running…' : 'Backfill Artist Links (TM)'}
              </button>
              <button
                disabled={busy}
                onClick={async ()=>{
                  try {
                    setBusy(true); setActionMsg('');
                    const r = await fetch('/api/admin/requeue-recent-errors', { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ limit: 10 }) });
                    const j = await r.json();
                    if (!r.ok || !j.ok) throw new Error(j.error || 'Requeue failed');
                    setActionMsg(`Re-enqueued ${j.requeued} recent errors`);
                    await loadData();
                  } catch (e) {
                    setActionMsg(`Error: ${e.message}`);
                  } finally { setBusy(false); }
                }}
                className="px-3 py-2 rounded-md text-sm"
                style={{background:'#0f1420',color:'#DADADA',border:'1px solid rgba(0,255,255,0.25)'}}
              >
                {busy ? 'Running…' : 'Re-enqueue Recent Errors'}
              </button>
              <button
                disabled={busy}
                onClick={async ()=>{
                  try {
                    setBusy(true); setActionMsg('');
                    const r = await fetch('/api/admin/requeue-all-cities', { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ priority: 90, onlyErrored: false, clearLastFetched: true }) });
                    const j = await r.json();
                    if (!r.ok || !j.ok) throw new Error(j.error || 'Requeue all failed');
                    setActionMsg(`Queued ${j.modified} cities for auto fetch`);
                    await loadData();
                  } catch (e) {
                    setActionMsg(`Error: ${e.message}`);
                  } finally { setBusy(false); }
                }}
                className="px-3 py-2 rounded-md text-sm"
                style={{background:'#0f1420',color:'#DADADA',border:'1px solid rgba(0,255,255,0.25)'}}
              >
                {busy ? 'Running…' : 'Auto Fetch Cities'}
              </button>
              <button
                disabled={busy}
                onClick={async ()=>{
                  try {
                    setBusy(true); setActionMsg('');
                    const r = await fetch('/api/admin/backfill-normalized-genres', { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ limit: 1000, dryRun: false }) });
                    const j = await r.json();
                    if (!r.ok || !j.ok) throw new Error(j.error || 'NG backfill failed');
                    setActionMsg(`NG backfill • processed ${j.processed}, updated ${j.updated}, looked up ${j.lookedUpArtists} artists`);
                    await loadData();
                  } catch (e) {
                    setActionMsg(`Error: ${e.message}`);
                  } finally {
                    setBusy(false);
                  }
                }}
                className="px-3 py-2 rounded-md text-sm"
                style={{background:'#0f1420',color:'#DADADA',border:'1px solid rgba(0,255,255,0.25)'}}
              >
                {busy ? 'Running…' : 'Backfill Normalized Genres'}
              </button>
              <button
                disabled={busy}
                onClick={async ()=>{
                  try {
                    setBusy(true); setActionMsg('');
                    const r = await fetch('/api/admin/backfill-edmtrain-genres', { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ limit: 1000, batchSize: 100 }) });
                    const j = await r.json();
                    if (!r.ok || !j.ok) throw new Error(j.error || 'EDMtrain backfill failed');
                    setActionMsg(`EDMtrain NG backfill • total ${j.totalCandidates}, scanned ${j.scanned}, processed ${j.processed}, updated ${j.updated}`);
                    await loadData();
                  } catch (e) {
                    setActionMsg(`Error: ${e.message}`);
                  } finally {
                    setBusy(false);
                  }
                }}
                className="px-3 py-2 rounded-md text-sm"
                style={{background:'#0f1420',color:'#DADADA',border:'1px solid rgba(0,255,255,0.25)'}}
              >
                {busy ? 'Running…' : 'Backfill EDMtrain Genres'}
              </button>
              <button
                disabled={busy}
                onClick={async ()=>{
                  try {
                    setBusy(true); setActionMsg('');
                    const r = await fetch('/api/admin/backfill-edmtrain-genres', { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ limit: 5000, batchSize: 200 }) });
                    const j = await r.json();
                    if (!r.ok || !j.ok) throw new Error(j.error || 'EDMtrain backfill failed');
                    setActionMsg(`EDMtrain NG backfill (5k) • total ${j.totalCandidates}, scanned ${j.scanned}, processed ${j.processed}, updated ${j.updated}`);
                    await loadData();
                  } catch (e) {
                    setActionMsg(`Error: ${e.message}`);
                  } finally {
                    setBusy(false);
                  }
                }}
                className="px-3 py-2 rounded-md text-sm"
                style={{background:'#0f1420',color:'#DADADA',border:'1px solid rgba(0,255,255,0.25)'}}
              >
                {busy ? 'Running…' : 'Backfill EDMtrain Genres 5k'}
              </button>
              {/* EDMtrain Runtime Toggle */}
              <RuntimeEdmtrainToggle />
              <button
                disabled={busy}
                onClick={async ()=>{
                  try {
                    setBusy(true); setActionMsg('Starting overwrite backfill…');
                    let cursor = null; let total=0, scanned=0, processed=0, updated=0; let rounds=0;
                    for (;;) {
                      rounds++;
                      const q = new URLSearchParams();
                      q.set('limit','600');
                      q.set('batchSize','80');
                      q.set('overwrite','true');
                      q.set('maxDurationMs','12000');
                      if (cursor) q.set('cursor', cursor);
                      const url = `/api/admin/backfill-edmtrain-genres?${q.toString()}`;
                      const r = await fetch(url, { method:'GET' });
                      const ct = r.headers.get('content-type') || '';
                      let j = null;
                      if (ct.includes('application/json')) j = await r.json();
                      else { const text = await r.text(); try { j = JSON.parse(text); } catch { throw new Error(`Unexpected response (round ${rounds})`); } }
                      if (!r.ok || !j?.ok) throw new Error(j?.error || `Round ${rounds} failed`);
                      total = j.totalCandidates || total; scanned += (j.scanned||0); processed += (j.processed||0); updated += (j.updated||0);
                      setActionMsg(`Overwrite backfill: rounds ${rounds}, scanned ${scanned}/${total}, processed ${processed}, updated ${updated}`);
                      await loadData();
                      if (!j.hasMore || !j.nextCursor) break;
                      cursor = j.nextCursor;
                      await new Promise(res=>setTimeout(res, 300));
                    }
                    setActionMsg(`EDMtrain NG backfill (overwrite) done • total ${total}, scanned ${scanned}, processed ${processed}, updated ${updated}`);
                  } catch (e) {
                    setActionMsg(`Error: ${e.message}`);
                  } finally {
                    setBusy(false);
                  }
                }}
                className="px-3 py-2 rounded-md text-sm"
                style={{background:'#0f1420',color:'#DADADA',border:'1px solid rgba(0,255,255,0.25)'}}
              >
                {busy ? 'Running…' : 'Backfill EDMtrain Genres (Overwrite 5k)'}
              </button>
              {actionMsg && <div className="text-xs" style={{color:'#9CA3AF'}}>{actionMsg}</div>}
            </div>
            {/* New grouped utilities */}
            <div className="mt-4 grid grid-cols-1 md:grid-cols-2 gap-3">
              {/* Seed Artist Genres */}
              <div className="p-3 rounded-md" style={{background:'#0f1420',border:'1px solid rgba(0,255,255,0.15)'}}>
                <div className="font-semibold mb-2" style={{color:'#E6E6E6'}}>Seed Artist Genres + Propagate</div>
                <form onSubmit={async (e)=>{
                  e.preventDefault(); if (busy) return; setBusy(true); setActionMsg('');
                  try {
                    const fd = new FormData(e.currentTarget);
                    const artist = String(fd.get('artist')||'').trim();
                    const genres = String(fd.get('genres')||'').split(',').map(s=>s.trim()).filter(Boolean);
                    const overwrite = fd.get('overwrite') === 'on';
                    const propagate = fd.get('propagate') !== 'off';
                    if (!artist || !genres.length) throw new Error('artist and genres required');
                    const r = await fetch('/api/admin/seed-artist-genres', { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ artist, genres, overwrite, propagate, upcomingOnly: true }) });
                    const j = await r.json();
                    if (!r.ok || !j.ok) throw new Error(j.error || 'Seed failed');
                    setActionMsg(`Seeded ${j.artist} • genres ${j.genres.join(', ')} • events updated ${j.eventsUpdated||0}`);
                    e.currentTarget.reset();
                    await loadData();
                  } catch (err) {
                    setActionMsg(`Error: ${err.message}`);
                  } finally { setBusy(false); }
                }}>
                  <div className="grid grid-cols-1 gap-2">
                    <input name="artist" placeholder="Artist name (e.g., POPOF)" className="px-2 py-1 rounded text-sm" style={{background:'#101522',color:'#E6E6E6',border:'1px solid rgba(0,255,255,0.2)'}} />
                    <input name="genres" placeholder="Genres (comma-separated)" className="px-2 py-1 rounded text-sm" style={{background:'#101522',color:'#E6E6E6',border:'1px solid rgba(0,255,255,0.2)'}} />
                    <div className="flex items-center gap-4 text-xs" style={{color:'#9CA3AF'}}>
                      <label className="inline-flex items-center gap-1"><input type="checkbox" name="overwrite" /> overwrite</label>
                      <label className="inline-flex items-center gap-1"><input type="checkbox" name="propagate" defaultChecked /> propagate to upcoming</label>
                    </div>
                    <div>
                      <button type="submit" disabled={busy} className="px-3 py-1 rounded text-sm" style={{background:'#122035',color:'#DADADA',border:'1px solid rgba(0,255,255,0.25)'}}>{busy ? 'Running…' : 'Seed + Propagate'}</button>
                    </div>
                  </div>
                </form>
              </div>

              {/* Backfill EveryNoise */}
              <div className="p-3 rounded-md" style={{background:'#0f1420',border:'1px solid rgba(0,255,255,0.15)'}}>
                <div className="font-semibold mb-2" style={{color:'#E6E6E6'}}>Backfill Artist Genres (EveryNoise)</div>
                <form onSubmit={async (e)=>{
                  e.preventDefault(); if (busy) return; setBusy(true); setActionMsg('');
                  try {
                    const fd = new FormData(e.currentTarget);
                    const artist = String(fd.get('en_artist')||'').trim();
                    const limit = Number(fd.get('en_limit')||'300');
                    const overwrite = fd.get('en_overwrite') === 'on';
                    const body = { limit, overwrite };
                    if (artist) body.artist = artist;
                    const r = await fetch('/api/admin/backfill-artist-genres-everynoise', { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify(body) });
                    const j = await r.json();
                    if (!r.ok || !j.ok) throw new Error(j.error || 'Backfill EN failed');
                    setActionMsg(`EN backfill • processed ${j.processed}, created ${j.created}, updated ${j.updated}, skipped ${j.skipped}`);
                    await loadData();
                  } catch (err) { setActionMsg(`Error: ${err.message}`); } finally { setBusy(false); }
                }}>
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
                    <input name="en_artist" placeholder="Target artist (optional)" className="px-2 py-1 rounded text-sm" style={{background:'#101522',color:'#E6E6E6',border:'1px solid rgba(0,255,255,0.2)'}} />
                    <input name="en_limit" defaultValue="300" inputMode="numeric" placeholder="Limit" className="px-2 py-1 rounded text-sm" style={{background:'#101522',color:'#E6E6E6',border:'1px solid rgba(0,255,255,0.2)'}} />
                    <label className="inline-flex items-center gap-1 text-xs" style={{color:'#9CA3AF'}}><input type="checkbox" name="en_overwrite" /> overwrite</label>
                  </div>
                  <div className="mt-2">
                    <button type="submit" disabled={busy} className="px-3 py-1 rounded text-sm" style={{background:'#122035',color:'#DADADA',border:'1px solid rgba(0,255,255,0.25)'}}>{busy ? 'Running…' : 'Run EN Backfill'}</button>
                  </div>
                </form>
              </div>

              {/* Recompute Audio Profiles */}
              <div className="p-3 rounded-md" style={{background:'#0f1420',border:'1px solid rgba(0,255,255,0.15)'}}>
                <div className="font-semibold mb-2" style={{color:'#E6E6E6'}}>Recompute Audio From Genres</div>
                <form onSubmit={async (e)=>{
                  e.preventDefault(); if (busy) return; setBusy(true); setActionMsg('');
                  try {
                    const fd = new FormData(e.currentTarget);
                    const limit = Number(fd.get('audio_limit')||'1000');
                    const overwrite = fd.get('audio_overwrite') === 'on';
                    const source = String(fd.get('audio_source')||'').trim();
                    const body = { limit, overwrite };
                    if (source) body.source = source;
                    const r = await fetch('/api/admin/recompute-event-audio', { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify(body) });
                    const j = await r.json();
                    if (!r.ok || !j.ok) throw new Error(j.error || 'Recompute audio failed');
                    setActionMsg(`Audio recompute • scanned ${j.scanned}, updated ${j.updated}`);
                    await loadData();
                  } catch (err) { setActionMsg(`Error: ${err.message}`); } finally { setBusy(false); }
                }}>
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
                    <input name="audio_limit" defaultValue="1000" inputMode="numeric" placeholder="Limit" className="px-2 py-1 rounded text-sm" style={{background:'#101522',color:'#E6E6E6',border:'1px solid rgba(0,255,255,0.2)'}} />
                    <input name="audio_source" placeholder="Source filter (optional)" className="px-2 py-1 rounded text-sm" style={{background:'#101522',color:'#E6E6E6',border:'1px solid rgba(0,255,255,0.2)'}} />
                    <label className="inline-flex items-center gap-1 text-xs" style={{color:'#9CA3AF'}}><input type="checkbox" name="audio_overwrite" /> overwrite</label>
                  </div>
                  <div className="mt-2">
                    <button type="submit" disabled={busy} className="px-3 py-1 rounded text-sm" style={{background:'#122035',color:'#DADADA',border:'1px solid rgba(0,255,255,0.25)'}}>{busy ? 'Running…' : 'Recompute Audio'}</button>
                  </div>
                </form>
              </div>

              {/* Apply Link Enrichment */}
              <div className="p-3 rounded-md" style={{background:'#0f1420',border:'1px solid rgba(0,255,255,0.15)'}}>
                <div className="font-semibold mb-2" style={{color:'#E6E6E6'}}>Apply Link Enrichment</div>
                <form onSubmit={async (e)=>{
                  e.preventDefault(); if (busy) return; setBusy(true); setActionMsg('');
                  try {
                    const fd = new FormData(e.currentTarget);
                    const url = String(fd.get('link_url')||'').trim();
                    const overwrite = fd.get('link_overwrite') === 'on';
                    if (!url) throw new Error('URL required');
                    const r = await fetch('/api/admin/apply-link-enrichment', { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ url, overwrite }) });
                    const j = await r.json();
                    if (!r.ok || !j.ok) throw new Error(j.error || 'Apply link failed');
                    const add = j.applied?.genres?.length ? ` • genres ${j.applied.genres.join(', ')}` : '';
                    setActionMsg(`Applied link enrichment • updated ${j.updated}${add}`);
                    e.currentTarget.reset();
                    await loadData();
                  } catch (err) { setActionMsg(`Error: ${err.message}`); } finally { setBusy(false); }
                }}>
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
                    <input name="link_url" placeholder="Event URL" className="px-2 py-1 rounded text-sm" style={{background:'#101522',color:'#E6E6E6',border:'1px solid rgba(0,255,255,0.2)'}} />
                    <label className="inline-flex items-center gap-1 text-xs self-center" style={{color:'#9CA3AF'}}><input type="checkbox" name="link_overwrite" /> overwrite</label>
                    <div className="self-center text-[11px]" style={{color:'#8B93A6'}}>Adds canonical URL, merges genres, recomputes baseline audio</div>
                  </div>
                  <div className="mt-2">
                    <button type="submit" disabled={busy} className="px-3 py-1 rounded text-sm" style={{background:'#122035',color:'#DADADA',border:'1px solid rgba(0,255,255,0.25)'}}>{busy ? 'Running…' : 'Apply'}</button>
                  </div>
                </form>
              </div>
            </div>
            </details>
          </section>
          {/* Removed duplicate Collections KPIs to avoid hierarchy confusion */}

          <section className="rounded-md p-4" style={{background:'#0c0d14', border:'1px solid rgba(0,255,255,0.15)'}}>
            <h3 className="text-lg mb-2" style={{color:'#DADADA'}}>URL / Title Checker</h3>
              <form onSubmit={runLookup} className="space-y-2">
                <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
                  <input value={lookupUrl} onChange={e=>setLookupUrl(e.target.value)} placeholder="Event URL" className="w-full px-2 py-1 rounded text-sm" style={{background:'#101522',color:'#E6E6E6',border:'1px solid rgba(0,255,255,0.2)'}} />
                  <input value={lookupTitle} onChange={e=>setLookupTitle(e.target.value)} placeholder="Title / Name" className="w-full px-2 py-1 rounded text-sm" style={{background:'#101522',color:'#E6E6E6',border:'1px solid rgba(0,255,255,0.2)'}} />
                  <input value={lookupCity} onChange={e=>setLookupCity(e.target.value)} placeholder="City (default Toronto)" className="w-full px-2 py-1 rounded text-sm" style={{background:'#101522',color:'#E6E6E6',border:'1px solid rgba(0,255,255,0.2)'}} />
                </div>
                <div className="flex items-center gap-2">
                  <button type="submit" disabled={lookupLoading} className="px-3 py-1 rounded text-sm" style={{background:'#0f1420',color:'#DADADA',border:'1px solid rgba(0,255,255,0.25)'}}>{lookupLoading ? 'Searching…' : 'Lookup'}</button>
                  <button type="button" disabled={lookupLoading} onClick={()=>{setLookupUrl('');setLookupTitle('');setLookupResults(null);setLookupErr(null);}} className="px-3 py-1 rounded text-sm" style={{background:'#0f1420',color:'#9CA3AF',border:'1px solid rgba(0,255,255,0.15)'}}>Reset</button>
                  {lookupErr && <div className="text-xs" style={{color:'#d39292'}}>{lookupErr}</div>}
                  {lookupResults && <div className="text-xs" style={{color:'#7a8aa0'}}>{lookupResults.count} result(s)</div>}
                </div>
              </form>
              {lookupResults && Array.isArray(lookupResults.results) && (
                <div className="mt-3 space-y-2">
                  {lookupResults.results.map((r,i)=>(
                    <div key={i} className="p-2 rounded" style={{background:'#101522',border:'1px solid rgba(0,255,255,0.15)'}}>
                      <div className="flex items-center justify-between gap-3">
                        <div className="flex-1">
                          <div className="text-sm font-semibold" style={{color:'#E6E6E6'}}>{r.name || '—'}</div>
                          <div className="text-xs" style={{color:'#9CA3AF'}}>{r.city || '—'} • {r.date ? new Date(r.date).toLocaleString() : '—'} • score {r.score} {r.hardCap ? '• hardCap' : ''}</div>
                          <div className="text-xs" style={{color:'#7a8aa0'}}>{r.venueName || 'Unknown venue'}</div>
                          {r.url && <a href={r.url} target="_blank" rel="noreferrer" className="text-xs break-all" style={{color:'#00d1ff'}}>{r.url}</a>}
                        </div>
                        <div className="text-xs" style={{color:'#8B93A6', minWidth:200}}>
                          <div>Classification: {summarizeClassification(r.classification)}</div>
                          {r.classification && (
                            <details className="mt-2">
                              <summary className="cursor-pointer" style={{color:'#00d1ff'}}>Diagnostics</summary>
                              <div className="mt-1" style={{color:'#9CA3AF'}}>
                                artistsCount: {typeof r.artistsCount==='number'? r.artistsCount : '—'} • genresCount: {typeof r.genresCount==='number'? r.genresCount : '—'}<br/>
                                hasEDMGenre: {String(r.classification?.hasEDMGenre)} • hasNonEDMGenre: {String(r.classification?.hasNonEDMGenre)} • musicHint: {String(r.classification?.hasMusicHint)}<br/>
                                reasons: {(Array.isArray(r.classification?.reasons) && r.classification.reasons.length) ? r.classification.reasons.join(', ') : '—'}
                                <div className="mt-2" style={{color:'#7a8aa0'}}>
                                  <div>Match:</div>
                                  <div className="text-[11px]">
                                    matched fields: {r.match && r.match.matched ? Object.keys(r.match.matched).join(', ') : '—'}<br/>
                                    upcoming filter matched: {String(r?.match?.upcoming)} • fallback used: {String(lookupResults?.usedFallback)}<br/>
                                    sourceId: {r?.identifiers?.sourceId || '—'} • ext: {r?.identifiers?.externalIds ? Object.entries(r.identifiers.externalIds).map(([k,v])=>`${k}:${v}`).join(', ') : '—'}
                                  </div>
                                </div>
                              </div>
                            </details>
                          )}
                        </div>
                      </div>
                      {/* Compare Panel */}
                      <details className="mt-3">
                        <summary className="cursor-pointer" style={{color:'#00d1ff'}}>Compare: Event • User Profile • Match</summary>
                        <div className="mt-2 p-2 rounded" style={{background:'#0f1420',border:'1px solid rgba(0,255,255,0.15)'}}>
                          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                            <div>
                              <div className="font-semibold mb-1" style={{color:'#E6E6E6'}}>Event</div>
                              <div className="text-[12px]" style={{color:'#9CA3AF'}}>
                                Genres: {(r?.classification?.displayGenres||[]).filter(x=>String(x).toLowerCase()!=='edm').join(', ')||'—'}<br/>
                                Lineup: {(Array.isArray(r.artists)? r.artists: []).map(a=>{
                                  const n = a?.name || a; const h = a && typeof a==='object' && a.headliner ? ' (headliner)' : ''; return n ? `${n}${h}` : null;
                                }).filter(Boolean).join(', ') || '—'}<br/>
                                Provider: {r?.classification?.provider || '—'}<br/>
                                Venue: {r.venueName || '—'}<br/>
                                Audio: {(() => { const ap = r?.musicApiData?.audioProfile; if (!ap || Object.keys(ap).length===0) return 'not enriched'; const e=Math.round((ap.energy??0)*100), d=Math.round((ap.danceability??0)*100), v=Math.round((ap.valence??0)*100), a = ap.acousticness!=null?` • acoustic ${Math.round(ap.acousticness*100)}`:''; return `energy ${e} • dance ${d} • valence ${v}${a}`; })()}<br/>
                                Similar: {Array.isArray(r?.musicApiData?.recommendations?.similarArtists) && r.musicApiData.recommendations.similarArtists.length ? r.musicApiData.recommendations.similarArtists.slice(0,5).join(', ') : '—'}
                              </div>
                            </div>
                            <div>
                              <div className="font-semibold mb-1" style={{color:'#E6E6E6'}}>User Profile (edit to simulate score)</div>
                              <SimulatedUserForm baseUrl={r.url} baseTitle={r.name} baseCity={lookupCity || 'Toronto'} />
                            </div>
                            <div>
                              <div className="font-semibold mb-1" style={{color:'#E6E6E6'}}>Match</div>
                              <SimulatedMatchView baseUrl={r.url} baseTitle={r.name} baseCity={lookupCity || 'Toronto'} />
                            </div>
                          </div>
                          {/* Duplicate Diagnostics removed to reduce clutter */}
                        </div>
                      </details>
                    </div>
                  ))}
                </div>
              )}
          </section>
          
        </div>
      )}
    </div>
  );
}
