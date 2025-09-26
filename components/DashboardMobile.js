import React, { useEffect, useMemo, useState } from 'react';
import ScoreBreakdownPopover from './ScoreBreakdownPopover';

// Lightweight helpers (no external deps)
const colors = {
  bg: '#0D0C1D',
  primaryText: '#DADADA',
  secondaryText: '#999999',
  interactive: '#00CFFF',
  cta: '#FF00CC',
  genreText: '#FFD700',
  urgency: '#FFD700'
};

function Section({ title, children, defaultOpen = true }) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <div style={{ marginBottom: 20 }}>
      <div
        onClick={() => setOpen(!open)}
        style={{
          display: 'flex', alignItems: 'center', justifyContent: 'space-between',
          marginBottom: 8, cursor: 'pointer', padding: '6px 8px', borderRadius: 8,
          background: 'linear-gradient(90deg, #00CFFF22, #FF00CC22)'
        }}
      >
        <h2 style={{ fontSize: 16, fontWeight: 600, color: colors.primaryText, margin: 0 }}>{title}</h2>
        <span style={{ fontSize: 12, color: colors.secondaryText }}>{open ? '▲' : '▼'}</span>
      </div>
      {open && <div style={{ display: 'grid', gap: 12 }}>{children}</div>}
    </div>
  );
}

function MatchCircle({ value, breakdown, hardCap }) {
  const size = 80; const stroke = 7; const r = (size - stroke) / 2; const c = 2 * Math.PI * r;
  const pct = Math.max(0, Math.min(100, Number(value) || 0));
  const dash = (pct / 100) * c;
  return (
    <div style={{ position: 'relative', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 6 }}>
      <div style={{ position: 'relative', display: 'flex', alignItems: 'center', justifyContent: 'center', width: size, height: size }}>
        <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} style={{ filter: 'drop-shadow(0 0 10px #FF00CC88)' }}>
          <circle cx={size/2} cy={size/2} r={r} stroke='rgba(0,255,255,0.15)' strokeWidth={stroke} fill='none' />
          <circle cx={size/2} cy={size/2} r={r} stroke={colors.cta} strokeWidth={stroke} strokeLinecap='round' strokeDasharray={`${dash} ${c-dash}`} transform={`rotate(-90 ${size/2} ${size/2})`} fill='none' />
        </svg>
        <span style={{ position:'absolute', fontSize: 14, fontWeight: 800, color: colors.primaryText }}>{Math.round(pct)}%</span>
      </div>
      <ScoreBreakdownPopover 
        score={value} 
        hardCap={hardCap}
        breakdown={breakdown}
      />
    </div>
  );
}

function GenreLabel({ text }) {
  return <span style={{ fontSize: 14, fontWeight: 600, color: colors.genreText }}>{text}</span>;
}

function formatPrice(priceRange) {
  if (!priceRange) return 'Price TBA';
  if (typeof priceRange === 'string') return priceRange;
  const { min, max, currency = 'USD' } = priceRange;
  if (min === 0 && max === 0) return 'Free';
  if (min === max) return `$${min}`;
  if (Number.isFinite(min) && Number.isFinite(max)) return `$${min} - $${max}`;
  return 'Price TBA';
}

function toLocalParts(ev) {
  const dt = ev?.date ? new Date(ev.date) : (ev?.startLocal ? new Date(ev.startLocal) : (ev?.startUtc ? new Date(ev.startUtc) : null));
  if (!dt || isNaN(dt)) return { dateStr: 'Date TBD', timeStr: '' };
  const dateStr = dt.toLocaleDateString('en-US', { weekday:'short', month:'short', day:'numeric' });
  const timeStr = dt.toLocaleTimeString('en-US', { hour:'numeric', minute:'2-digit', hour12:true });
  return { dateStr, timeStr, dt };
}

function relDaysText(dt) {
  if (!dt) return '';
  const today = new Date();
  const diff = Math.ceil((dt.getTime() - today.getTime()) / 86400000);
  if (diff <= 0) return 'Today';
  if (diff === 1) return 'in 1 day';
  return `in ${diff} days`;
}

