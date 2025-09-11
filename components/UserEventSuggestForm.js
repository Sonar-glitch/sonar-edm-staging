import { useEffect, useMemo, useRef, useState } from 'react';
import { primaryBtnStyle, ghostBtnStyle, inputStyle as themedInputStyle } from './ui/theme';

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
    genres: '',
    startTime: '', // HH:MM (24h)
    endTime: '',   // optional HH:MM
    links: { spotify: '', soundcloud: '', other: '' },
  });
  const [confirmUnknown, setConfirmUnknown] = useState({ open: false, names: [] });
  const [active, setActive] = useState('ticketUrl'); // ticketUrl -> venueName -> address -> date/time -> artists -> genres
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [ok, setOk] = useState(false);
  const [linkStatus, setLinkStatus] = useState({ state: 'idle' });
  const [ackUnknownArtists, setAckUnknownArtists] = useState(false);
  const [errors, setErrors] = useState({}); // fieldName -> message

  const [venueHints, setVenueHints] = useState([]);
  const [addressHints, setAddressHints] = useState([]);
  const [artistHints, setArtistHints] = useState([]);
  const [genreHints, setGenreHints] = useState([]);
  const [autoGenres, setAutoGenres] = useState([]);
  const lastValidatedUrlRef = useRef('');

  // Refs for progressive focus
  const urlRef = useRef(null);
  const venueRef = useRef(null);
  const addressRef = useRef(null);
  const dateRef = useRef(null);
  const startRef = useRef(null);
  const endRef = useRef(null);
  const artistsRef = useRef(null);
  const genresRef = useRef(null);

  // Styles
  const inputClass = (name) => `input input-bordered w-full ${errors[name] ? 'input-error' : ''}`;
  const inputStyle = (name) => themedInputStyle(active, name);

  // Small debounce util
  const debounceRef = useRef({});
  const debounced = (key, fn, wait = 250) => {
    return (...args) => {
      clearTimeout(debounceRef.current[key]);
      debounceRef.current[key] = setTimeout(() => fn(...args), wait);
    };
  };

  const fetchVenueHints = useMemo(() => debounced('venues', async (q) => {
    if (!q?.trim()) return setVenueHints([]);
    try {
      const r = await fetch(`/api/location/places?q=${encodeURIComponent(q)}`);
      const d = await r.json();
      setVenueHints(Array.isArray(d.items) ? d.items : []);
    } catch { setVenueHints([]); }
  }, 200), []);

  const fetchAddressHints = useMemo(() => debounced('address', async (q, city) => {
    const query = [q, city].filter(Boolean).join(' ');
    if (!query?.trim()) return setAddressHints([]);
    try {
      const r = await fetch(`/api/location/places?q=${encodeURIComponent(query)}`);
      const d = await r.json();
      setAddressHints(Array.isArray(d.items) ? d.items : []);
    } catch { setAddressHints([]); }
  }, 220), []);

  const fetchArtistHints = useMemo(() => debounced('artists', async (q) => {
    if (!q?.trim()) return setArtistHints([]);
    try {
      const r = await fetch(`/api/search/artists?q=${encodeURIComponent(q)}&limit=8`);
      const d = await r.json();
      let items = Array.isArray(d.items) ? d.items : [];
      if (items.length < 3) {
        try {
          const r2 = await fetch(`/api/search/artists?q=${encodeURIComponent(q)}&limit=12&source=expanded`);
          const d2 = await r2.json();
          const more = Array.isArray(d2.items) ? d2.items : [];
          const map = new Map();
          [...items, ...more].forEach(a => { if (a?.name) map.set(a.name.toLowerCase(), a); });
          items = Array.from(map.values());
        } catch {}
      }
      setArtistHints(items);
    } catch { setArtistHints([]); }
  }, 220), []);

  const fetchGenreHints = useMemo(() => debounced('genres', async (q) => {
    const query = (q || '').trim();
    if (query.length < 2) { setGenreHints([]); return; }
    try {
      const r = await fetch(`/api/search/genres?q=${encodeURIComponent(query)}`);
      const d = await r.json();
      setGenreHints(d.items || []);
    } catch { setGenreHints([]); }
  }, 120), []);

  useEffect(() => { fetchVenueHints(form.venueName); }, [form.venueName, fetchVenueHints]);
  useEffect(() => { fetchAddressHints(form.address, form.city); }, [form.address, form.city, fetchAddressHints]);
  useEffect(() => { fetchArtistHints(form.artists); }, [form.artists, fetchArtistHints]);
  useEffect(() => { fetchGenreHints(form.genres); }, [form.genres, fetchGenreHints]);

  // Derive genres from typed artists automatically (best-effort)
  useEffect(() => {
    const run = async () => {
      const names = form.artists.split(',').map(s=>s.trim()).filter(Boolean);
      if (names.length === 0) { setAutoGenres([]); return; }
      const setG = new Set();
      for (const name of Array.from(new Set(names)).slice(0,5)) {
        try {
          const r = await fetch(`/api/search/genres?q=${encodeURIComponent(name)}&mode=from-artist`);
          const d = await r.json();
          (Array.isArray(d.items) ? d.items : []).slice(0,6).forEach(g=>setG.add(g));
        } catch {}
      }
      const list = Array.from(setG).slice(0,8);
      setAutoGenres(list);
      // Only pre-fill if user hasn't started typing genres
      if (!form.genres && list.length) {
        setForm(prev => ({ ...prev, genres: list.slice(0,3).join(', ') }));
      }
    };
    run();
  }, [form.artists]);

  // Helpers
  const parseISOToDateTime = (iso) => {
    try {
      if (!iso) return { date:'', time:'' };
      const d = new Date(iso);
      if (isNaN(d.getTime())) return { date:'', time:'' };
      const date = d.toISOString().slice(0,10);
      const time = d.toISOString().slice(11,16);
      return { date, time };
    } catch { return { date:'', time:'' }; }
  };

  const validateLink = async (url) => {
    if (!url) { setLinkStatus({ state: 'idle' }); return; }
    try {
      setLinkStatus({ state: 'checking' });
      lastValidatedUrlRef.current = url;
      const resp = await fetch('/api/events/validate-link', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ url }) });
      const data = await resp.json();
      if (resp.ok && data.isValid) {
        if (lastValidatedUrlRef.current !== url) return;
        setLinkStatus({ state: 'ok', details: data });
        setActive('venueName');
        setTimeout(()=>venueRef.current?.focus(), 0);
        const d = data.details || {};
        const isBlocked = !!d.blocked;
        if (isBlocked) {
          setForm(prev => ({
            ...prev,
            city: (prev.city && prev.city.toLowerCase() === 'ashburn') ? '' : prev.city
          }));
        }
        if (d) {
          const { date, time } = parseISOToDateTime(d.dateISO || d.date);
          setForm(prev => ({
            ...prev,
            title: prev.title || (!isBlocked && d.title) || prev.title,
            date: prev.date || date || prev.date,
            startTime: prev.startTime || time || prev.startTime,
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
  };

  // Debounced auto-validate on ticketUrl change
  useEffect(() => {
    const u = (form.ticketUrl || '').trim();
    if (!u) { setLinkStatus({ state: 'idle' }); return; }
    const h = setTimeout(() => { validateLink(u); }, 600);
    return () => clearTimeout(h);
  }, [form.ticketUrl]);

  // Focus advance rules
  useEffect(()=>{
    if (active==='ticketUrl') setTimeout(()=>urlRef.current?.focus(), 0);
    if (active==='venueName') setTimeout(()=>venueRef.current?.focus(), 0);
    if (active==='address') setTimeout(()=>addressRef.current?.focus(), 0);
    if (active==='date') setTimeout(()=>dateRef.current?.focus(), 0);
    if (active==='startTime') setTimeout(()=>startRef.current?.focus(), 0);
    if (active==='artists') setTimeout(()=>artistsRef.current?.focus(), 0);
    if (active==='genres') setTimeout(()=>genresRef.current?.focus(), 0);
  }, [active]);

  // Auto-advance sequencing
  useEffect(()=>{
    if (active==='venueName' && form.venueName.trim().length>=2) {
      // After venue name, ensure address is filled first
      if (!form.address) setActive('address');
    }
  }, [form.venueName, form.address, active]);
  useEffect(()=>{
    if (active==='address' && form.address.trim().length>3) {
      setActive('date');
    }
  }, [form.address, active]);
  useEffect(()=>{
    if (active==='date' && (form.date||'').trim()) {
      setActive('startTime');
    }
  }, [form.date, active]);
  useEffect(()=>{
    if (active==='startTime' && (form.startTime||'').trim()) {
      setActive('artists');
    }
  }, [form.startTime, active]);

  // Validate requireds on submit
  const computeErrors = async () => {
    const errs = {};
    if (linkStatus.state !== 'ok') errs.ticketUrl = 'Invalid link';
    if (!form.venueName.trim()) errs.venueName = 'Required';
    if (!form.address.trim()) errs.address = 'Required';
    if (!form.date) errs.date = 'Required';
    if (!form.startTime) errs.startTime = 'Required';

    // Artist existence check (best-effort)
    const artistArr = form.artists.split(',').map(s=>s.trim()).filter(Boolean);
    const genreArr = form.genres.split(',').map(s=>s.trim()).filter(Boolean);
    if (artistArr.length === 0 && genreArr.length === 0) {
      errs.genres = 'Add at least one genre or artist';
      errs.artists = 'Add at least one artist or genre';
    }

    // Unknown artist blocking only on submit
    const unknown = [];
    for (const n of Array.from(new Set(artistArr)).slice(0,5)) {
      try {
        const r = await fetch(`/api/search/artists?q=${encodeURIComponent(n)}&limit=1`);
        const d = await r.json();
        const items = Array.isArray(d?.items) ? d.items : [];
        const match = items.find(a => (a?.name || '').toLowerCase() === n.toLowerCase());
        if (!match) unknown.push(n);
      } catch { unknown.push(n); }
    }
    return { errs, unknown };
  };

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true); setError(null); setOk(false); setErrors({});
    try {
      if (form.ticketUrl) {
        await validateLink(form.ticketUrl);
        if (linkStatus.state !== 'ok') throw new Error('Please provide a valid event/ticket link');
      }

      const { errs, unknown } = await computeErrors();
      if (unknown.length && !ackUnknownArtists) {
        setConfirmUnknown({ open:true, names: unknown });
        setErrors(prev=>({ ...prev, artists: 'Unrecognized artist(s)' }));
        setBusy(false);
        return;
      }
      if (Object.keys(errs).length) {
        setErrors(errs);
        setBusy(false);
        setError('Missing required fields');
        return;
      }

      const artistArr = form.artists.split(',').map(s=>s.trim()).filter(Boolean);
      let genreArr = form.genres.split(',').map(s=>s.trim()).filter(Boolean);
      if (genreArr.length === 0 && autoGenres.length) genreArr = autoGenres;

      // Build ISO strings
      const startISO = (()=>{
        try {
          const d = new Date(`${form.date}T${form.startTime}:00Z`);
          if (isNaN(d.getTime())) return '';
          return d.toISOString();
        } catch { return ''; }
      })();
      const endISO = form.endTime ? (()=>{
        try {
          const d = new Date(`${form.date}T${form.endTime}:00Z`);
          if (isNaN(d.getTime())) return '';
          return d.toISOString();
        } catch { return ''; }
      })() : '';

      const payload = {
        ...form,
        artists: artistArr,
        genres: genreArr,
        // preserve backward compatibility: send combined ISO in `date`
        date: startISO || form.date,
        endDateISO: endISO,
      };

      const resp = await fetch('/api/events/submit', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data?.message || data?.error || 'Submit failed');
      setOk(true);
      setForm({ title: '', date: '', startTime: '', endTime:'', venueName: '', address: '', city: defaultCity || '', region: '', country: '', ticketUrl: '', artists: '', genres: '', links: { spotify: '', soundcloud: '', other: '' } });
      setAutoGenres([]);
      setActive('ticketUrl');
      onSuccess && onSuccess(data);
    } catch (e) { setError(e.message); }
    finally { setBusy(false); }
  };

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
        <div className="relative">
          <input ref={urlRef} onFocus={()=>setActive('ticketUrl')} aria-label="Ticket URL" autoFocus className={`${inputClass('ticketUrl')} pr-10 ${linkStatus.state==='bad' ? 'input-error' : ''}`} style={inputStyle('ticketUrl')} placeholder="https://ra.co/events/123456 or Eventbrite/DICE/etc" value={form.ticketUrl} onChange={e=>{ setForm({...form, ticketUrl:e.target.value}); }} onBlur={e=>validateLink(e.target.value)} />
          {linkStatus.state==='ok' && (<span className="absolute right-2 top-1/2 -translate-y-1/2" aria-hidden="true" title="Confirmed" style={{color:'#22c55e'}}>✓</span>)}
        </div>
        <div className="text-xs mt-1 flex items-center gap-3">
          {linkStatus.state==='checking' && <span style={{color:'#00CFFF'}}>Validating…</span>}
          {linkStatus.state==='bad' && <span style={{color:'#ef4444'}}>Can’t verify this link</span>}
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        {/* Venue name */}
        <div className="relative md:col-span-2">
          <label className="text-sm mb-1 block" style={{color:'#9CA3AF'}}>Venue</label>
          <div className="relative">
            <input ref={venueRef} onFocus={()=>setActive('venueName')} aria-label="Venue name" className={`${inputClass('venueName')} pr-10`} style={inputStyle('venueName')} placeholder="Venue name" value={form.venueName} onChange={e=>{ setForm({...form, venueName:e.target.value}); setErrors(prev=>({ ...prev, venueName: undefined })); }} onBlur={()=>{ if (form.venueName.trim()) setActive(form.address ? 'date' : 'address'); }} />
            {form.venueName.trim().length>1 && (<span className="absolute right-2 top-1/2 -translate-y-1/2" aria-hidden="true" title="Confirmed" style={{color:'#22c55e'}}>✓</span>)}
          </div>
          {venueHints.length > 0 && (
            <ul className="absolute z-10 mt-1 w-full rounded-lg shadow max-h-48 overflow-auto" style={{background:'#15151F', border:'1px solid rgba(0,255,255,0.2)'}}>
              {venueHints.map(v => (
                <li key={`${v.name}-${v.place_id || v.city || ''}`}>
                  <button type="button" className="btn btn-ghost btn-sm w-full justify-start" onClick={()=>{ 
                    setForm({
                      ...form,
                      venueName: v.name,
                      address: v.formattedAddress || v.address || form.address,
                      city: v.city || form.city,
                      region: v.region || form.region,
                      country: v.country || form.country
                    });
                    setVenueHints([]); setActive('address'); setTimeout(()=>addressRef.current?.focus(),0); }}>
                    <span className="text-left" style={{color:'#DADADA'}}>{v.name}{v.city?`, ${v.city}`:''}</span>
                    <span className="ml-auto text-xs" style={{color:'#888'}}>{v.formattedAddress || ''}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>

        {/* Address (single box) */}
        <div className="relative md:col-span-2">
          <label className="text-sm mb-1 block" style={{color:'#9CA3AF'}}>Venue address</label>
          <input ref={addressRef} onFocus={()=>setActive('address')} aria-label="Venue address" className={`${inputClass('address')} pr-10`} style={inputStyle('address')} placeholder="Search and select the correct address" value={form.address} onChange={e=>{ setForm({...form, address:e.target.value}); setErrors(prev=>({ ...prev, address: undefined })); }} />
          {form.address.trim() && (<span className="absolute right-2 top-8 md:top-9" aria-hidden="true" title="Confirmed" style={{color:'#22c55e'}}>✓</span>)}
          {addressHints.length>0 && (
            <ul className="absolute z-10 mt-1 w-full rounded-lg shadow max-h-48 overflow-auto" style={{background:'#15151F', border:'1px solid rgba(0,255,255,0.2)'}}>
              {addressHints.map(v => (
                <li key={`addr-${v.place_id || v.formattedAddress || v.name}`}>
                  <button type="button" className="btn btn-ghost btn-sm w-full justify-start" onClick={()=>{ 
                    setForm({
                      ...form,
                      address: v.formattedAddress || v.name || form.address,
                      city: v.city || form.city,
                      region: v.region || form.region,
                      country: v.country || form.country
                    });
                    setAddressHints([]); setActive('date'); setTimeout(()=>dateRef.current?.focus(),0); }}>
                    <span className="text-left" style={{color:'#DADADA'}}>{v.formattedAddress || v.name}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>

        {/* Date & time pickers */}
        <div className="md:col-span-1">
          <label className="text-sm mb-1 block" style={{color:'#9CA3AF'}}>Event date</label>
          <div className="relative">
            <input ref={dateRef} type="date" onKeyDown={(e)=>e.preventDefault()} onFocus={()=>setActive('date')} className={`${inputClass('date')} pr-10`} style={inputStyle('date')} value={form.date} onChange={e=>{ setForm({...form, date:e.target.value}); setErrors(prev=>({ ...prev, date: undefined })); }} />
            {form.date && (<span className="absolute right-2 top-1/2 -translate-y-1/2" aria-hidden="true" title="Confirmed" style={{color:'#22c55e'}}>✓</span>)}
          </div>
        </div>
        <div className="md:col-span-1">
          <label className="text-sm mb-1 block" style={{color:'#9CA3AF'}}>Start time</label>
          <div className="relative">
            <input ref={startRef} type="time" step="900" onKeyDown={(e)=>e.preventDefault()} onFocus={()=>setActive('startTime')} className={`${inputClass('startTime')} pr-10`} style={inputStyle('startTime')} value={form.startTime} onChange={e=>{ setForm({...form, startTime:e.target.value}); setErrors(prev=>({ ...prev, startTime: undefined })); }} />
            {form.startTime && (<span className="absolute right-2 top-1/2 -translate-y-1/2" aria-hidden="true" title="Confirmed" style={{color:'#22c55e'}}>✓</span>)}
          </div>
        </div>
        <div className="md:col-span-1">
          <label className="text-sm mb-1 block" style={{color:'#9CA3AF'}}>End time (optional)</label>
          <div className="relative">
            <input ref={endRef} type="time" step="900" onKeyDown={(e)=>e.preventDefault()} onFocus={()=>setActive('endTime')} className={`${inputClass('endTime')} pr-10`} style={inputStyle('endTime')} value={form.endTime} onChange={e=>setForm({...form, endTime:e.target.value})} />
            {form.endTime && (<span className="absolute right-2 top-1/2 -translate-y-1/2" aria-hidden="true" title="Confirmed" style={{color:'#22c55e'}}>✓</span>)}
          </div>
        </div>
        <div className="md:col-span-1">
          <label className="text-sm mb-1 block" style={{color:'#9CA3AF'}}>Event title (optional)</label>
          <input aria-label="Event title" className={inputClass('title')} style={inputStyle('title')} placeholder="Event title (optional)" value={form.title} onFocus={()=>setActive('title')} onChange={e=>setForm({...form, title:e.target.value})} />
        </div>

        {/* Artists */}
        <div className="md:col-span-2">
          <label className="text-sm mb-1 block" style={{color:'#9CA3AF'}}>Artists</label>
          <input ref={artistsRef} onFocus={()=>setActive('artists')} aria-label="Artists" className={inputClass('artists')} style={inputStyle('artists')} placeholder="Artists (comma separated)" value={form.artists} onChange={e=>{ setAckUnknownArtists(false); setForm({...form, artists:e.target.value}); setErrors(prev=>({ ...prev, artists: undefined })); }} />
          {artistHints.length>0 && (
            <div className="mt-1 flex gap-2 flex-wrap">
              {artistHints.map(a => (
                <button type="button" key={a.name} onClick={()=>{
                  const setA = new Set(form.artists.split(',').map(s=>s.trim()).filter(Boolean));
                  setA.add(a.name);
                  const nextArtists = Array.from(setA).join(', ');
                  const apply = (auto=[]) => setForm({
                    ...form,
                    artists: nextArtists,
                    genres: form.genres || auto.slice(0,3).join(', '),
                    links: { ...form.links, spotify: form.links.spotify || a.links?.spotify, soundcloud: form.links.soundcloud || a.links?.soundcloud }
                  });
                  if (!form.genres && Array.isArray(a.genres) && a.genres.length) {
                    apply(a.genres);
                  } else if (!form.genres) {
                    fetch(`/api/search/genres?q=${encodeURIComponent(a.name)}&mode=from-artist`).then(r=>r.json()).then(g=>{
                      const arr = Array.isArray(g.items)?g.items:[]; apply(arr);
                    }).catch(()=>apply([]));
                  } else { apply([]); }
                }} className="px-2 py-1 rounded-full" style={{ background:'#0b1220', color:'#9bd3ff', border:'1px solid rgba(0,207,255,0.25)'}}>
                  + {a.name}
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Genres (always editable) */}
        <div className="md:col-span-2">
          <label className="text-sm mb-1 block" style={{color:'#9CA3AF'}}>Genres</label>
          <input ref={genresRef} onFocus={()=>setActive('genres')} aria-label="Genres" className={inputClass('genres')} style={inputStyle('genres')} placeholder="Type to search genres (e.g., house, techno, progressive)" value={form.genres} onChange={e=>{ setForm({...form, genres:e.target.value}); setErrors(prev=>({ ...prev, genres: undefined })); }} />
          {/* Auto genre chips */}
          {(!form.genres && autoGenres.length>0) && (
            <div className="mt-1 flex gap-2 flex-wrap">
              {autoGenres.slice(0,8).map(g => (
                <button type="button" key={g} onClick={()=>{
                  const setG = new Set(form.genres.split(',').map(s=>s.trim()).filter(Boolean));
                  setG.add(g);
                  setForm({...form, genres: Array.from(setG).join(', ')});
                }} className="px-2 py-1 rounded-full" style={{background:'#111827', color:'#00FFFF', border:'1px solid rgba(0,255,255,0.2)'}}>
                  + {g}
                </button>
              ))}
            </div>
          )}
          {/* Genre suggestions while typing */}
          {genreHints.length>0 && (
            <div className="mt-1 flex gap-2 flex-wrap">
              {genreHints.slice(0,8).map(g => (
                <button type="button" key={g} onClick={()=>{
                  const setG = new Set(form.genres.split(',').map(s=>s.trim()).filter(Boolean));
                  setG.add(g);
                  setForm({...form, genres: Array.from(setG).join(', ')});
                }} className="px-2 py-1 rounded-full" style={{background:'#111827', color:'#00FFFF', border:'1px solid rgba(0,255,255,0.2)'}}>
                  + {g}
                </button>
              ))}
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
          <div className="p-4" style={{ background:'#0c0d14', border:'1px solid rgba(0,255,255,0.2)', borderRadius:12, width:'min(520px, 92vw)'}}>
            <div className="mb-2 text-sm" style={{color:'#DADADA'}}>We couldn’t find these artist names. Use as typed?</div>
            <div className="mb-3 flex gap-2 flex-wrap">
              {confirmUnknown.names.map(n => (<span key={n} className="px-2 py-1 rounded-full" style={{background:'#111827', color:'#9bd3ff', border:'1px solid rgba(0,207,255,0.25)'}}>{n}</span>))}
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={()=>setConfirmUnknown({ open:false, names:[] })} className="btn btn-sm" style={ghostBtnStyle}>Go back</button>
              <button type="button" onClick={()=>{ setAckUnknownArtists(true); setConfirmUnknown({ open:false, names:[] }); setActive('genres'); setTimeout(()=>genresRef.current?.focus(),0); }} className="btn btn-sm" style={primaryBtnStyle}>Use anyway</button>
            </div>
          </div>
        </div>
      )}

      {linkStatus.state==='ok' && (
        <div className="text-xs -mt-2" style={{color:'#9CA3AF'}}>
          {(!form.artists || (!form.genres && autoGenres.length===0)) && 'Tip: add artists — we’ll auto-suggest and fill genres when possible, or type genres directly.'}
        </div>
      )}
    </form>
  );
}
