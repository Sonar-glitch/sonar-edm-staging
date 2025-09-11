import { useEffect, useMemo, useRef, useState } from 'react';

export default function UserEventSuggestForm({ onSuccess, onClose, defaultCity }) {
  const [form, setForm] = useState({
    title: '',
    date: '',
    venueName: '',
  address: '',
    city: defaultCity || '',
  region: '',
  country: '',
    ticketUrl: '',
    artists: '',
    genres: '', // kept in state but auto-managed; manual entry gated
    links: { spotify: '', soundcloud: '', other: '' },
  });
  const [confirmUnknown, setConfirmUnknown] = useState({ open: false, names: [] });
  const [active, setActive] = useState('ticketUrl'); // ticketUrl -> venueName -> date -> artists -> genres
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [ok, setOk] = useState(false);
  const [linkStatus, setLinkStatus] = useState({ state: 'idle' });

  const [venueHints, setVenueHints] = useState([]);
  const [artistHints, setArtistHints] = useState([]);
  const [genreHints, setGenreHints] = useState([]);
  const [autoGenres, setAutoGenres] = useState([]);
  const [manualGenreMode, setManualGenreMode] = useState(false);
  const lastValidatedUrlRef = useRef('');

  // Refs for progressive focus
  const urlRef = useRef(null);
  const venueRef = useRef(null);
  const dateRef = useRef(null);
  const artistsRef = useRef(null);
  const genresRef = useRef(null);

  // Button styles (standardized)
  const primaryBtnStyle = {
    background: 'linear-gradient(#15151b,#15151b) padding-box, linear-gradient(135deg,#FF2A7F,#00CFFF) border-box',
    border: '1px solid transparent',
    color:'#E0E6FF',
    borderRadius: 9999
  };
  const ghostBtnStyle = {
    background:'#15151F',
    border:'1px solid rgba(255,255,255,0.1)',
    color:'#DADADA',
    borderRadius: 9999
  };

  const inputStyle = (name) => ({
    background:'#15151F',
    color:'#DADADA',
    borderColor: active===name ? 'rgba(0,255,255,0.6)' : 'rgba(0,255,255,0.2)',
    boxShadow: active===name ? '0 0 0 3px rgba(0,255,255,0.15)' : 'none'
  });

  // Small debounce util
  const debounceRef = useRef({});
  const debounced = (key, fn, wait = 250) => {
    return (...args) => {
      clearTimeout(debounceRef.current[key]);
      debounceRef.current[key] = setTimeout(() => fn(...args), wait);
    };
  };

  const fetchVenueHints = useMemo(() => debounced('venues', async (q, city) => {
    if (!q?.trim()) return setVenueHints([]);
    try {
      const r = await fetch(`/api/search/venues?q=${encodeURIComponent(q)}&city=${encodeURIComponent(city||'')}&limit=8`);
      const d = await r.json();
      setVenueHints(Array.isArray(d.items) ? d.items : []);
    } catch { setVenueHints([]); }
  }, 200), []);

  const fetchArtistHints = useMemo(() => debounced('artists', async (q) => {
    if (!q?.trim()) return setArtistHints([]);
    try {
      // Primary in-house search
      const r = await fetch(`/api/search/artists?q=${encodeURIComponent(q)}&limit=8`);
      const d = await r.json();
      let items = Array.isArray(d.items) ? d.items : [];

      // If too few results, optionally hit a secondary aggregator endpoint if available
      if (items.length < 3) {
        try {
          const r2 = await fetch(`/api/search/artists?q=${encodeURIComponent(q)}&limit=12&source=expanded`);
          const d2 = await r2.json();
          const more = Array.isArray(d2.items) ? d2.items : [];
          // Merge unique by name
          const map = new Map();
          [...items, ...more].forEach(a => { if (a?.name) map.set(a.name.toLowerCase(), a); });
          items = Array.from(map.values());
        } catch {}
      }
      setArtistHints(items);
    } catch { setArtistHints([]); }
  }, 220), []);

  const fetchGenreHints = useMemo(() => debounced('genres', async (q) => {
    // Do not pre-list genres; only suggest when user types or manual mode is on
    const query = (q || '').trim();
    if (!manualGenreMode || query.length < 2) { setGenreHints([]); return; }
    try {
      const r = await fetch(`/api/search/genres?q=${encodeURIComponent(query)}`);
      const d = await r.json();
      setGenreHints(d.items || []);
    } catch { setGenreHints([]); }
  }, 120), [manualGenreMode]);

  useEffect(() => { fetchVenueHints(form.venueName, form.city); }, [form.venueName, form.city, fetchVenueHints]);
  useEffect(() => { fetchArtistHints(form.artists); }, [form.artists, fetchArtistHints]);
  useEffect(() => { fetchGenreHints(form.genres); }, [form.genres, fetchGenreHints]);

  // Derive genres from typed artists automatically (best-effort, controlled list)
  useEffect(() => {
    const run = async () => {
      const names = form.artists.split(',').map(s=>s.trim()).filter(Boolean);
      if (names.length === 0) { setAutoGenres([]); return; }
      const set = new Set();
      for (const name of Array.from(new Set(names)).slice(0,5)) {
        try {
          const r = await fetch(`/api/search/genres?q=${encodeURIComponent(name)}&mode=from-artist`);
          const d = await r.json();
          (Array.isArray(d.items) ? d.items : []).slice(0,6).forEach(g=>set.add(g));
        } catch {}
      }
      setAutoGenres(Array.from(set).slice(0,8));
      // If user hasn't typed genres manually, keep the form.genres in sync
      if (!manualGenreMode) {
        setForm(prev => ({ ...prev, genres: prev.genres || Array.from(set).slice(0,6).join(', ') }));
      }
    };
    run();
  }, [form.artists, manualGenreMode]);

  const validateLink = async (url) => {
    if (!url) { setLinkStatus({ state: 'idle' }); return; }
    try {
      setLinkStatus({ state: 'checking' });
      lastValidatedUrlRef.current = url;
  const resp = await fetch('/api/events/validate-link', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ url }) });
      const data = await resp.json();
      if (resp.ok && data.isValid) {
        if (lastValidatedUrlRef.current !== url) return; // ignore stale results
        setLinkStatus({ state: 'ok', details: data });
        // Advance focus to venue after successful verification
        setActive('venueName');
        setTimeout(()=>venueRef.current?.focus(), 0);
        // Auto-fill known fields from details if empty
  const d = data.details || {};
        const isBlocked = !!d.blocked;
        // If blocked by source (e.g., RA captcha), avoid filling misleading defaults
        // and show a subtle hint via linkStatus only (UI text can leverage this state)
        if (isBlocked) {
          // Clear well-known geo defaults injected by IP providers (e.g., Ashburn) if untouched
          setForm(prev => ({
            ...prev,
            title: prev.title, // don't override
            city: (prev.city && prev.city.toLowerCase() === 'ashburn') ? '' : prev.city
          }));
        }
  if (d && (d.title || d.date || d.venueName || (Array.isArray(d.artists) && d.artists.length) || d.city || d.address)) {
          setForm(prev => ({
            ...prev,
            title: prev.title || (!isBlocked && d.title) || prev.title,
      date: prev.date || (d.dateISO ? d.dateISO : (d.date ? d.date.slice(0,16) : prev.date)),
            venueName: prev.venueName || (!isBlocked && d.venueName) || prev.venueName,
            address: prev.address || (!isBlocked && (d.address || d.streetAddress)) || prev.address,
            city: prev.city || (!isBlocked && d.city) || prev.city,
            region: prev.region || d.region || prev.region,
            country: prev.country || d.country || prev.country,
            artists: prev.artists || (
              Array.isArray(d.artistNames) ? d.artistNames.join(', ') : (
                Array.isArray(d.artists) ? d.artists.map(a => typeof a === 'string' ? a : (a?.name||'')).filter(Boolean).join(', ') : prev.artists
              )
            )
          }));

          // If we auto-filled artists and genres are empty, try fetching genres from our collections
          try {
            const names = Array.isArray(d.artistNames) ? d.artistNames : (Array.isArray(d.artists) ? d.artists.map(a => typeof a === 'string' ? a : a?.name).filter(Boolean) : []);
            if (names.length) {
              const unique = Array.from(new Set(names.map(n => String(n).trim()).filter(Boolean)));
              // Query up to first 3 artists for genres
              const genreSet = new Set();
              for (const name of unique.slice(0,3)) {
                try {
                  const r = await fetch(`/api/search/genres?q=${encodeURIComponent(name)}&mode=from-artist`);
                  const g = await r.json();
                  const arr = Array.isArray(g.items) ? g.items : [];
                  arr.slice(0,5).forEach(x => genreSet.add(x));
                } catch {}
              }
              const genreList = Array.from(genreSet).slice(0,6).join(', ');
              if (genreList && !manualGenreMode) {
                setAutoGenres(Array.from(genreSet).slice(0,8));
                setForm(prev => ({ ...prev, genres: prev.genres || genreList }));
              }
            }
          } catch {}

          // If page contained global links and our inputs are empty, add them
          try {
            if (d.links) {
              setForm(prev => ({ ...prev, links: {
                spotify: prev.links.spotify || d.links.spotify || '',
                soundcloud: prev.links.soundcloud || d.links.soundcloud || '',
                other: prev.links.other
              }}));
            }
          } catch {}
  }
      }
  else setLinkStatus({ state: 'bad', details: data });
    } catch (e) { setLinkStatus({ state: 'bad', details: { error: e.message } }); }
  };

  // Debounced auto-validate on ticketUrl change
  useEffect(() => {
    const u = (form.ticketUrl || '').trim();
    if (!u) { setLinkStatus({ state: 'idle' }); return; }
    const h = setTimeout(() => { validateLink(u); }, 600);
    return () => clearTimeout(h);
  }, [form.ticketUrl]);

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true); setError(null); setOk(false);
    try {
      if (form.ticketUrl) {
        await validateLink(form.ticketUrl);
        if (linkStatus.state !== 'ok') throw new Error('Please provide a valid event/ticket link');
      }
      // Require at least one artist or one genre (controlled list)
      const artistArr = form.artists.split(',').map(s=>s.trim()).filter(Boolean);
      let genreArr = form.genres.split(',').map(s=>s.trim()).filter(Boolean);
      if (genreArr.length === 0 && autoGenres.length) genreArr = autoGenres;
      if (artistArr.length === 0 && genreArr.length === 0) {
        throw new Error('Please add at least one artist or select 1–3 genres');
      }
      const payload = {
        ...form,
        artists: artistArr,
        genres: genreArr
      };
      const resp = await fetch('/api/events/submit', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data?.message || data?.error || 'Submit failed');
      setOk(true);
      setForm({ title: '', date: '', venueName: '', address: '', city: defaultCity || '', region: '', country: '', ticketUrl: '', artists: '', genres: '', links: { spotify: '', soundcloud: '', other: '' } });
      setAutoGenres([]);
      setManualGenreMode(false);
      setActive('ticketUrl');
      onSuccess && onSuccess(data);
    } catch (e) { setError(e.message); }
    finally { setBusy(false); }
  };

  // Focus advance rules
  useEffect(()=>{
    if (active==='ticketUrl') setTimeout(()=>urlRef.current?.focus(), 0);
    if (active==='venueName') setTimeout(()=>venueRef.current?.focus(), 0);
    if (active==='date') setTimeout(()=>dateRef.current?.focus(), 0);
    if (active==='artists') setTimeout(()=>artistsRef.current?.focus(), 0);
    if (active==='genres') setTimeout(()=>genresRef.current?.focus(), 0);
  }, [active]);

  // Auto-advance when fields are accepted
  useEffect(()=>{
    if (active==='venueName') return; // already here
    if (linkStatus.state==='ok' && active==='ticketUrl') {
      setActive('venueName');
    }
  }, [linkStatus.state, active]);
  useEffect(()=>{
    if (active==='venueName' && form.venueName.trim().length>=2) {
      setActive('date');
    }
  }, [form.venueName, active]);
  useEffect(()=>{
    if (active==='date' && (form.date||'').trim()) {
      setActive('artists');
    }
  }, [form.date, active]);

  async function confirmArtistsThenAdvance() {
    const names = Array.from(new Set(form.artists.split(',').map(s=>s.trim()).filter(Boolean)));
    if (names.length===0) { setActive('genres'); return; }
    try {
      const unknown = [];
      for (const n of names.slice(0,5)) {
        try {
          const r = await fetch(`/api/search/artists?q=${encodeURIComponent(n)}&limit=1`);
          const d = await r.json();
          const items = Array.isArray(d?.items) ? d.items : [];
          const match = items.find(a => (a?.name || '').toLowerCase() === n.toLowerCase());
          if (!match) unknown.push(n);
        } catch { unknown.push(n); }
      }
      if (unknown.length) { setConfirmUnknown({ open:true, names: unknown }); return; }
      setActive('genres');
    } catch { setActive('genres'); }
  }

  return (
    <form onSubmit={submit} className="space-y-4" style={{
      background: 'rgba(21,21,31,0.85)',
      backdropFilter: 'blur(20px)',
      border: '1px solid rgba(0,255,255,0.12)',
      boxShadow: '0 8px 32px rgba(0,0,0,0.3), inset 0 1px 0 rgba(255,255,255,0.06)',
      borderRadius: 14,
      padding: 16
    }}>
      <div className="flex items-start justify-between">
        <h3 className="text-base font-semibold" style={{color:'#DADADA'}}>Suggest an Event</h3>
        <button type="button" onClick={() => onClose?.()} aria-label="Close add event panel"
          className="btn btn-xs" style={primaryBtnStyle}>Close</button>
      </div>
      {/* Event / ticket link */}
      <div>
        <label className="text-sm mb-1 block" style={{color:'#9CA3AF'}}>Event / ticket link</label>
        <input ref={urlRef} onFocus={()=>setActive('ticketUrl')} aria-label="Ticket URL" autoFocus className={`input input-bordered w-full ${linkStatus.state==='ok' ? 'input-success' : linkStatus.state==='bad' ? 'input-error' : ''}`} style={inputStyle('ticketUrl')} placeholder="https://ra.co/events/123456 or Eventbrite/DICE/etc" value={form.ticketUrl} onChange={e=>{ setForm({...form, ticketUrl:e.target.value}); }} onBlur={e=>validateLink(e.target.value)} />
        <div className="text-xs mt-1 flex items-center gap-3">
          {linkStatus.state==='checking' && <span style={{color:'#00CFFF'}}>Validating link…</span>}
          {linkStatus.state==='ok' && <span style={{color:'#22c55e'}}>Looks good ✅</span>}
          {linkStatus.state==='bad' && <span style={{color:'#ef4444'}}>We couldn’t verify this as an event link</span>}
          {/* Offer robust fetch if source is blocked */}
          {linkStatus?.details?.details?.blocked && (
            <button type="button" onClick={async ()=>{
              try {
                setLinkStatus({ state: 'checking' });
                const resp = await fetch('/api/events/validate-link', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ url: form.ticketUrl, mode: 'robust' }) });
                const data = await resp.json();
                if (resp.ok && data.isValid) {
                  setLinkStatus({ state: 'ok', details: data });
                  const d = data.details || {};
                  const isBlocked = !!d.blocked;
                  if (d && (d.title || d.date || d.venueName || (Array.isArray(d.artists) && d.artists.length) || d.city || d.address)) {
                    setForm(prev => ({
                      ...prev,
                      title: prev.title || (!isBlocked && d.title) || prev.title,
                      date: prev.date || (d.dateISO ? d.dateISO : (d.date ? d.date.slice(0,16) : prev.date)),
                      venueName: prev.venueName || (!isBlocked && d.venueName) || prev.venueName,
                      address: prev.address || (!isBlocked && (d.address || d.streetAddress)) || prev.address,
                      city: prev.city || (!isBlocked && d.city) || prev.city,
                      region: prev.region || d.region || prev.region,
                      country: prev.country || d.country || prev.country,
                      artists: prev.artists || (
                        Array.isArray(d.artistNames) ? d.artistNames.join(', ') : (
                          Array.isArray(d.artists) ? d.artists.map(a => typeof a === 'string' ? a : (a?.name||'')).filter(Boolean).join(', ') : prev.artists
                        )
                      )
                    }));
                  }
                } else {
                  setLinkStatus({ state: 'bad', details: data });
                }
              } catch (e) {
                setLinkStatus({ state: 'bad', details: { error: e.message } });
              }
            }} className="btn btn-xs" style={primaryBtnStyle}>Try robust fetch</button>
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        <div className="relative md:col-span-2">
          <input ref={venueRef} onFocus={()=>setActive('venueName')} aria-label="Venue name" className="input input-bordered w-full" style={inputStyle('venueName')} placeholder="Venue name" value={form.venueName} onChange={e=>setForm({...form, venueName:e.target.value})} onBlur={()=>{ if (form.venueName.trim()) setActive('date'); }} />
          {venueHints.length > 0 && (
            <ul className="absolute z-10 mt-1 w-full rounded-lg shadow max-h-48 overflow-auto" style={{background:'#15151F', border:'1px solid rgba(0,255,255,0.2)'}}>
              {venueHints.map(v => (
                <li key={`${v.name}-${v.city}`}>
                  <button type="button" className="btn btn-ghost btn-sm w-full justify-start" onClick={()=>{ setForm({...form, venueName: v.name, city: v.city || form.city}); setVenueHints([]); setActive('date'); setTimeout(()=>dateRef.current?.focus(),0); }}>
                    <span className="text-left" style={{color:'#DADADA'}}>{v.name}{v.city?`, ${v.city}`:''}</span>
                    <span className="ml-auto text-xs" style={{color:'#888'}}>{v.count || ''}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>

        <input aria-label="Address" className="input input-bordered w-full" style={inputStyle('address')} placeholder="Street address (optional)" value={form.address} onFocus={()=>setActive('address')} onChange={e=>setForm({...form, address:e.target.value})} />
        <input aria-label="City" className="input input-bordered w-full" style={inputStyle('city')} placeholder="City" value={form.city} onFocus={()=>setActive('city')} onChange={e=>setForm({...form, city:e.target.value})} />
        <input aria-label="Region" className="input input-bordered w-full" style={inputStyle('region')} placeholder="State/Region (optional)" value={form.region} onFocus={()=>setActive('region')} onChange={e=>setForm({...form, region:e.target.value})} />
        <input aria-label="Country" className="input input-bordered w-full" style={inputStyle('country')} placeholder="Country (optional)" value={form.country} onFocus={()=>setActive('country')} onChange={e=>setForm({...form, country:e.target.value})} />

        <input ref={dateRef} onFocus={()=>setActive('date')} aria-label="Event date" className="input input-bordered w-full" style={inputStyle('date')} type="datetime-local" value={form.date} onChange={e=>setForm({...form, date:e.target.value})} />
        <input aria-label="Event title" className="input input-bordered w-full" style={inputStyle('title')} placeholder="Event title (optional)" value={form.title} onFocus={()=>setActive('title')} onChange={e=>setForm({...form, title:e.target.value})} />

        <input ref={artistsRef} onFocus={()=>setActive('artists')} onBlur={confirmArtistsThenAdvance} aria-label="Artists" className="input input-bordered w-full md:col-span-2" style={inputStyle('artists')} placeholder="Artists (comma separated)" value={form.artists} onChange={e=>setForm({...form, artists:e.target.value})} />
        {artistHints.length>0 && (
          <div className="md:col-span-2 -mt-2">
            <div className="flex gap-2 flex-wrap">
              {artistHints.map(a => (
                <button type="button" key={a.name} onClick={()=>{
                  const set = new Set(form.artists.split(',').map(s=>s.trim()).filter(Boolean));
                  set.add(a.name);
                  const nextArtists = Array.from(set).join(', ');
                  const apply = (autoGenres=[]) => setForm({
                    ...form,
                    artists: nextArtists,
                    genres: form.genres || autoGenres.slice(0,3).join(', '),
                    links: { ...form.links, spotify: form.links.spotify || a.links?.spotify, soundcloud: form.links.soundcloud || a.links?.soundcloud }
                  });
                  if (!form.genres && Array.isArray(a.genres) && a.genres.length) {
                    apply(a.genres);
                  } else if (!form.genres) {
                    fetch(`/api/search/genres?q=${encodeURIComponent(a.name)}&mode=from-artist`).then(r=>r.json()).then(g=>{
                      const arr = Array.isArray(g.items)?g.items:[];
                      apply(arr);
                    }).catch(()=>apply([]));
                  } else {
                    apply([]);
                  }
                  setActive('genres'); setTimeout(()=>genresRef.current?.focus(),0);
                }} className="px-2 py-1 rounded-full" style={{
                  background:'#0b1220',
                  color:'#9bd3ff',
                  border:'1px solid rgba(0,207,255,0.25)'
                }}>
                  + {a.name}
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Genres */}
        <div className="md:col-span-2">
          <div className="flex items-center justify-between mb-1">
            <label className="text-sm" style={{color:'#9CA3AF'}}>Genres</label>
            <button type="button" className="text-xs underline" style={{color:'#9bd3ff'}} onClick={()=>{ setManualGenreMode(v=>!v); setTimeout(()=>genresRef.current?.focus(),0); setActive('genres'); }}>
              {manualGenreMode ? 'Use auto genres' : 'Add genres manually'}
            </button>
          </div>
          {!manualGenreMode && (
            <div className="flex gap-2 flex-wrap">
              {(autoGenres.length ? autoGenres : (form.genres? form.genres.split(',').map(s=>s.trim()).filter(Boolean):[])).slice(0,8).map(g => (
                <span key={g} className="px-2 py-1 rounded-full" style={{background:'#111827', color:'#00FFFF', border:'1px solid rgba(0,255,255,0.2)'}}>{g}</span>
              ))}
              {autoGenres.length===0 && <span className="text-xs" style={{color:'#666'}}>Add artists to auto-detect genres</span>}
            </div>
          )}
          {manualGenreMode && (
            <div>
              <input ref={genresRef} onFocus={()=>setActive('genres')} aria-label="Genres" className="input input-bordered w-full" style={inputStyle('genres')} placeholder="Type to search allowed genres" value={form.genres} onChange={e=>setForm({...form, genres:e.target.value})} />
              {genreHints.length>0 && (
                <div className="-mt-2 flex gap-2 flex-wrap">
                  {genreHints.slice(0,8).map(g => (
                    <button type="button" key={g} onClick={()=>{
                      const set = new Set(form.genres.split(',').map(s=>s.trim()).filter(Boolean));
                      set.add(g);
                      setForm({...form, genres: Array.from(set).join(', ')});
                    }} className="px-2 py-1 rounded-full" style={{background:'#111827', color:'#00FFFF', border:'1px solid rgba(0,255,255,0.2)'}}>
                      + {g}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Extra links and submit */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
        <input aria-label="Spotify link" className="input input-bordered w-full" style={inputStyle('spotify')} placeholder="Spotify link (optional)" value={form.links.spotify} onFocus={()=>setActive('spotify')} onChange={e=>setForm({...form, links:{...form.links, spotify:e.target.value}})} />
        <input aria-label="SoundCloud link" className="input input-bordered w-full" style={inputStyle('soundcloud')} placeholder="SoundCloud link (optional)" value={form.links.soundcloud} onFocus={()=>setActive('soundcloud')} onChange={e=>setForm({...form, links:{...form.links, soundcloud:e.target.value}})} />
        <input aria-label="Other link" className="input input-bordered w-full" style={inputStyle('other')} placeholder="Other audio/link (optional)" value={form.links.other} onFocus={()=>setActive('other')} onChange={e=>setForm({...form, links:{...form.links, other:e.target.value}})} />
      </div>
      <div className="flex items-center gap-3">
        <button className={`btn ${busy ? 'loading' : ''}`} style={primaryBtnStyle} disabled={busy}>Submit event</button>
        {error && <div className="text-sm" style={{color:'#ef4444'}}>{error}</div>}
        {ok && <div className="text-sm" style={{color:'#22c55e'}}>Thanks! We’ll review and publish it shortly.</div>}
      </div>

      {/* Unknown artist confirmation dialog */}
      {confirmUnknown.open && (
        <div role="dialog" aria-modal="true" className="fixed inset-0 z-50 flex items-center justify-center" style={{background:'rgba(0,0,0,0.5)'}}>
          <div className="p-4" style={{
            background:'#0c0d14',
            border:'1px solid rgba(0,255,255,0.2)',
            borderRadius:12,
            width:'min(520px, 92vw)'
          }}>
            <div className="mb-2 text-sm" style={{color:'#DADADA'}}>We couldn’t find these artist names. Use as typed?</div>
            <div className="mb-3 flex gap-2 flex-wrap">
              {confirmUnknown.names.map(n => (
                <span key={n} className="px-2 py-1 rounded-full" style={{background:'#111827', color:'#9bd3ff', border:'1px solid rgba(0,207,255,0.25)'}}>{n}</span>
              ))}
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={()=>setConfirmUnknown({ open:false, names:[] })} className="btn btn-sm" style={ghostBtnStyle}>Go back</button>
              <button type="button" onClick={()=>{ setConfirmUnknown({ open:false, names:[] }); setActive('genres'); setTimeout(()=>genresRef.current?.focus(),0); }} className="btn btn-sm" style={primaryBtnStyle}>Use anyway</button>
            </div>
          </div>
        </div>
      )}

      {linkStatus.state==='ok' && (
        <div className="text-xs -mt-2" style={{color:'#9CA3AF'}}>
          {(!form.artists || (!form.genres && autoGenres.length===0)) && 'Tip: start typing artist names — we’ll auto-suggest and fill their genres when possible.'}
        </div>
      )}
    </form>
  );
}