function EventCard({ ev, interested, onToggleInterest }) {
  const { dateStr, timeStr, dt } = toLocalParts(ev);
  const rel = relDaysText(dt);
  const price = formatPrice(ev.priceRange);
  const title = ev.name || ev.title || 'Untitled Event';
  const venueName = typeof ev.venue === 'object' ? (ev.venue?.name || ev.venue?.title || ev.venue?.venue || 'Venue TBD') : (ev.venue || 'Venue TBD');
  const match = Number.isFinite(ev.personalizedScore) ? ev.personalizedScore : (Number.isFinite(ev.matchScore) ? ev.matchScore : 0);
  const breakdown = ev.personalizedScoreBreakdown || ev.scoreBreakdown || [];
  const hardCap = ev.hardCap;
  const genres = Array.isArray(ev.normalizedGenres) && ev.normalizedGenres.length ? ev.normalizedGenres.slice(0,2).map(g => String(g).replace(/\b\w/g, c=>c.toUpperCase())) : (Array.isArray(ev.genres) ? ev.genres.slice(0,2) : []);
  const similar = (() => {
    try {
      const rec = ev.musicApiData?.recommendations?.similarArtists || [];
      if (Array.isArray(rec) && rec.length) return rec.slice(0,2).map(r => (typeof r === 'string' ? r : (r.name||r.title||''))).filter(Boolean);
    } catch {}
    const arts = Array.isArray(ev.artists) ? ev.artists : [];
    const names = arts.map(a => (typeof a === 'object' ? (a.name||'') : a)).filter(Boolean);
    return names.slice(0,2);
  })();
  // Choose best outbound link with same ranking used elsewhere
  const pickBestLink = (evt) => {
    const cands = [evt?.url, evt?.ticketUrl, evt?.tickets?.ticketUrl, evt?.tickets?.url, evt?.tickets?.purchaseUrl, evt?.tickets?.buyLink, evt?.sourceUrl, evt?.providerLink, evt?.eventUrl, evt?.purchaseUrl, evt?.bookingUrl, evt?.registrationUrl, evt?.listingUrl, ...(Array.isArray(evt?.urls)?evt.urls:[])]
      .filter(u => typeof u === 'string' && u.trim() && u !== '#');
    const score = (u) => {
      const s = String(u).toLowerCase();
      if (/\bget-in\.com\b/.test(s)) return 100;
      if (/(ticketmaster|ticketweb|eventbrite|dice\.fm|axs\.com|tixr\.com|seetickets|see\.tickets|showclix|frontgatetickets|universe\.com|nightout\.com|prekindle\.com|ticketfairy\.com|showpass\.com|posh\.vip|posh\.events|etix\.com|moshtix\.com|ticketleap\.com|bigstub\.com|ticketbud\.com)\b/.test(s)) return 90;
      if (/(^|\.)ra\.co\b|residentadvisor/.test(s)) return 60;
      if (/edmtrain\.com/.test(s)) return 0;
      if (/(club|venue|tickets?|boxoffice|buy|purchase)/.test(s) && !/edmtrain\.com/.test(s)) return 70;
      if (/facebook\.com\/events|instagram\.com|linktr\.ee/.test(s)) return 40;
      return 50;
    };
    let best = null, bestSc = -1;
    for (const u of cands) { const sc = score(u); if (sc > bestSc) { best = u; bestSc = sc; } }
    return best || null;
  };
  const ticketUrl = pickBestLink(ev) || '#';

  return (
    <div
      style={{
        position:'relative', borderRadius: 12, boxShadow: '0 6px 18px rgba(0,0,0,0.35)', padding: '12px 12px',
        background: 'rgba(21,21,31,0.9)', backdropFilter:'blur(18px)', border: '1px solid rgba(0,255,255,0.1)'
      }}
    >
      <div style={{ display:'grid', gridTemplateColumns:'1fr auto 140px', columnGap: 12, alignItems:'start' }}>
        {/* Left */}
        <div style={{ display:'flex', flexDirection:'column', gap: 8, alignItems: 'flex-start' }}>
          <h3 style={{ fontSize: 19, fontWeight: 600, lineHeight: 1.1, color: colors.primaryText, margin: 0 }}>{title}</h3>
          <div style={{ display:'flex', gap: 8, flexWrap:'wrap', width:'100%', justifyContent:'flex-start' }}>
            {genres.map(g => <GenreLabel key={g} text={g} />)}
          </div>
          {similar.length > 0 && (
            <div style={{ display:'flex', gap: 8, flexWrap:'wrap', alignItems:'center' }}>
              <span style={{ fontSize: 14, color: colors.secondaryText }}>Similar to</span>
              {similar.map(s => <span key={s} style={{ fontSize: 14, fontWeight: 500, color: colors.interactive }}>{s}</span>)}
            </div>
          )}
          <span style={{ fontSize: 15, fontWeight: 600, color: price === 'Free' ? colors.interactive : colors.secondaryText }}>{price}</span>
        </div>

        {/* Center */}
        <div style={{ display:'flex', flexDirection:'column', gap: 8, alignItems:'center', justifyContent:'flex-start' }}>
          <div style={{ display:'flex', alignItems:'center', gap: 8 }}>
            <div style={{ fontSize: 14, fontWeight: 700, color: colors.primaryText }}>{dateStr} · {timeStr} · {venueName}</div>
            <span style={{ padding: '2px 6px', borderRadius: 999, fontSize: 11, background:'#1f293733', color: colors.urgency, border:'1px solid rgba(255,215,0,0.35)' }}>{rel}</span>
          </div>
          <div style={{ display:'flex', gap: 16, justifyContent:'center' }}>
            {ev.spotifyUrl && <a href={ev.spotifyUrl} target='_blank' rel='noreferrer' style={{ fontSize: 14, fontWeight: 600, color: '#1DB954' }}>Spotify</a>}
            {ev.soundcloudUrl && <a href={ev.soundcloudUrl} target='_blank' rel='noreferrer' style={{ fontSize: 14, fontWeight: 600, color: '#FF7700' }}>SoundCloud</a>}
          </div>
        </div>

        {/* Right */}
        <div style={{ display:'flex', flexDirection:'column', alignItems:'flex-end', gap: 8, justifyContent:'flex-start' }}>
          <MatchCircle value={match} breakdown={breakdown} hardCap={hardCap} />
          <div style={{ display:'flex', gap: 8, justifyContent:'flex-end' }}>
            <button
              onClick={onToggleInterest}
              style={{
                height: 28, padding: '0 10px', borderRadius: 8, fontSize: 14, fontWeight: 600,
                display:'flex', alignItems:'center', gap: 6,
                background: interested ? 'linear-gradient(90deg, #00CFFF, #FF00CC)' : 'transparent',
                color: interested ? '#000' : '#DADADA', border: interested ? 'none' : '1px solid rgba(255,255,255,0.25)'
              }}
            >
              <span style={{ marginRight: 4 }}>{interested ? '★' : '☆'}</span> Interested
            </button>
            <a
              href={ticketUrl}
              target='_blank'
              rel='noreferrer'
              style={{
                height: 28, padding: '0 12px', borderRadius: 8, fontSize: 14, fontWeight: 600,
                background: `linear-gradient(135deg, ${colors.interactive}, ${colors.cta})`, color:'#000',
                display:'inline-flex', alignItems:'center', textDecoration:'none'
              }}
            >Tickets</a>
          </div>
        </div>
      </div>
    </div>
  );
}

