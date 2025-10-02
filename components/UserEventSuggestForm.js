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
    ticketLinkType: 'more',
    durationDays: 1,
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

  // New confirmation flags and popovers
  const [venueConfirmed, setVenueConfirmed] = useState(false);
  const [addressConfirmed, setAddressConfirmed] = useState(false);
  const [dateTimeConfirmed, setDateTimeConfirmed] = useState(false);
  const [confirmVenue, setConfirmVenue] = useState({ open: false, name: '' });
  const venueConfirmedRef = useRef(false);
  const addressConfirmedRef = useRef(false);
  useEffect(()=>{ venueConfirmedRef.current = venueConfirmed; }, [venueConfirmed]);
  useEffect(()=>{ addressConfirmedRef.current = addressConfirmed; }, [addressConfirmed]);

  const [venueHints, setVenueHints] = useState([]);
  const [addressHints, setAddressHints] = useState([]);
  const [artistHints, setArtistHints] = useState([]);
  const [genreHints, setGenreHints] = useState([]);
  const [autoGenres, setAutoGenres] = useState([]);
  // Genres selection model (chips, max 3) and search query
  const [selectedGenres, setSelectedGenres] = useState([]);
  const [genreQuery, setGenreQuery] = useState('');
  const lastValidatedUrlRef = useRef('');

  // DateTime popover temp state
  const [dateTimeOpen, setDateTimeOpen] = useState(false);
  const [tmpDate, setTmpDate] = useState('');
  const [tmpStart, setTmpStart] = useState('22:00');
  const [tmpHasEnd, setTmpHasEnd] = useState(false);
  const [tmpEnd, setTmpEnd] = useState('02:00');

  // Helpers for slider <-> HH:MM conversions (minutes fixed to :00)
  const hourToHH = (val) => `${String(Number(val) % 24).padStart(2,'0')}:00`;
  const hhToHour = (hhmm) => {
    try { return Math.max(0, Math.min(23, parseInt(String(hhmm).split(':')[0] || '0', 10))); } catch { return 22; }
  };

  // Utility to add hours to HH:MM, clamping minutes to :00
  const addHours = (hhmm, hours) => {
    if (!hhmm) return '';
    const [H, M] = hhmm.split(':').map(Number);
    const total = ((H || 0) + (hours || 0)) % 24;
    const HH = String((total + 24) % 24).padStart(2, '0');
    return `${HH}:00`;
  };

  // Refs for progressive focus
  const urlRef = useRef(null);
  const venueRef = useRef(null);
  const addressRef = useRef(null);
  const dateRef = useRef(null); // launcher ref for date-time
  const dateInputRef = useRef(null); // input inside date/time popover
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
    if (venueConfirmedRef.current) { setVenueHints([]); return; }
    const t = (q || '').trim();
    // Only show suggestions after the user has typed enough characters
    if (t.length < 3) return setVenueHints([]);
    try {
      const query = [q, form.city].filter(Boolean).join(' ');
      const r = await fetch(`/api/location/places?q=${encodeURIComponent(query)}`);
      const d = await r.json();
      if (venueConfirmedRef.current) { setVenueHints([]); return; }
      setVenueHints(Array.isArray(d.items) ? d.items : []);
    } catch { setVenueHints([]); }
  }, 200), [form.city]);

  const fetchAddressHints = useMemo(() => debounced('address', async (q, city) => {
    if (addressConfirmedRef.current) { setAddressHints([]); return; }
    const t = (q || '').trim();
    // Avoid showing options just because a city is known; require user typing
    if (t.length < 3) return setAddressHints([]);
    const query = [t, city].filter(Boolean).join(' ');
    try {
      const r = await fetch(`/api/location/places?q=${encodeURIComponent(query)}`);
      const d = await r.json();
      if (addressConfirmedRef.current) { setAddressHints([]); return; }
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
  useEffect(() => {
    if (addressConfirmed) { setAddressHints([]); return; }
    fetchAddressHints(form.address, form.city);
  }, [form.address, form.city, addressConfirmed, fetchAddressHints]);
  useEffect(() => { fetchArtistHints(form.artists); }, [form.artists, fetchArtistHints]);
  useEffect(() => { fetchGenreHints(genreQuery); }, [genreQuery, fetchGenreHints]);

  // Sync selectedGenres from form.genres when prefilled
  useEffect(() => {
    const tokens = (form.genres || '').split(',').map(s=>s.trim()).filter(Boolean);
    if (!tokens.length) return;
    const equal = tokens.length === selectedGenres.length && tokens.every((t,i)=>t===selectedGenres[i]);
    if (!equal) setSelectedGenres(tokens.slice(0,3));
  }, [form.genres]);

  // When date popover opens, focus and try to show native picker
  useEffect(() => {
    if (dateTimeOpen) {
      setTimeout(() => { try { dateInputRef.current?.focus(); dateInputRef.current?.showPicker?.(); } catch {} }, 0);
    }
  }, [dateTimeOpen]);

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
      // Do not auto-fill genres; let user click chips to add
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

  // Focus advance rules (no premature venue -> address auto-advance)
  useEffect(()=>{
    if (active==='ticketUrl') setTimeout(()=>urlRef.current?.focus(), 0);
    if (active==='venueName') setTimeout(()=>venueRef.current?.focus(), 0);
    if (active==='address') setTimeout(()=>addressRef.current?.focus(), 0);
    if (active==='date') setTimeout(()=>dateRef.current?.focus(), 0);
    if (active==='artists') setTimeout(()=>artistsRef.current?.focus(), 0);
    if (active==='genres') setTimeout(()=>genresRef.current?.focus(), 0);
  }, [active]);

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
      // If there are unknown artists but user selected at least one genre, do not block submit.
      const selectedGenreCount = (form.genres || '').split(',').map(s=>s.trim()).filter(Boolean).length;
      if (unknown.length && !ackUnknownArtists && selectedGenreCount === 0) {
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
          const d = new Date(`${form.date}T${form.startTime}:00`);
          if (isNaN(d.getTime())) return '';
          return d.toISOString();
        } catch { return ''; }
      })();
      const endISO = form.endTime ? (()=>{
        try {
          const d = new Date(`${form.date}T${form.endTime}:00`);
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
        durationDays: Number.isFinite(form.durationDays) ? form.durationDays : 1,
        endDateISO: endISO,
        autoFilled: {
          title: !!(linkStatus.details?.details?.title),
          venueName: venueConfirmed,
          address: addressConfirmed,
          date: !!form.date,
          startTime: !!form.startTime,
          endTime: !!form.endTime,
          artists: !!form.artists,
          genres: !!form.genres
        },
        sources: linkStatus.details ? { link: true, linkType: form.ticketLinkType } : { linkType: form.ticketLinkType },
        originalLocal: { date: form.date, startTime: form.startTime, endTime: form.endTime || null }
      };

      const resp = await fetch('/api/events/submit', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
  const data = await resp.json();
      if (!resp.ok) throw new Error(data?.message || data?.error || 'Submit failed');
  try { document.cookie = `submissionKey=${encodeURIComponent(data.id)}; Path=/; Max-Age=${60*60*24*30}`; } catch {}
      setOk(true);
  setForm({ title: '', date: '', startTime: '', endTime:'', venueName: '', address: '', city: defaultCity || '', region: '', country: '', ticketUrl: '', ticketLinkType: 'more', durationDays: 1, artists: '', genres: '', links: { spotify: '', soundcloud: '', other: '' } });
      setAutoGenres([]);
      setActive('ticketUrl');
      onSuccess && onSuccess(data);
    } catch (e) { setError(e.message); }
    finally { setBusy(false); }
  };

  // Helper to show formatted date-time summary
  const dateTimeSummary = () => {
    if (!form.date || !form.startTime) return '';
    const to12h = (t) => {
      if (!t) return '';
      const [H,M] = t.split(':').map(Number);
      const h = ((H+11)%12)+1;
      const ampm = H>=12 ? 'PM' : 'AM';
      return `${h}:${(M||0).toString().padStart(2,'0')} ${ampm}`;
    };
    const start = to12h(form.startTime);
    const end = to12h(form.endTime);
    return `${form.date}${start ? ', '+start : ''}${end ? ' – '+end : ''}`;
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
        <div className="flex items-center gap-2">
          <input ref={urlRef} onFocus={()=>setActive('ticketUrl')} aria-label="Ticket URL" autoFocus className={`${inputClass('ticketUrl')} ${linkStatus.state==='bad' ? 'input-error' : ''}`} style={{...inputStyle('ticketUrl'), background:'#11131a', color:'#E6E6E6', borderColor:'rgba(0,255,255,0.15)'}} placeholder="https://ra.co/events/123456 or Eventbrite/DICE/etc" value={form.ticketUrl} onChange={e=>{ setForm({...form, ticketUrl:e.target.value}); }} onBlur={e=>validateLink(e.target.value)} />
          <span aria-hidden="true" title={linkStatus.state==='ok' ? 'Confirmed' : ''} style={{width:24, textAlign:'center', color:'#22c55e'}}>{linkStatus.state==='ok' ? '✓' : ''}</span>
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
          <div className="flex items-center gap-2">
            <input
              ref={venueRef}
              onFocus={()=>setActive('venueName')}
              aria-label="Venue name"
              className={`${inputClass('venueName')}`}
              style={{...inputStyle('venueName'), background:'#11131a', color:'#E6E6E6', borderColor:'rgba(0,255,255,0.15)'}}
              placeholder="Venue name"
              value={form.venueName}
              onChange={e=>{ setForm({...form, venueName:e.target.value}); setVenueConfirmed(false); setErrors(prev=>({ ...prev, venueName: undefined })); }}
              onBlur={()=>{
                // Only ask to confirm when no suggestions exist and venue remains unknown
                if (form.venueName.trim() && !venueConfirmed && venueHints.length === 0) {
                  setConfirmVenue({ open: true, name: form.venueName.trim() });
                }
              }}
            />
            <span aria-hidden="true" title={venueConfirmed ? 'Confirmed' : ''} style={{width:24, textAlign:'center', color:'#22c55e'}}>{venueConfirmed ? '✓' : ''}</span>
          </div>
          {venueHints.length > 0 && (
            <ul className="absolute z-10 mt-1 w-full rounded-lg shadow max-h-48 overflow-auto" style={{background:'#15151F', border:'1px solid rgba(0,255,255,0.15)'}}>
              {venueHints.map(v => (
                <li key={`${v.name}-${v.place_id || v.city || ''}`}>
                  <button
                    type="button"
                    className="w-full text-left px-3 py-2 rounded-md"
                    style={{ background:'#0f1420', border:'1px solid rgba(0,255,255,0.08)', color:'#DADADA' }}
                    onClick={()=>{
                      try { clearTimeout(debounceRef.current['venues']); } catch {}
                      setForm({
                        ...form,
                        venueName: v.name,
                        address: v.formattedAddress || v.address || form.address,
                        city: v.city || form.city,
                        region: v.region || form.region,
                        country: v.country || form.country
                      });
                      setVenueConfirmed(true);
                      // If address came with the venue, consider it confirmed as well
                      if (v.formattedAddress || v.address) setAddressConfirmed(true);
                      setVenueHints([]);
                    }}
                  >
                    <div className="flex items-center gap-3">
                      <span className="truncate" style={{color:'#DADADA'}}>{v.name}{v.city?`, ${v.city}`:''}</span>
                      <span className="ml-auto text-xs truncate" style={{color:'#8B93A6'}}>{v.formattedAddress || ''}</span>
                    </div>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>

        {/* Address (single box) */}
        <div className="relative md:col-span-2">
          <label className="text-sm mb-1 block" style={{color:'#9CA3AF'}}>Venue address</label>
          <div className="flex items-center gap-2">
            <input
              ref={addressRef}
              onFocus={()=>{ setActive('address'); if (addressConfirmed) setAddressHints([]); }}
              aria-label="Venue address"
              className={`${inputClass('address')}`}
              style={{...inputStyle('address'), background:'#11131a', color:'#E6E6E6', borderColor:'rgba(0,255,255,0.15)'}}
              placeholder="Search and select the correct address"
              value={form.address}
              onChange={e=>{ setForm({...form, address:e.target.value}); setErrors(prev=>({ ...prev, address: undefined })); setAddressConfirmed(false); }}
            />
            <span aria-hidden="true" title={addressConfirmed ? 'Confirmed' : ''} style={{width:24, textAlign:'center', color:'#22c55e'}}>{addressConfirmed ? '✓' : ''}</span>
          </div>
          {addressHints.length>0 && (
            <ul className="absolute z-10 mt-1 w-full rounded-lg shadow max-h-48 overflow-auto" style={{background:'#15151F', border:'1px solid rgba(0,255,255,0.15)'}}>
              {addressHints.map(v => (
                <li key={`addr-${v.place_id || v.formattedAddress || v.name}`}>
                  <button type="button" className="w-full text-left px-3 py-2 rounded-md" style={{ background:'#0f1420', border:'1px solid rgba(0,255,255,0.08)', color:'#DADADA' }} onClick={()=>{ 
                    try { clearTimeout(debounceRef.current['address']); } catch {}
                    setForm({
                      ...form,
                      address: v.formattedAddress || v.name || form.address,
                      city: v.city || form.city,
                      region: v.region || form.region,
                      country: v.country || form.country
                    });
                    setAddressConfirmed(true);
                    // If chosen address/name includes typed venue, mark venue as confirmed
                    try {
                      const typed = (form.venueName || '').trim().toLowerCase();
                      const candidate = `${v.name || ''} ${v.formattedAddress || ''}`.toLowerCase();
                      if (typed && candidate.includes(typed)) setVenueConfirmed(true);
                    } catch {}
                    setAddressHints([]);
                  }}>
                    <span className="truncate" style={{color:'#DADADA'}}>{v.formattedAddress || v.name}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>

        {/* Date & time (single launcher with popover) */}
        <div className="md:col-span-2">
          <label className="text-sm mb-1 block" style={{color:'#9CA3AF'}}>Event date & time</label>
          <div className="flex items-center gap-2">
            <button
              type="button"
              ref={dateRef}
              className={`input input-bordered w-full text-left ${errors.date||errors.startTime ? 'input-error' : ''}`}
              style={{...inputStyle('date'), background:'#11131a', color:'#E6E6E6', borderColor:'rgba(0,255,255,0.15)'}}
              onClick={()=>{
                // Seed temp values from form or sensible defaults
                setTmpDate(form.date || new Date().toISOString().slice(0,10));
                setTmpStart(form.startTime || '22:00');
                setTmpHasEnd(!!form.endTime);
                setTmpEnd(form.endTime || '02:00');
                setDateTimeOpen(true);
              }}
            >
              {dateTimeSummary() || 'Pick date & time'}
            </button>
            <span aria-hidden="true" title={dateTimeConfirmed ? 'Confirmed' : ''} style={{width:24, textAlign:'center', color:'#22c55e'}}>{dateTimeConfirmed ? '✓' : ''}</span>
          </div>
        </div>

        {/* Event title stays */}
        <div className="md:col-span-2">
          <label className="text-sm mb-1 block" style={{color:'#9CA3AF'}}>Event title (optional)</label>
          <input aria-label="Event title" className={inputClass('title')} style={{...inputStyle('title'), background:'#11131a', color:'#E6E6E6', borderColor:'rgba(0,255,255,0.15)'}} placeholder="Event title (optional)" value={form.title} onFocus={()=>setActive('title')} onChange={e=>setForm({...form, title:e.target.value})} />
        </div>

        {/* Duration and Ticket Link Type (aligned with screenshots) */}
        <div>
          <label className="text-sm mb-1 block" style={{color:'#9CA3AF'}}>Duration</label>
          <select className="select select-bordered w-full" value={form.durationDays} onChange={e=>setForm({...form, durationDays: parseInt(e.target.value)||1})} style={{background:'#11131a', color:'#E6E6E6', borderColor:'rgba(0,255,255,0.15)'}}>
            {[1,2,3,4,5,6,7].map(d => (<option key={d} value={d}>{d} {d===1?'Day':'Days'}</option>))}
          </select>
        </div>
        <div>
          <label className="text-sm mb-1 block" style={{color:'#9CA3AF'}}>Ticket Link</label>
          <div className="flex gap-2">
            <select className="select select-bordered" value={form.ticketLinkType} onChange={e=>setForm({...form, ticketLinkType: e.target.value})} style={{background:'#11131a', color:'#E6E6E6', borderColor:'rgba(0,255,255,0.15)'}}>
              <option value="more">More</option>
              <option value="website">Event Website Link</option>
              <option value="guestlist">Guestlist Link</option>
              <option value="instagram">Instagram Link</option>
              <option value="facebook">Facebook Event Link</option>
              <option value="multiday">Multi-Day Ticket Link</option>
            </select>
            <input aria-label="Ticket URL" className={inputClass('ticketUrl')} style={{...inputStyle('ticketUrl'), background:'#11131a', color:'#E6E6E6', borderColor:'rgba(0,255,255,0.15)'}} placeholder="https://…" value={form.ticketUrl} onChange={e=>{ setForm({...form, ticketUrl:e.target.value}); }} />
          </div>
        </div>

        {/* Artists */}
        <div className="md:col-span-2">
          <label className="text-sm mb-1 block" style={{color:'#9CA3AF'}}>Artists</label>
          <input ref={artistsRef} onFocus={()=>setActive('artists')} aria-label="Artists" className={inputClass('artists')} style={{...inputStyle('artists'), background:'#11131a', color:'#E6E6E6', borderColor:'rgba(0,255,255,0.15)'}} placeholder="Artists (comma separated)" value={form.artists} onChange={e=>{ setAckUnknownArtists(false); setForm({...form, artists:e.target.value}); setErrors(prev=>({ ...prev, artists: undefined })); }} />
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

        {/* Genres (chips, max 3; typing is search-only) */}
        <div className="md:col-span-2">
          <label className="text-sm mb-1 block" style={{color:'#9CA3AF'}}>Genres</label>
          {/* Selected genre chips */}
          {selectedGenres.length>0 && (
            <div className="mb-2 flex gap-2 flex-wrap">
              {selectedGenres.map(g => (
                <span key={g} className="inline-flex items-center gap-2 px-2 py-1 rounded-full" style={{background:'#0b1220', color:'#9bd3ff', border:'1px solid rgba(0,207,255,0.25)'}}>
                  <span style={{color:'#22c55e'}}>✓</span> {g}
                  <button type="button" aria-label={`Remove ${g}`} onClick={()=>{
                    const next = selectedGenres.filter(x=>x!==g);
                    setSelectedGenres(next);
                    setForm({...form, genres: next.join(', ')});
                  }} style={{color:'#9bd3ff'}}>×</button>
                </span>
              ))}
            </div>
          )}
          {/* Search input (does not commit text) */}
          <input
            ref={genresRef}
            onFocus={()=>setActive('genres')}
            aria-label="Genres search"
            className={inputClass('genres')}
            style={{...inputStyle('genres'), background:'#11131a', color:'#E6E6E6', borderColor:'rgba(0,255,255,0.15)'}}
            placeholder={selectedGenres.length>=3 ? 'Maximum 3 genres selected' : 'Type to search genres (e.g., house, techno, progressive)'}
            value={genreQuery}
            onChange={e=>{ setGenreQuery(e.target.value); setErrors(prev=>({ ...prev, genres: undefined })); }}
            disabled={selectedGenres.length>=3}
          />
          {/* Auto genre chips */}
          {(selectedGenres.length<3 && !genreQuery && autoGenres.length>0) && (
            <div className="mt-1 flex gap-2 flex-wrap">
              {autoGenres.slice(0,8).map(g => (
                <button type="button" key={g} onClick={()=>{
                  if (selectedGenres.length>=3) return;
                  const setG = new Set(selectedGenres);
                  setG.add(g);
                  const next = Array.from(setG).slice(0,3);
                  setSelectedGenres(next);
                  setForm({...form, genres: next.join(', ')});
                }} className="px-2 py-1 rounded-full" style={{background:'#111827', color:'#00FFFF', border:'1px solid rgba(0,255,255,0.2)'}}>
                  + {g}
                </button>
              ))}
            </div>
          )}
          {/* Genre suggestions while typing */}
          {(selectedGenres.length<3 && genreHints.length>0) && (
            <div className="mt-1 flex gap-2 flex-wrap">
              {genreHints.slice(0,8).map(g => (
                <button type="button" key={g} onClick={()=>{
                  if (selectedGenres.length>=3) return;
                  const setG = new Set(selectedGenres);
                  setG.add(g);
                  const next = Array.from(setG).slice(0,3);
                  setSelectedGenres(next);
                  setForm({...form, genres: next.join(', ')});
                  setGenreQuery('');
                  setGenreHints([]);
                }} className="px-2 py-1 rounded-full" style={{background:'#111827', color:'#00FFFF', border:'1px solid rgba(0,255,255,0.2)'}}>
                  + {g}
                </button>
              ))}
            </div>
          )}
          {selectedGenres.length>0 && (
            <div className="mt-1 text-xs" aria-hidden="true" style={{color:'#22c55e'}}>Genres selected ✓</div>
          )}
        </div>
      </div>

      {/* Extra links and submit */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
  <input aria-label="Spotify link" className="input input-bordered w-full" style={{...inputStyle('spotify'), background:'#11131a', color:'#E6E6E6', borderColor:'rgba(0,255,255,0.15)'}} placeholder="Spotify link (optional)" value={form.links.spotify} onFocus={()=>setActive('spotify')} onChange={e=>setForm({...form, links:{...form.links, spotify:e.target.value}})} />
  <input aria-label="SoundCloud link" className="input input-bordered w-full" style={{...inputStyle('soundcloud'), background:'#11131a', color:'#E6E6E6', borderColor:'rgba(0,255,255,0.15)'}} placeholder="SoundCloud link (optional)" value={form.links.soundcloud} onFocus={()=>setActive('soundcloud')} onChange={e=>setForm({...form, links:{...form.links, soundcloud:e.target.value}})} />
  <input aria-label="Other link" className="input input-bordered w-full" style={{...inputStyle('other'), background:'#11131a', color:'#E6E6E6', borderColor:'rgba(0,255,255,0.15)'}} placeholder="Other audio/link (optional)" value={form.links.other} onFocus={()=>setActive('other')} onChange={e=>setForm({...form, links:{...form.links, other:e.target.value}})} />
      </div>

      <div className="flex items-center gap-3">
        <button className={`btn ${busy ? 'loading' : ''}`} style={primaryBtnStyle} disabled={busy}>Submit event</button>
        {error && <div className="text-sm" style={{color:'#ef4444'}}>{error}</div>}
        {ok && (
          <div className="text-sm flex items-center gap-3" style={{color:'#22c55e'}}>
            <span>Thanks! We’ll review and publish it shortly.</span>
            <a href="/users/my-submissions" className="btn btn-xs" style={ghostBtnStyle}>View my submissions</a>
          </div>
        )}
      </div>

      {/* Confirm Venue dialog */}
      {confirmVenue.open && (
        <div role="dialog" aria-modal="true" className="fixed inset-0 z-50 flex items-center justify-center" style={{background:'rgba(0,0,0,0.5)'}}>
          <div className="p-4" style={{ background:'#0c0d14', border:'1px solid rgba(0,255,255,0.2)', borderRadius:12, width:'min(520px, 92vw)'}}>
            <div className="mb-2 text-sm" style={{color:'#DADADA'}}>We didn’t find a matching venue. Use this name?</div>
            <div className="mb-3"><span className="px-2 py-1 rounded-full" style={{background:'#111827', color:'#9bd3ff', border:'1px solid rgba(0,207,255,0.25)'}}>{confirmVenue.name}</span></div>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={()=>setConfirmVenue({ open:false, name:'' })} className="btn btn-sm" style={ghostBtnStyle}>Go back</button>
              <button type="button" onClick={()=>{ setVenueConfirmed(true); setConfirmVenue({ open:false, name:'' }); }} className="btn btn-sm" style={primaryBtnStyle}>Use anyway</button>
            </div>
          </div>
        </div>
      )}

      {/* DateTime Popover */}
      {dateTimeOpen && (
        <div role="dialog" aria-modal="true" className="fixed inset-0 z-50 flex items-center justify-center" style={{background:'rgba(0,0,0,0.5)'}}>
          <div className="p-4" style={{ background:'#0c0d14', border:'1px solid rgba(0,255,255,0.2)', borderRadius:12, width:'min(560px, 96vw)'}}>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="text-sm mb-1 block" style={{color:'#9CA3AF'}}>Date</label>
                <div className="flex gap-2 items-center">
                  <input ref={dateInputRef} type="date" value={tmpDate} onChange={e=>setTmpDate(e.target.value)} className="input input-bordered w-full" style={{background:'#11131a', color:'#E6E6E6', borderColor:'rgba(0,255,255,0.15)'}} />
                  <button type="button" aria-label="Open calendar" className="btn btn-sm" style={ghostBtnStyle} onClick={()=>{ try { dateInputRef.current?.showPicker?.(); dateInputRef.current?.focus(); } catch {} }}>
                    📅
                  </button>
                </div>
              </div>
              <div>
                <label className="text-sm mb-1 block" style={{color:'#9CA3AF'}}>Start time</label>
                <div className="flex flex-col gap-2">
                  {/* Quick presets */}
                  <div className="flex flex-wrap gap-2">
                    {['21:00','22:00','23:00','00:00'].map(p => (
                      <button type="button" key={p} className="btn btn-xs" style={ghostBtnStyle} onClick={()=>setTmpStart(p)}>{p}</button>
                    ))}
                  </div>
                  {/* Mobile-friendly slider (0-23) */}
                  <input type="range" min="0" max="23" step="1" value={hhToHour(tmpStart)} onChange={e=>setTmpStart(hourToHH(e.target.value))} />
                  <input type="time" step={3600} value={tmpStart} onChange={e=>setTmpStart(e.target.value.replace(/:(\d\d)$/, ':00') || '22:00')} className="input input-bordered w-full" style={{background:'#11131a', color:'#E6E6E6', borderColor:'rgba(0,255,255,0.15)'}} />
                </div>
              </div>

              {/* Suggest a default 5-hour duration, but require explicit confirmation */}
              {!tmpHasEnd && tmpStart && (
                <div className="sm:col-span-2 flex items-center justify-between rounded-md px-3 py-2" style={{background:'#0f1420', border:'1px dashed rgba(0,207,255,0.25)'}}>
                  <div className="text-xs" style={{color:'#9CA3AF'}}>
                    Suggestion: set end time to <span style={{color:'#DADADA'}}>{addHours(tmpStart, 5)}</span> (about 5 hours after start). This is optional and can be adjusted later.
                  </div>
                  <div className="flex gap-2">
                    <button type="button" className="btn btn-xs" style={ghostBtnStyle} onClick={()=>{/* dismiss suggestion */}}>Skip</button>
                    <button type="button" className="btn btn-xs" style={primaryBtnStyle} onClick={()=>{ setTmpHasEnd(true); setTmpEnd(addHours(tmpStart,5)); }}>Set {addHours(tmpStart,5)}</button>
                  </div>
                </div>
              )}

              <div className="sm:col-span-2 flex items-center gap-2">
                <input id="addEnd" type="checkbox" checked={tmpHasEnd} onChange={e=>{ const v = e.target.checked; setTmpHasEnd(v); if (v && (!tmpEnd || tmpEnd==='02:00')) setTmpEnd(addHours(tmpStart,5)); }} />
                <label htmlFor="addEnd" className="text-sm" style={{color:'#9CA3AF'}}>Add end time (optional)</label>
              </div>
              {tmpHasEnd && (
                <div>
                  <label className="text-sm mb-1 block" style={{color:'#9CA3AF'}}>End time</label>
                  <div className="flex flex-col gap-2">
                    {/* Quick presets relative to typical end times */}
                    <div className="flex flex-wrap gap-2">
                      {[addHours(tmpStart,3), addHours(tmpStart,4), addHours(tmpStart,5), addHours(tmpStart,6)].map(p => (
                        <button type="button" key={p} className="btn btn-xs" style={ghostBtnStyle} onClick={()=>setTmpEnd(p)}>{p}</button>
                      ))}
                    </div>
                    <input type="range" min="0" max="23" step="1" value={hhToHour(tmpEnd)} onChange={e=>setTmpEnd(hourToHH(e.target.value))} />
                    <input type="time" step={3600} value={tmpEnd} onChange={e=>setTmpEnd(e.target.value.replace(/:(\d\d)$/, ':00'))} className="input input-bordered w-full" style={{background:'#11131a', color:'#E6E6E6', borderColor:'rgba(0,255,255,0.15)'}} />
                  </div>
                </div>
              )}
            </div>
            <div className="flex justify-end gap-2 mt-4">
              <button type="button" className="btn btn-sm" style={ghostBtnStyle} onClick={()=>setDateTimeOpen(false)}>Cancel</button>
              <button type="button" className="btn btn-sm" style={primaryBtnStyle} onClick={()=>{
                setForm(prev=>({ ...prev, date: tmpDate, startTime: tmpStart, endTime: tmpHasEnd ? tmpEnd : '' }));
                setErrors(prev=>({ ...prev, date: undefined, startTime: undefined }));
                setDateTimeConfirmed(true);
                setDateTimeOpen(false);
                setActive('artists');
                setTimeout(()=>artistsRef.current?.focus(), 0);
              }}>Confirm</button>
            </div>
          </div>
        </div>
      )}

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