function FilterChip({ label, active, onClick }) {
  const activeStyle = active
    ? { background: 'linear-gradient(90deg, #00CFFF, #FF00CC)', color: '#000', boxShadow: '0 2px 8px rgba(0,0,0,0.35)', border: 'none' }
    : { border: '1px solid rgba(0,255,255,0.2)', color: '#DADADA', background: 'transparent' };
  return (
    <button onClick={onClick} style={{ display:'flex', alignItems:'center', gap: 6, padding: '6px 10px', borderRadius: 999, fontSize: 14, fontWeight: 500, whiteSpace:'nowrap', ...activeStyle }}>{label}</button>
  );
}

export default function DashboardMobile() {
  const [events, setEvents] = useState([]);
  const [savedIds, setSavedIds] = useState(new Set());
  const [filters, setFilters] = useState({ favourites:false, mySubmissions:false, national:false, international:false, edmOnly:true });

  // Resolve location (simple best-effort)
  const [loc, setLoc] = useState(null);
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const r = await fetch('/api/user/get-location');
        let city = 'Toronto', lat = 43.6532, lon = -79.3832;
        if (r.ok) { const j = await r.json(); city = j.city || city; lat = j.latitude ?? j.lat ?? lat; lon = j.longitude ?? j.lon ?? lon; }
        if (!cancelled) setLoc({ city, lat, lon });
      } catch { setLoc({ city:'Toronto', lat:43.6532, lon:-79.3832 }); }
    })();
    return () => { cancelled = true; };
  }, []);

  // Load saved favourites for interest state
  useEffect(() => {
    (async () => {
      try {
        const r = await fetch('/api/user/profile');
        if (r.ok) { const j = await r.json(); if (Array.isArray(j?.savedEventIds)) setSavedIds(new Set(j.savedEventIds.map(String))); }
      } catch {}
    })();
  }, []);

  // Fetch events
  useEffect(() => {
    if (!loc) return;
    (async () => {
      const qs = new URLSearchParams({ lat: String(loc.lat), lon: String(loc.lon), city: loc.city, radius: '50', edmFocus: filters.edmOnly ? 'true' : 'false', enhance: 'false', background: 'true' });
      const url = `/api/events/enhanced?${qs.toString()}`;
      try { const r = await fetch(url); if (r.ok) { const j = await r.json(); setEvents(Array.isArray(j.events) ? j.events : []); } } catch {}
    })();
  }, [loc, filters.edmOnly]);

  // Derived filters
  const filtered = useMemo(() => {
    let list = events.slice();
    if (filters.favourites) list = list.filter(e => savedIds.has(String(e._id || e.id || e.eventId || e.sourceId)));
    if (filters.mySubmissions) list = list.filter(e => String(e.source || e.provider || '').toLowerCase() === 'user');
    if (filters.national) list = list.filter(e => {
      const txt = `${e?.city||''} ${(e?.venue?.city)||''}`.toLowerCase();
      return /(montreal|vancouver|calgary|edmonton|ottawa|winnipeg|halifax|quebec city)/.test(txt);
    });
    if (filters.international) list = list.filter(e => {
      const txt = `${e?.city||''} ${(e?.venue?.city)||''}`.toLowerCase();
      return /(new york|los angeles|miami|london|berlin|amsterdam|paris|madrid|rome|barcelona|tokyo|sydney|melbourne|mexico city|chicago|las vegas|san francisco|boston|seattle|detroit|philadelphia)/.test(txt);
    });
    return list;
  }, [events, savedIds, filters]);

  // Grouping: Must See (score > 90) and Tomorrow (others for demo)
  const mustSee = filtered.filter(e => (e.personalizedScore||0) > 90);
  const tomorrow = filtered.filter(e => true);

  const toggleFilter = (key) => setFilters(f => ({ ...f, [key]: !f[key] }));

  const onToggleInterest = async (ev) => {
    const id = String(ev._id || ev.id || ev.eventId || ev.sourceId || '');
    if (!id) return;
    const has = savedIds.has(id);
    const next = new Set(savedIds);
    try {
      if (has) {
        const r = await fetch(`/api/user/favourites?eventId=${encodeURIComponent(id)}`, { method:'DELETE' });
        if (!r.ok) throw new Error('fav remove failed');
        next.delete(id);
      } else {
        const r = await fetch('/api/user/favourites', { method:'POST', headers:{ 'Content-Type':'application/json' }, body: JSON.stringify({ eventId: id }) });
        if (!r.ok) throw new Error('fav add failed');
        next.add(id);
      }
      setSavedIds(next);
    } catch {}
  };

  return (
    <div style={{ background: colors.bg, minHeight: '100vh', padding: '24px 16px' }}>
      {/* Filter chips row */}
      <div style={{ display:'flex', gap: 8, overflowX:'auto', paddingBottom: 12, marginBottom: 20 }}>
        <FilterChip label='favourites' active={filters.favourites} onClick={() => toggleFilter('favourites')} />
        <FilterChip label='my submissions' active={filters.mySubmissions} onClick={() => toggleFilter('mySubmissions')} />
        <FilterChip label='national' active={filters.national} onClick={() => toggleFilter('national')} />
        <FilterChip label='international' active={filters.international} onClick={() => toggleFilter('international')} />
        <FilterChip label='EDM only' active={filters.edmOnly} onClick={() => toggleFilter('edmOnly')} />
      </div>

      <Section title='Must See'>
        {mustSee.map(ev => (
          <EventCard key={String(ev._id||ev.id)} ev={ev} interested={savedIds.has(String(ev._id||ev.id||''))} onToggleInterest={() => onToggleInterest(ev)} />
        ))}
      </Section>

      <Section title='Tomorrow'>
        {tomorrow.map(ev => (
          <EventCard key={`t-${String(ev._id||ev.id)}`} ev={ev} interested={savedIds.has(String(ev._id||ev.id||''))} onToggleInterest={() => onToggleInterest(ev)} />
        ))}
      </Section>
    </div>
  );
}
