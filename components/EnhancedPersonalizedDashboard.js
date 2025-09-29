// PRESERVES: All existing functionality and UI theme
// ADDS: Custom themed tooltips, weekly delta indicators, comprehensive data source info
// REMOVES: Redundant red section as requested

import React, { useState, useEffect, useCallback, useRef, useMemo } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { useSession, signOut } from 'next-auth/react';
import dynamic from 'next/dynamic';
import styles from '../styles/EnhancedPersonalizedDashboard.module.css';

// Dynamic imports for components (PRESERVED)
const Top5GenresSpiderChart = dynamic(() => import('./Top5GenresSpiderChart'), { ssr: false });
const CompactSeasonalVibes = dynamic(() => import('./CompactSeasonalVibes'), { ssr: false });
const SoundCharacteristics = dynamic(() => import('./SoundCharacteristics'), { ssr: false });
const EnhancedEventList = dynamic(() => import('./EnhancedEventList'), { ssr: false });
const EnhancedLocationSearch = dynamic(() => import('./EnhancedLocationSearch'), { ssr: false });
const TasteCollectionProgress = dynamic(() => import('./TasteCollectionProgress'), { ssr: false });
const ConfidenceIndicator = dynamic(() => import('./ConfidenceIndicator'), { ssr: false });
const UserProfileButton = dynamic(() => import('./UserProfileButton'), { ssr: false });
const UserEventSuggestForm = dynamic(() => import('./UserEventSuggestForm'), { ssr: false });
const ScoreBreakdownPopover = dynamic(() => import('./ScoreBreakdownPopover'), { ssr: false });

// Mobile dashboard components
function FilterChip({ label, active, onClick }) {
  const activeStyle = active
    ? { background: 'linear-gradient(135deg, var(--dm-interactive), var(--dm-cta))', color: '#fff', boxShadow: '0 2px 8px rgba(0,0,0,0.25)', border: 'none' }
    : { border: '1px solid var(--surface-border)', color: 'var(--surface-text)', background: 'var(--surface-bg)' };
  return (
    <button onClick={onClick} style={{ display:'flex', alignItems:'center', gap: 6, padding: '6px 10px', borderRadius: 999, fontSize: 14, fontWeight: 500, whiteSpace:'nowrap', cursor: 'pointer', ...activeStyle }}>{label}</button>
  );
}

function Section({ title, children, defaultOpen = false }) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <div style={{ marginBottom: 20 }}>
      <div
        onClick={() => setOpen(!open)}
        style={{
          display: 'flex', alignItems: 'center', justifyContent: 'space-between',
          marginBottom: 8, cursor: 'pointer', padding: '8px 10px', borderRadius: 10,
          background: 'linear-gradient(90deg, #00CFFF22, #FF00CC22)'
        }}
      >
        <h2 style={{ fontSize: 16, fontWeight: 700, color: 'var(--surface-text)', margin: 0 }}>{title}</h2>
        <motion.span
          aria-hidden
          style={{ fontSize: 12, color: 'var(--dm-text-secondary)', display: 'inline-block' }}
          animate={{ rotate: open ? 180 : 0 }}
          transition={{ duration: 0.2 }}
        >
          ▼
        </motion.span>
      </div>
      <AnimatePresence initial={false}>
        {open && (
          <motion.div
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.25, ease: [0.22, 1, 0.36, 1] }}
            style={{ overflow: 'hidden' }}
          >
            <div style={{ display: 'grid', gap: 12 }}>{children}</div>
          </motion.div>
        )}
      </AnimatePresence>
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
        <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} style={{ filter: 'drop-shadow(0 0 6px #FF00CC55)' }}>
          <circle cx={size/2} cy={size/2} r={r} stroke='var(--dm-card-border)' strokeWidth={stroke} fill='none' />
          <circle cx={size/2} cy={size/2} r={r} stroke='var(--dm-cta)' strokeWidth={stroke} strokeLinecap='round' strokeDasharray={`${dash} ${c-dash}`} transform={`rotate(-90 ${size/2} ${size/2})`} fill='none' />
        </svg>
        <span style={{ position:'absolute', fontSize: 14, fontWeight: 800, color: 'var(--surface-text)' }}>{Math.round(pct)}%</span>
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
  return <span style={{ fontSize: 14, fontWeight: 700, color: 'var(--dm-genre)' }}>{text}</span>;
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

// Helper: robust local event start datetime from mixed fields
function getEventStartLocal(ev) {
  try {
    // Prefer explicit local, then UTC, then compose from date+startTime
    if (ev?.startLocal) {
      const d = new Date(ev.startLocal); if (!isNaN(d)) return d;
    }
    if (ev?.startUtc) {
      const d = new Date(ev.startUtc); if (!isNaN(d)) return d;
    }
    if (ev?.date && ev?.startTime) {
      // Compose local datetime from ISO date and time string HH:MM[:SS]
      const t = String(ev.startTime).trim();
      const [hh='00', mm='00', ss='00'] = t.split(':');
      const d = new Date(ev.date);
      if (!isNaN(d)) {
        d.setHours(Number(hh)||0, Number(mm)||0, Number(ss)||0, 0);
        return d;
      }
    }
    if (ev?.date) { const d = new Date(ev.date); if (!isNaN(d)) return d; }
  } catch {}
  return null;
}

function toLocalParts(ev) {
  const dt = getEventStartLocal(ev);
  if (!dt || isNaN(dt)) return { dateStr: 'Date TBD', timeStr: '', dt: null };
  const dateStr = dt.toLocaleDateString('en-US', { weekday:'short', month:'short', day:'numeric' });
  const timeStr = dt.toLocaleTimeString('en-US', { hour:'numeric', minute:'2-digit', hour12:true });
  return { dateStr, timeStr, dt };
}

// Human friendly relative label with hours/minutes within 24h
function relativeTimeLabel(dt) {
  if (!dt) return '';
  const now = new Date();
  const ms = dt.getTime() - now.getTime();
  const past = ms < 0;
  const absMs = Math.abs(ms);
  const minutes = Math.round(absMs / 60000);
  const hours = Math.floor(minutes / 60);
  const mins = minutes % 60;

  const startOfToday = new Date(now); startOfToday.setHours(0,0,0,0);
  const endOfToday = new Date(now); endOfToday.setHours(23,59,59,999);
  const startOfTomorrow = new Date(startOfToday); startOfTomorrow.setDate(startOfToday.getDate()+1);
  const endOfTomorrow = new Date(endOfToday); endOfTomorrow.setDate(endOfToday.getDate()+1);

  if (!past && dt <= endOfToday) {
    if (hours === 0) return `in ${mins}m`;
    return `in ${hours}h${mins?` ${mins}m`:''}`;
  }
  if (!past && dt > endOfToday && dt <= endOfTomorrow) return 'Tomorrow';
  if (past && dt >= startOfToday && dt <= endOfToday) return 'Started';
  if (past && dt < startOfToday) return 'Past';
  // Fallback for future dates > 1 day
  const days = Math.ceil(ms / 86400000);
  return days === 1 ? 'in 1 day' : `in ${days} days`;
}

function EventCard({ ev, interested, onToggleInterest }) {
  const { dateStr, timeStr, dt } = toLocalParts(ev);
  const rel = relativeTimeLabel(dt);
  const price = formatPrice(ev.priceRange);
  const title = ev.name || ev.title || 'Untitled Event';
  const venueName = typeof ev.venue === 'object' ? (ev.venue?.name || ev.venue?.title || ev.venue?.venue || 'Venue TBD') : (ev.venue || 'Venue TBD');
  const baseMatch = Number.isFinite(ev.personalizedScore) ? ev.personalizedScore : (Number.isFinite(ev.matchScore) ? ev.matchScore : 0);
  const match = Number.isFinite(ev.displayScore) ? ev.displayScore : baseMatch;
  const breakdown = ev.personalizedScoreBreakdown || ev.scoreBreakdown || [];
  const hardCap = ev.hardCap;
  const genres = Array.isArray(ev.normalizedGenres) && ev.normalizedGenres.length ? ev.normalizedGenres.slice(0,2).map(g => String(g).replace(/\b\w/g, c=>c.toUpperCase())) : (Array.isArray(ev.genres) ? ev.genres.slice(0,2) : []);
  const [showFullLineup, setShowFullLineup] = useState(false);

  // Build lineup with match% and headliner flag
  const effective = Number.isFinite(ev.vibeMatch) ? (ev.vibeMatch <= 1 && ev.vibeMatch >= 0 ? ev.vibeMatch * 100 : ev.vibeMatch) : match;
  const lineup = (() => {
    if (!Array.isArray(ev.artists) || ev.artists.length === 0) {
      return [{ name: (ev.name || '').split(' - ')[0] || 'TBA', matchScore: Math.round((effective || 0) * 0.9), headliner: true }];
    }
    return ev.artists.map(a => {
      const name = typeof a === 'string' ? a : (a?.name || 'Artist');
      const aScore = (a && typeof a === 'object' && Number.isFinite(a.matchScore)) ? Math.round(a.matchScore) : Math.round((effective || 0) * 0.9);
      const headliner = !!(a && typeof a === 'object' && a.headliner);
      return { name, matchScore: aScore, headliner };
    });
  })();
  const visibleLineup = showFullLineup ? lineup : lineup.slice(0,3);

  // Similar artists from recommendations; always keep separate from lineup
  const similarArtists = (() => {
    try {
      const rec = ev.musicApiData?.recommendations?.similarArtists;
      if (Array.isArray(rec) && rec.length) {
        const lineupNames = new Set(lineup.map(a => (a.name || '').toLowerCase()));
        return rec
          .map(r => (typeof r === 'string' ? { name: r } : r))
          .filter(r => r && r.name && !lineupNames.has(String(r.name).toLowerCase()))
          .slice(0, 3)
          .map(r => ({
            name: r.name,
            match: Number.isFinite(r.matchScore) ? Math.round(r.matchScore) : (Number.isFinite(r.correlationScore) ? Math.round(r.correlationScore) : Math.round((effective || 0) * 0.8))
          }));
      }
    } catch {}
    return [];
  })();

  // Choose the best outbound link (prefer get-in/direct tickets/RA/venue, avoid edmtrain)
  const sanitizeOutboundUrl = (u) => {
    try {
      if (!u) return u;
      const url = new URL(u);
      if ((url.hostname||'').toLowerCase().includes('edmtrain.com')) {
        url.search = '';
        return url.toString();
      }
      return url.toString();
    } catch { return u; }
  };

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
    return best ? sanitizeOutboundUrl(best) : null;
  };
  const ticketUrl = pickBestLink(ev) || '#';
  const hasArtists = Array.isArray(ev.artists) && ev.artists.length > 0;

  return (
    <div
      style={{
        position:'relative', borderRadius: 14, boxShadow: '0 10px 30px rgba(0,0,0,0.08), 0 2px 6px rgba(0,0,0,0.06)', padding: '12px 12px',
        background: 'var(--surface-bg)', WebkitBackdropFilter:'blur(18px)', backdropFilter:'blur(18px)', border: 'none'
      }}
    >
      <div style={{ display:'grid', gridTemplateColumns:'1fr auto 140px', columnGap: 12, alignItems:'start' }}>
        {/* Left */}
        <div style={{ display:'flex', flexDirection:'column', gap: 8, alignItems: 'flex-start' }}>
          <h3 style={{ fontSize: 19, fontWeight: 700, lineHeight: 1.1, color: 'var(--surface-text)', margin: 0 }}>{title}</h3>
          <div style={{ display:'flex', gap: 8, flexWrap:'wrap', width:'100%', justifyContent:'flex-start' }}>
            {genres.map(g => <GenreLabel key={g} text={g} />)}
          </div>
          {hasArtists && (
            <div style={{ display:'flex', flexDirection:'column', gap: 6, width: '100%' }}>
              <div style={{ display:'flex', gap: 8, flexWrap:'wrap', alignItems:'center' }}>
                <span style={{ fontSize: 14, color: 'var(--dm-text-secondary)' }}>Featuring</span>
                {visibleLineup.map(a => (
                  <span key={a.name} style={{ fontSize: 14, fontWeight: a.headliner ? 800 : 600, color: a.headliner ? 'var(--dm-genre)' : 'var(--dm-interactive)' }}>
                    {a.name}{a.headliner ? ' • Headliner' : ''} <span style={{ color:'var(--dm-interactive)' }}>{a.matchScore}%</span>
                  </span>
                ))}
              </div>
              {lineup.length > 3 && (
                <button onClick={() => setShowFullLineup(v => !v)} style={{ background:'none', border:'none', color:'var(--dm-interactive)', fontSize:13, cursor:'pointer', padding:0, textAlign:'left', width:'fit-content' }}>
                  {showFullLineup ? 'Hide lineup' : `+${lineup.length - 3} more`}
                </button>
              )}
            </div>
          )}
          <span style={{ fontSize: 15, fontWeight: 700, color: price === 'Free' ? 'var(--dm-interactive)' : 'var(--dm-text-secondary)' }}>{price}</span>

          {/* Similar to section */}
          {similarArtists.length > 0 && (
            <div style={{ display:'flex', flexDirection:'column', gap: 4, marginTop: 6, width:'100%' }}>
              <span style={{ fontSize: 14, color: 'var(--dm-text-secondary)' }}>Similar to</span>
              {similarArtists.map(s => (
                <div key={s.name} style={{ display:'flex', justifyContent:'space-between' }}>
                  <span style={{ fontSize: 14, color: 'var(--surface-text)' }}>{s.name}</span>
                  <span style={{ fontSize: 13, fontWeight: 800, color: 'var(--dm-interactive)' }}>{s.match}%</span>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Center */}
        <div style={{ display:'flex', flexDirection:'column', gap: 8, alignItems:'center', justifyContent:'flex-start' }}>
          <div style={{ display:'flex', alignItems:'center', gap: 8 }}>
            <div style={{ fontSize: 14, fontWeight: 700, color: 'var(--surface-text)' }}>{dateStr} · {timeStr} · {venueName}</div>
            <span style={{ padding: '2px 6px', borderRadius: 999, fontSize: 11, background:'var(--dm-card-bg)', color: 'var(--dm-urgency)', border:'none' }}>{rel}</span>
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
                height: 28, padding: '0 10px', borderRadius: 8, fontSize: 14, fontWeight: 700,
                display:'flex', alignItems:'center', gap: 6, cursor: 'pointer',
                background: interested ? 'linear-gradient(135deg, var(--dm-interactive), var(--dm-cta))' : 'var(--surface-bg)',
                color: interested ? '#fff' : 'var(--surface-text)', border: interested ? 'none' : '1px solid var(--surface-border)'
              }}
            >
              <span style={{ marginRight: 4 }}>{interested ? '★' : '☆'}</span> Interested
            </button>
            <a
              href={ticketUrl}
              target="_blank"
              rel="noreferrer"
              style={{ height: 28, padding: '0 12px', borderRadius: 8, fontSize: 14, fontWeight: 800, display:'flex', alignItems:'center', background:'linear-gradient(135deg, var(--dm-interactive), var(--dm-cta))', color:'#fff' }}
            >
              Tickets
            </a>
          </div>
        </div>
      </div>
    </div>
  );
}

function MobileEventSections({ userProfile, location, vibeMatch, filters, refreshTick = 0, onDataSourceUpdate, onLocationResolved, onDebugUpdate }) {
  const [events, setEvents] = useState([]);
  const [savedIds, setSavedIds] = useState(new Set());

  // Load saved favourites for interest state
  useEffect(() => {
    (async () => {
      try {
        const r = await fetch('/api/user/profile');
        if (r.ok) { const j = await r.json(); if (Array.isArray(j?.savedEventIds)) setSavedIds(new Set(j.savedEventIds.map(String))); }
      } catch {}
    })();
  }, []);

  // Fetch events (avoid unstable callback dependencies to prevent loops)
  useEffect(() => {
    if (!location) return;
    (async () => {
      const qs = new URLSearchParams({
        lat: String(location.lat || location.latitude || 43.6532),
        lon: String(location.lon || location.longitude || -79.3832),
        city: location.city || 'Toronto',
        radius: '50',
        // edmOnly=false turns off EDM gating by sending edmFocus=false
        edmFocus: filters.edmOnly ? 'true' : 'false',
        enhance: 'false',
        background: 'true',
        vibeMatch: String(Number.isFinite(vibeMatch) ? vibeMatch : (filters?.vibeMatch || 0))
      });
      const url = `/api/events/enhanced?${qs.toString()}`;
      try {
        const r = await fetch(url);
        if (r.ok) {
          const j = await r.json();
          const arr = Array.isArray(j.events) ? j.events : [];
          setEvents(arr);
          if (typeof onDataSourceUpdate === 'function') onDataSourceUpdate({ isReal: true, lastFetch: new Date().toISOString(), eventsFound: Array.isArray(j.events) ? j.events.length : 0, location: location?.city || 'Unknown', vibeMatchFilter: Number.isFinite(vibeMatch) ? vibeMatch : (filters?.vibeMatch || 0) });
          if (typeof onLocationResolved === 'function') onLocationResolved(location);
          if (typeof onDebugUpdate === 'function') onDebugUpdate(j);

          // Fallback: if EDM-only returned nothing, immediately try without EDM gating once
          if (filters.edmOnly && (!arr || arr.length === 0)) {
            try {
              const qs2 = new URLSearchParams({
                lat: String(location.lat || location.latitude || 43.6532),
                lon: String(location.lon || location.longitude || -79.3832),
                city: location.city || 'Toronto',
                radius: '50',
                edmFocus: 'false',
                enhance: 'false',
                background: 'true',
                vibeMatch: String(Number.isFinite(vibeMatch) ? vibeMatch : (filters?.vibeMatch || 0))
              });
              const url2 = `/api/events/enhanced?${qs2.toString()}`;
              const r2 = await fetch(url2);
              if (r2.ok) {
                const j2 = await r2.json();
                const arr2 = Array.isArray(j2.events) ? j2.events : [];
                if (arr2.length > 0) {
                  setEvents(arr2);
                  if (typeof onDataSourceUpdate === 'function') onDataSourceUpdate({ isReal: true, lastFetch: new Date().toISOString(), eventsFound: arr2.length, location: location?.city || 'Unknown', vibeMatchFilter: Number.isFinite(vibeMatch) ? vibeMatch : (filters?.vibeMatch || 0), fallback: 'no-edm-gate' });
                }
              }
            } catch {}
          }
        }
      } catch {}
    })();
  }, [location, filters.edmOnly, vibeMatch, refreshTick]);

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
    // Only future/upcoming events (exclude past dates)
    const now = new Date();
    return list.filter(e => {
      const d = getEventStartLocal(e); return d && d.getTime() >= now.getTime();
    });
  }, [events, savedIds, filters]);

  // Grouping + Local score amplifier (recency + repeated series)
  // Apply vibe threshold locally for display (vibeMatch is min score)
  const minScore = Number.isFinite(vibeMatch) ? vibeMatch : (filters?.vibeMatch || 0);
  const now = new Date();
  const startOfToday = new Date(now); startOfToday.setHours(0,0,0,0);
  const endOfToday = new Date(now); endOfToday.setHours(23,59,59,999);
  const startOfTomorrow = new Date(startOfToday); startOfTomorrow.setDate(startOfToday.getDate()+1);
  const endOfTomorrow = new Date(endOfToday); endOfTomorrow.setDate(endOfToday.getDate()+1);
  const weekAhead = new Date(now.getTime() + 7*86400000);

  // Build series frequency map (use name prefix before dash as coarse series key)
  const seriesCounts = (() => {
    const m = new Map();
    for (const e of filtered) {
      const key = String(e?.name || e?.title || '').toLowerCase().split(' - ')[0].trim();
      if (!key) continue;
      m.set(key, (m.get(key) || 0) + 1);
    }
    return m;
  })();

  // Compute adjusted display scores and cache dt
  // NOTE: Do not discard events client-side by vibe again; API already applies min vibe
  const thresholded = filtered.map(e => {
    const dt = getEventStartLocal(e);
    const base = Number.isFinite(e.personalizedScore) ? e.personalizedScore : (Number.isFinite(e.matchScore) ? e.matchScore : 0);
    let boost = 0;
    if (dt) {
      const hoursUntil = (dt.getTime() - now.getTime()) / 3600000;
      if (hoursUntil <= 3) boost += 10; else
      if (hoursUntil <= 6) boost += 8; else
      if (hoursUntil <= 12) boost += 6; else
      if (hoursUntil <= 24) boost += 5; else
      if (hoursUntil <= 48) boost += 3; else
      if (hoursUntil <= 72) boost += 2;
    }
    const sKey = String(e?.name || e?.title || '').toLowerCase().split(' - ')[0].trim();
    const freq = seriesCounts.get(sKey) || 0;
    if (freq >= 3) boost += 6; else if (freq === 2) boost += 3;
    const displayScore = Math.max(0, Math.min(100, Math.round(base + boost)));
    return { ...e, displayScore, _computedDt: dt };
  });

  // Buckets
  const tonight = thresholded.filter(e => e._computedDt && e._computedDt <= endOfToday);
  const tomorrow = thresholded.filter(e => e._computedDt && e._computedDt > endOfToday && e._computedDt <= endOfTomorrow);
  const upcoming = thresholded.filter(e => e._computedDt && e._computedDt > endOfTomorrow);

  // Must See: top by adjusted score within 7 days, stricter threshold >=85
  const within7d = thresholded.filter(e => e._computedDt && e._computedDt <= weekAhead && e.displayScore >= 85);
  const mustSee = within7d.sort((a,b) => (b.displayScore - a.displayScore)).slice(0, 6);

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
    <div>
      <Section title='Must See' defaultOpen={false}>
        {mustSee.map(ev => (
          <EventCard key={String(ev._id||ev.id)} ev={ev} interested={savedIds.has(String(ev._id||ev.id||''))} onToggleInterest={() => onToggleInterest(ev)} />
        ))}
      </Section>

      <Section title='Tonight' defaultOpen={false}>
        {tonight.map(ev => (
          <EventCard key={`ton-${String(ev._id||ev.id)}`} ev={ev} interested={savedIds.has(String(ev._id||ev.id||''))} onToggleInterest={() => onToggleInterest(ev)} />
        ))}
      </Section>

      <Section title='Tomorrow' defaultOpen={false}>
        {tomorrow.map(ev => (
          <EventCard key={`tom-${String(ev._id||ev.id)}`} ev={ev} interested={savedIds.has(String(ev._id||ev.id||''))} onToggleInterest={() => onToggleInterest(ev)} />
        ))}
      </Section>

      <Section title='Upcoming' defaultOpen={false}>
        {upcoming.map(ev => (
          <EventCard key={`up-${String(ev._id||ev.id)}`} ev={ev} interested={savedIds.has(String(ev._id||ev.id||''))} onToggleInterest={() => onToggleInterest(ev)} />
        ))}
      </Section>

      {mustSee.length === 0 && tonight.length === 0 && tomorrow.length === 0 && upcoming.length === 0 && (
        <div style={{
          marginTop: 12,
          padding: '12px 16px',
          borderRadius: 8,
          border: 'none',
          background: 'rgba(21,21,31,0.6)',
          color: '#AFAFAF'
        }}>
          No events match your current vibe in {location?.city ? `${location.city}${location?.state || location?.region ? ', ' + (location.state || location.region) : ''}` : 'this city'}. Try lowering the vibe threshold or choose another city from the search box.
        </div>
      )}
    </div>
  );
}

export default function EnhancedPersonalizedDashboard() {
  const { data: session, status } = useSession();
  const [dashboardData, setDashboardData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  // 🎵 NEW: Taste collection and events loading states
  const [tasteCollectionStatus, setTasteCollectionStatus] = useState('checking');
  const [eventsLoadingStatus, setEventsLoadingStatus] = useState('pending');
  const [isDemoMode, setIsDemoMode] = useState(false); // Track if using demo data

  // ENHANCED: Data source tracking with weekly deltas
  const [dataSources, setDataSources] = useState({
    spotify: { isReal: false, error: null, lastFetch: null },
    soundstat: { isReal: false, error: null, lastFetch: null },
    events: { isReal: false, error: null, lastFetch: null },
    seasonal: { isReal: false, error: null, lastFetch: null }
  });

  // Weekly delta tracking state with initial demo data
  const [weeklyDeltas, setWeeklyDeltas] = useState({
    genres: {
      'melodic techno': { change: 5, direction: 'up' },
      'melodic house': { change: 2, direction: 'up' },
      'progressive house': { change: 10, direction: 'up' },
      'organic house': { change: -3, direction: 'down' },
      'techno': { change: 1, direction: 'up' }
    },
    soundCharacteristics: {
      energy: { change: 3, direction: 'up' },
      danceability: { change: 2, direction: 'up' },
      positivity: { change: -1, direction: 'down' },
      acoustic: { change: 1, direction: 'up' }
    }
  });

  // NEW: Tooltip state management
  const [activeTooltip, setActiveTooltip] = useState(null);
  const [tooltipPosition, setTooltipPosition] = useState({ x: 0, y: 0 });

  // Event filter state management
  const [userLocation, setUserLocation] = useState(null);
  // Track the location shown in the search component to avoid UI vs fetch mismatch
  const [selectedLocation, setSelectedLocation] = useState(null);
  const [eventFilters, setEventFilters] = useState({
  // Default vibe match set to 50% per requirements
  vibeMatch: 50,
    location: null,
    favourites: false,
    mySubmissions: false,
    national: false,
    international: false,
    edmOnly: true
  });
  // Collect debug data from EnhancedEventList for surface QA
  const [eventsDebug, setEventsDebug] = useState(null);
  // Filters are always visible now (collapse only applies to Add Event panel)
  const [filtersExpanded, setFiltersExpanded] = useState(true);
  // Collapsible user submission panel
  const [submitOpen, setSubmitOpen] = useState(false);
  // Manual refresh trigger (re-fetch using current filters/location)
  const [refreshTick, setRefreshTick] = useState(0);

  // URL flags: allow forcing UI states without code changes
  useEffect(() => {
    try {
      if (typeof window === 'undefined') return;
      const params = new URLSearchParams(window.location.search);
      if (params.get('showSubmission') === '1') setSubmitOpen(true);
    } catch {}
  }, []);
  const [mySubmissionsCount, setMySubmissionsCount] = useState(0);
  // Refs for geolocation gating
  const locationInitializedRef = useRef(false);
  const geoInProgressRef = useRef(false);
  // Ensure we bootstrap data loading only once per auth session
  const bootstrappedRef = useRef(false);

  useEffect(() => {
    // Run once when user is authenticated; avoid re-runs on unrelated state changes
    if (status !== 'authenticated' || !session?.user?.email) return;
    if (bootstrappedRef.current) return;
    bootstrappedRef.current = true;

    console.log('🔐 User is authenticated:', session.user.email);
    try {
      if (typeof window !== 'undefined') {
        window.tikoUserEmail = session.user.email;
      }
    } catch {}

    // Kick off dashboard data fetches
    try { loadDashboardData?.(); } catch (e) { console.error('Dashboard load init failed', e); }
    try { loadWeeklyDeltas?.(); } catch (e) { console.error('Weekly deltas init failed', e); }

    // Initialize location if not yet resolved; use IP with Toronto fallback
    if (!locationInitializedRef.current) {
      locationInitializedRef.current = true;
      try {
        // Prefer IP-based quick detection; fallback to Toronto if it fails
        Promise.resolve(tryIPLocation?.()).catch(() => {
          try { useTorontoFallback?.(); } catch {}
        });
      } catch {
        try { useTorontoFallback?.(); } catch {}
      }
    }
  }, [status, session]);

  // User-initiated geolocation request (replaces autoDetectLocation)
  const requestBrowserLocation = async () => {
    if (geoInProgressRef.current) return;
    geoInProgressRef.current = true;
    try {
      if (navigator.permissions?.query) {
        try { navigator.permissions.query({ name: 'geolocation' }).then(r => console.log('🌍 Permission state:', r.state)); } catch(e) {}
      }
      if (navigator.geolocation) {
        navigator.geolocation.getCurrentPosition(
          async (position) => {
            try {
              const response = await fetch(`/api/location/reverse-geocode?lat=${position.coords.latitude}&lon=${position.coords.longitude}`);
              if (response.ok) {
                const locationData = await response.json();
                console.log('🌍 [Dashboard] Browser location detected:', locationData);
                setUserLocation(locationData);
                setSelectedLocation(locationData);
                setEventFilters(prev => ({ ...prev, location: locationData }));
                geoInProgressRef.current = false;
                return;
              }
            } catch(err) { console.error('🌍 Reverse geocoding failed:', err); }
            const fallbackLocation = { latitude: position.coords.latitude, longitude: position.coords.longitude, city: 'Your Location', country: 'Unknown', region: 'Unknown' };
            setUserLocation(fallbackLocation);
            setSelectedLocation(fallbackLocation);
            setEventFilters(prev => ({ ...prev, location: fallbackLocation }));
            geoInProgressRef.current = false;
          },
          (error) => {
            console.log('🌍 [Dashboard] Geolocation failed:', error.message);
            geoInProgressRef.current = false;
            tryIPLocation();
          },
          { timeout: 10000, enableHighAccuracy: false }
        );
      } else {
        console.log('🌍 [Dashboard] Geolocation unsupported, trying IP');
        tryIPLocation();
        geoInProgressRef.current = false;
      }
    } catch(error) {
      console.error('🌍 [Dashboard] Location request error:', error);
      useTorontoFallback();
      geoInProgressRef.current = false;
    }
  };

  // Method 2: IP-based location detection
  const tryIPLocation = async () => {
    try {
      const response = await fetch('/api/user/get-location');
      if (response.ok) {
        const locationData = await response.json();
        console.log('🌍 [Dashboard] IP location detected:', locationData);
  setUserLocation(locationData);
  setSelectedLocation(locationData);
        setEventFilters(prev => ({
          ...prev,
          location: locationData
        }));
      } else {
        throw new Error('IP location API failed');
      }
    } catch (error) {
      console.log('🌍 [Dashboard] IP location failed:', error.message);
      useTorontoFallback();
    }
  };

  // Method 3: Toronto fallback
  const useTorontoFallback = () => {
    const torontoLocation = {
      city: 'Toronto',
      region: 'Ontario', 
      country: 'Canada',
      latitude: 43.6532,
      longitude: -79.3832,
      lat: 43.6532,
      lon: -79.3832
    };
    console.log('🌍 [Dashboard] Using Toronto fallback location');
  setUserLocation(torontoLocation);
  setSelectedLocation(torontoLocation);
    setEventFilters(prev => ({
      ...prev,
      location: torontoLocation
    }));
  };

  // ⚡ PERFORMANCE-OPTIMIZED: Load dashboard data using cached profile
  const loadDashboardData = async () => {
    try {
      setLoading(true);

      // CLIENT CACHE (sessionStorage) with manual bypass and version bump to surface latest changes
  if (typeof window !== 'undefined') {
        const params = new URLSearchParams(window.location.search);
        const bypassCache = params.get('refresh') === '1' || params.get('nocache') === '1';
        const CACHE_KEY = 'tiko_dashboard_cache_v2';
        const raw = sessionStorage.getItem(CACHE_KEY);
        if (!bypassCache && raw) {
            try {
              const cachedObj = JSON.parse(raw);
              // 5 min TTL client-side
              if (Date.now() - cachedObj._ts < 5 * 60 * 1000 && cachedObj.payload) {
                console.log('⚡ Using client cached dashboard payload');
                setDashboardData(cachedObj.payload);
                // Hydrate dataSources from cached payload and normalize so tooltips don't show mock/static defaults
                const p = cachedObj.payload;
                try {
                  const dsIn = p.dataSources || {};
                  const genreArr = Array.isArray(p.genreProfile?.topGenres) ? p.genreProfile.topGenres : [];
                  const sc = p.soundCharacteristics || {};
                  const seasonalGenres = p.seasonalAnalysis?.genres || {};
                  let inferredTracks = p.genreProfile?.tracksAnalyzed || sc.tracksAnalyzed || genreArr.reduce((a,g)=> a + (typeof g.count==='number'?g.count:0),0) || 0;
                  if (!inferredTracks && genreArr.length > 0) {
                    const withAltSignals = genreArr.filter(g => (
                      typeof g.weight === 'number' || typeof g.pct === 'number' || typeof g.score === 'number' ||
                      typeof g.plays === 'number' || typeof g.listens === 'number' || (typeof g.count === 'number' && g.count > 0)
                    )).length;
                    inferredTracks = Math.max(2, withAltSignals || genreArr.length);
                  }
          const normalizedDS = {
                    spotify: {
                      ...(dsIn.spotify || {}),
                      isReal: (dsIn.spotify?.isReal !== undefined) ? dsIn.spotify.isReal : (genreArr.length > 0 && inferredTracks > 0),
                      tracksAnalyzed: dsIn.spotify?.tracksAnalyzed || inferredTracks,
            confidence: (dsIn.spotify?.confidence != null) ? dsIn.spotify.confidence : (p.genreProfile?.confidence ?? Math.min(1, inferredTracks / 100)),
            error: (dsIn.spotify?.isReal || (genreArr.length > 0 && inferredTracks > 0)) ? null : (dsIn.spotify?.error || null)
                    },
                    soundstat: {
                      ...(dsIn.soundstat || {}),
                      isReal: (dsIn.soundstat?.isReal !== undefined) ? dsIn.soundstat.isReal : (Object.keys(sc).filter(k => typeof sc[k] === 'number').length >= 3 && inferredTracks > 0),
                      tracksAnalyzed: dsIn.soundstat?.tracksAnalyzed || inferredTracks,
            confidence: (dsIn.soundstat?.confidence != null) ? dsIn.soundstat.confidence : (sc.confidence ?? Math.min(1, inferredTracks / 100)),
                      error: (dsIn.soundstat?.isReal || (Object.keys(sc).filter(k => typeof sc[k] === 'number').length >= 3)) ? null : (dsIn.soundstat?.error || null)
                    },
                    seasonal: {
                      ...(dsIn.seasonal || {}),
                      isReal: (dsIn.seasonal?.isReal !== undefined) ? dsIn.seasonal.isReal : (Object.keys(seasonalGenres).length >= 2 && inferredTracks > 0),
                      tracksAnalyzed: dsIn.seasonal?.tracksAnalyzed || inferredTracks,
            confidence: (dsIn.seasonal?.confidence != null) ? dsIn.seasonal.confidence : (p.seasonalAnalysis?.metadata?.confidence ?? Math.min(1, inferredTracks / 100)),
                      error: (dsIn.seasonal?.isReal || (Object.keys(seasonalGenres).length >= 2)) ? null : (dsIn.seasonal?.error || null)
                    },
                    weeklyDeltas: dsIn.weeklyDeltas || undefined
                  };
                  setDataSources(prev => ({ ...prev, ...normalizedDS }));
                } catch (e) {
                  console.warn('Client cache: failed to hydrate dataSources', e.message);
                }
                // Re-run real data detection quickly
                
                const p2 = p; // alias for continuity
                const isRealSpotifyData = p.dataSources?.spotify?.isReal === true;
                const isRealSoundData = p.dataSources?.soundstat?.isReal === true;
                const isRealSeasonalData = p.dataSources?.seasonal?.isReal === true;
                const hasGenres = Array.isArray(p2.genreProfile?.topGenres) && p2.genreProfile.topGenres.length > 0;
                const tracksAnalyzed = p2.genreProfile?.tracksAnalyzed || p2.soundCharacteristics?.tracksAnalyzed || 0;
                const realSourcesCount = [isRealSpotifyData, isRealSoundData, isRealSeasonalData].filter(Boolean).length;
                const allSourcesNonReal = realSourcesCount === 0;
                if (!(allSourcesNonReal && (!hasGenres || tracksAnalyzed === 0))) {
                  setIsDemoMode(false);
                }
                setLoading(false);
                return; // Skip network fetch
              }
            } catch (e) {
              console.warn('Client cache parse failed', e.message);
            }
        }
        if (bypassCache) {
          console.log('⏭️ Bypassing client cache due to URL flag (?refresh=1)');
        }
      }

      // �🚀 FAST LOADING: Use cached profile data instead of live Spotify calls
      const tasteResponse = await fetch('/api/user/cached-dashboard-data');
      if (!tasteResponse.ok) {
        throw new Error(`Cached dashboard API error: ${tasteResponse.status}`);
      }

  const tasteData = await tasteResponse.json();
  // 🔧 Post-fetch normalization (quick win) — ensure dataSources flags exist
  if (tasteData && tasteData.dataSources) {
    const ds = tasteData.dataSources;
    const genreArr = Array.isArray(tasteData.genreProfile?.topGenres) ? tasteData.genreProfile.topGenres : [];
    const sc = tasteData.soundCharacteristics || {};
    let tracksAnalyzedInferred = tasteData.genreProfile?.tracksAnalyzed || sc.tracksAnalyzed || genreArr.reduce((a,g)=> a + (typeof g.count==='number'?g.count:0),0) || 0;
    if (!tracksAnalyzedInferred && genreArr.length > 0) {
      const withAltSignals = genreArr.filter(g => (
        typeof g.weight === 'number' || typeof g.pct === 'number' || typeof g.score === 'number' ||
        typeof g.plays === 'number' || typeof g.listens === 'number' || (typeof g.count === 'number' && g.count > 0)
      )).length;
      if (withAltSignals >= 3 || genreArr.length >= 3) {
        tracksAnalyzedInferred = Math.max(5, withAltSignals || (genreArr.length * 2));
      } else {
        tracksAnalyzedInferred = Math.max(2, withAltSignals || genreArr.length);
      }
    }
    if (ds.spotify && typeof ds.spotify.isReal === 'undefined') {
      ds.spotify.isReal = genreArr.length > 0 && tracksAnalyzedInferred > 0;
      ds.spotify.tracksAnalyzed = tracksAnalyzedInferred;
    }
    if (ds.soundstat && typeof ds.soundstat.isReal === 'undefined') {
      const numericSC = Object.keys(sc).filter(k => typeof sc[k] === 'number');
      ds.soundstat.isReal = numericSC.length >= 3 && tracksAnalyzedInferred > 0;
      ds.soundstat.tracksAnalyzed = tracksAnalyzedInferred;
    }
    if (ds.seasonal && typeof ds.seasonal.isReal === 'undefined') {
      const seasonalGenres = tasteData.seasonalAnalysis?.genres || {};
      ds.seasonal.isReal = Object.keys(seasonalGenres).length >= 2 && tracksAnalyzedInferred > 0;
    }
    tasteData.demoMode = !ds.spotify.isReal && !ds.soundstat.isReal && !ds.seasonal.isReal;
  }
  console.log('📥 [Dashboard] cached-dashboard-data payload keys:', Object.keys(tasteData || {}));
  console.log('📥 [Dashboard] tasteData.dataSources:', tasteData?.dataSources);
      
      // Handle onboarding states
      if (tasteData.needsOnboarding && !tasteData.softOnboarding) {
        console.log('🔄 Hard onboarding required (needsOnboarding true).');
        setLoading(false);
        return;
      }
      if (tasteData.softOnboarding) {
        console.log('🟡 Soft onboarding suggested (showing fallback dashboard stub).');
        // Treat as demo mode but still render dashboard with stub
        setIsDemoMode(true);
      }
      setDashboardData(tasteData);

      // 🎯 REAL DATA DETECTION (HEURISTIC PATCH)
      // Some cached payloads lack correct isReal flags even when real Spotify data is present.
      // Infer reality from presence of rich Spotify objects (tracks/artists) & non-empty genre metrics.
      const spotifyTracksObj = tasteData.tracks || tasteData.topTracks || tasteData.spotifyData?.tracks;
      const spotifyArtistsObj = tasteData.artists || tasteData.artistProfile?.artists || tasteData.spotifyData?.artists;
      const inferredSpotifyTrackCount = (
        (spotifyTracksObj?.items && Array.isArray(spotifyTracksObj.items) && spotifyTracksObj.items.length) ||
        spotifyTracksObj?.total || 0
      );
      const inferredSpotifyArtistCount = (
        (spotifyArtistsObj?.items && Array.isArray(spotifyArtistsObj.items) && spotifyArtistsObj.items.length) ||
        spotifyArtistsObj?.total || 0
      );
      const genreKeys = tasteData.genreProfile && typeof tasteData.genreProfile === 'object'
        ? Object.keys(tasteData.genreProfile).filter(k => typeof tasteData.genreProfile[k] === 'number')
        : [];

      const rawSpotifyIsRealFlag = tasteData.dataSources?.spotify?.isReal === true;
      const isRealSpotifyData = rawSpotifyIsRealFlag || (inferredSpotifyTrackCount >= 10 && inferredSpotifyArtistCount >= 5 && genreKeys.length >= 3);

      // Sound characteristics inference: presence of numeric energy/danceability/positivity or summary
      const sc = tasteData.soundCharacteristics || {};
      const soundMetricKeys = Object.keys(sc).filter(k => typeof sc[k] === 'number');
      const rawSoundIsRealFlag = tasteData.dataSources?.soundstat?.isReal === true;
      const isRealSoundData = rawSoundIsRealFlag || soundMetricKeys.length >= 3 || sc.tracksAnalyzed > 0;

      // Seasonal inference: presence of seasonalAnalysis.seasons object with >1 season entries
      const seasons = tasteData.seasonalAnalysis?.seasons || tasteData.seasonalAnalysis?.seasonal || {};
      const rawSeasonalIsRealFlag = tasteData.dataSources?.seasonal?.isReal === true;
      const isRealSeasonalData = rawSeasonalIsRealFlag || (seasons && Object.keys(seasons).length >= 2);

      const hasGenres = genreKeys.length > 0;
      const inferredTracksAnalyzed = tasteData.genreProfile?.tracksAnalyzed || sc.tracksAnalyzed || inferredSpotifyTrackCount || 0;
      const realSourcesCount = [isRealSpotifyData, isRealSoundData, isRealSeasonalData].filter(Boolean).length;
      const allSourcesNonReal = realSourcesCount === 0;
      const explicitDemoFlag = tasteData.isDemoMode || tasteData.demo === true || tasteData.dataSources?.spotify?.isDemo === true;

      // Only adjust demo mode if not already forced by soft onboarding earlier
      if (!tasteData.softOnboarding) {
  const shouldBeDemo = explicitDemoFlag || (allSourcesNonReal && (!hasGenres || inferredTracksAnalyzed === 0));
  console.log('[DemoMode Eval]', { explicitDemoFlag, allSourcesNonReal, hasGenres, tracksAnalyzed: inferredTracksAnalyzed, shouldBeDemo });
        if (shouldBeDemo) {
          if (!isDemoMode) console.log('🎭 Determined demo mode (all sources non-real or explicit demo flag)');
          setIsDemoMode(true);
        } else {
          if (isDemoMode) console.log('✅ Switching out of demo mode (real data detected)');
          setIsDemoMode(false);
        }
      } else {
        console.log('🟡 Soft onboarding active - keeping demo mode state as set earlier');
      }

      // Load enhanced events data to get real integration stats
      let eventsData = null;
      let eventsSource = {
        isReal: false,
        lastFetch: null,
        eventsFound: 0,
        confidence: 0,
        source: 'mock_data',
        timePeriod: 'static',
        description: 'demo events for UI testing',
        error: 'MOCK_DATA_ACTIVE',
        enhanced: false,
        enhancementStats: null
      };

      // Helper: derive a basic user taste profile from events (used as backfill when Spotify data is missing)
      const buildTasteFromEvents = (evts = []) => {
        try {
          if (!Array.isArray(evts) || evts.length === 0) return null;
          // Top genres from event genres/normalizedGenres
          const genreCounts = new Map();
          evts.forEach(e => {
            const gArr = Array.isArray(e.normalizedGenres) ? e.normalizedGenres : (Array.isArray(e.genres) ? e.genres : []);
            gArr.forEach(g => {
              const key = String(g || '').trim().toLowerCase();
              if (key) genreCounts.set(key, (genreCounts.get(key) || 0) + 1);
            });
          });
          const totalGenres = Array.from(genreCounts.values()).reduce((a,b)=>a+b, 0) || 1;
          const topGenres = Array.from(genreCounts.entries())
            .sort((a,b)=>b[1]-a[1])
            .slice(0,5)
            .map(([label,count]) => ({ name: label, value: Math.round((count/totalGenres)*100) }));

          // Seasonal vibes: compute per event date
          const seasonAgg = { spring:0, summer:0, autumn:0, winter:0 };
          const seasonOf = (d) => {
            try {
              const m = (new Date(d)).getUTCMonth() + 1;
              if (m>=3 && m<=5) return 'spring';
              if (m>=6 && m<=8) return 'summer';
              if (m>=9 && m<=11) return 'autumn';
              return 'winter';
            } catch { return 'winter'; }
          };
          evts.forEach(e => {
            const s = seasonOf(e?.date || e?.startDate || e?.start_time);
            seasonAgg[s] += 100;
          });
          const seasonTotal = seasonAgg.spring + seasonAgg.summer + seasonAgg.autumn + seasonAgg.winter || 1;
          const seasonalProfile = {
            spring: Math.round((seasonAgg.spring/seasonTotal)*100),
            summer: Math.round((seasonAgg.summer/seasonTotal)*100),
            autumn: Math.round((seasonAgg.autumn/seasonTotal)*100),
            winter: Math.round((seasonAgg.winter/seasonTotal)*100)
          };

          // Sound characteristics (if events carry soundProfile)
          const acc = { count: 0, energy: 0, danceability: 0, valence: 0 };
          evts.forEach(e => {
            const sp = e.soundProfile || e.audioFeatures || e.soundCharacteristics;
            if (sp && (sp.energy!=null || sp.danceability!=null || sp.valence!=null)) {
              acc.count += 1;
              if (Number.isFinite(Number(sp.energy))) acc.energy += Number(sp.energy);
              if (Number.isFinite(Number(sp.danceability))) acc.danceability += Number(sp.danceability);
              if (Number.isFinite(Number(sp.valence))) acc.valence += Number(sp.valence);
            }
          });
          const soundCharacteristics = acc.count > 0 ? {
            energy: +(acc.energy/acc.count).toFixed(3),
            danceability: +(acc.danceability/acc.count).toFixed(3),
            valence: +(acc.valence/acc.count).toFixed(3),
            tracksAnalyzed: acc.count
          } : null;

          return { topGenres, seasonalProfile, soundCharacteristics };
        } catch (e) {
          console.warn('⚠️ Failed to derive taste from events:', e.message);
          return null;
        }
      };

      // Skipping enhanced events fetch in this build; eventsSource remains default demo unless set elsewhere.

      // ENHANCED: Process data sources with detailed tracking - preserve API response flags
    // Upgrade isReal when we inferred taste from events or have seasonal profile present
    const inferredFromEvents = (tasteData.genreProfile?.dataSource === 'inferred_from_events');
    const hasSeasonalProfile = !!(tasteData.seasonalProfile && (Object.keys(tasteData.seasonalProfile).length >= 3));
    const newDataSources = {
      spotify: {
        isReal: isRealSpotifyData || inferredFromEvents,
        lastFetch: tasteData.dataSources?.spotify?.lastFetch,
        tracksAnalyzed: inferredTracksAnalyzed || (inferredFromEvents ? (tasteData.genreProfile?.tracksAnalyzed || (eventsSource.eventsFound || 10)) : 0),
        confidence: tasteData.genreProfile?.confidence || ((isRealSpotifyData || inferredFromEvents) ? Math.min(1, ((inferredTracksAnalyzed || eventsSource.eventsFound || 10) / 100)) : 0),
        source: tasteData.dataSources?.spotify?.source || ((isRealSpotifyData || inferredFromEvents) ? 'inferred_spotify_api' : 'cached_profile'),
        timePeriod: 'cached',
        description: (isRealSpotifyData || inferredFromEvents) ? 'Real Spotify listening profile (inferred)' : 'Cached Spotify profile',
        error: (isRealSpotifyData || inferredFromEvents) ? null : tasteData.dataSources?.spotify?.error,
        // Diagnostics
        pending: !!tasteData.genreProfile?.pending,
        demoReason: tasteData.dataSources?.spotify?.demoReason,
        errorDetails: tasteData.dataSources?.spotify?.errorDetails
      },
      soundstat: {
        isReal: isRealSoundData || (inferredFromEvents && !!tasteData.soundCharacteristics),
        lastFetch: tasteData.dataSources?.soundstat?.lastFetch,
        tracksAnalyzed: sc.tracksAnalyzed || inferredTracksAnalyzed || (inferredFromEvents ? (eventsSource.eventsFound || 8) : 0),
        confidence: sc.confidence || ((isRealSoundData || inferredFromEvents) ? 0.6 : 0),
        source: tasteData.dataSources?.soundstat?.source || ((isRealSoundData || inferredFromEvents) ? 'inferred_audio_features' : 'cached_profile'),
        timePeriod: 'cached',
        description: (isRealSoundData || inferredFromEvents) ? 'Audio feature profile (inferred)' : 'Cached audio feature profile',
        error: (isRealSoundData || inferredFromEvents) ? null : tasteData.dataSources?.soundstat?.error,
        // Diagnostics
        pending: !!tasteData.dataSources?.soundstat?.analysisStatus?.pending,
        usedSource: tasteData.dataSources?.soundstat?.usedSource,
        demoReason: tasteData.dataSources?.soundstat?.demoReason,
        errorDetails: tasteData.dataSources?.soundstat?.errorDetails
      },
      events: eventsSource,
      seasonal: {
        isReal: isRealSeasonalData || hasSeasonalProfile,
        lastFetch: tasteData.dataSources?.seasonal?.lastFetch,
        tracksAnalyzed: tasteData.seasonalAnalysis?.metadata?.tracksAnalyzed || inferredTracksAnalyzed || (hasSeasonalProfile ? (eventsSource.eventsFound || 10) : 0),
        confidence: tasteData.seasonalAnalysis?.metadata?.confidence || ((isRealSeasonalData || hasSeasonalProfile) ? 0.5 : 0),
        source: tasteData.dataSources?.seasonal?.source || ((isRealSeasonalData || hasSeasonalProfile) ? 'inferred_seasonal_profile' : 'cached_profile'),
        timePeriod: 'cached',
        description: (isRealSeasonalData || hasSeasonalProfile) ? 'Seasonal listening pattern (inferred)' : 'Seasonal listening pattern',
        error: (isRealSeasonalData || hasSeasonalProfile) ? null : tasteData.dataSources?.seasonal?.error,
        // Diagnostics
        pending: !!tasteData.seasonalAnalysis?.metadata?.pending,
        demoReason: tasteData.dataSources?.seasonal?.demoReason,
        errorDetails: tasteData.dataSources?.seasonal?.errorDetails
      }
    };
      console.log('[Dashboard] Data source real flags', {
        spotify: newDataSources.spotify.isReal,
        soundstat: newDataSources.soundstat.isReal,
        seasonal: newDataSources.seasonal.isReal,
        demoMode: isDemoMode
      });

  setDataSources(newDataSources);

      // Store in sessionStorage client cache
      if (typeof window !== 'undefined') {
        try {
          sessionStorage.setItem('tiko_dashboard_cache_v2', JSON.stringify({ _ts: Date.now(), payload: tasteData }));
        } catch (e) {
          console.warn('Failed to cache dashboard data client-side', e.message);
        }
      }

    } catch (err) {
      console.error('❌ Dashboard loading error:', err);
      setError(err.message);
      // On error, definitely enable demo mode
      setIsDemoMode(true);
    } finally {
      setLoading(false);
    }
  };

  // Load weekly deltas with real data and fallback mechanism
  const loadWeeklyDeltas = async () => {
    try {
      const response = await fetch('/api/user/weekly-deltas');
      const data = await response.json();
      
      // Whether real or fallback data, if the API call succeeds, use the data
      if (data.success) {
        // Update data source tracking
        setDataSources(prev => ({
          ...prev,
          weeklyDeltas: {
            isReal: data.dataSource?.isReal || false,
            lastFetch: data.dataSource?.calculatedAt || new Date().toISOString(),
            confidence: data.dataSource?.confidence || 0,
            cached: data.dataSource?.cached || false,
            daysOfData: data.dataSource?.daysOfData || 0,
            error: data.dataSource?.error,
            fallbackReason: data.dataSource?.fallbackReason
          }
        }));

        // Merge (do not overwrite) so previously visible demo deltas remain when real data omits small/zero changes
        setWeeklyDeltas(prev => ({
          genres: {
            ...(prev?.genres || {}),
            ...(data.deltas?.genres || {})
          },
            soundCharacteristics: {
            ...(prev?.soundCharacteristics || {}),
            ...(data.deltas?.soundCharacteristics || {})
          },
          summary: data.deltas?.summary || prev?.summary,
          dataQuality: data.deltas?.dataQuality || prev?.dataQuality
        }));
      } else {
          // Use the fallback data
      const fallbackDeltas = {
        genres: {
          'melodic techno': { change: 5, direction: 'up' },
          'melodic house': { change: 2, direction: 'up' },
          'progressive house': { change: 10, direction: 'up' },
          'organic house': { change: -3, direction: 'down' },
          'techno': { change: 1, direction: 'up' }
        },
        soundCharacteristics: {
          energy: { change: 3, direction: 'up' },
          danceability: { change: 2, direction: 'up' },
          positivity: { change: -1, direction: 'down' },
          acoustic: { change: 1, direction: 'up' }
        }
      };
      
      setDataSources(prev => ({
        ...prev,
        weeklyDeltas: data.dataSource
      }));
      setWeeklyDeltas(fallbackDeltas);
      }
    } catch (err) {
      console.error('❌ Weekly deltas loading error:', err);
      
      // Update data source with error info
      setDataSources(prev => ({
        ...prev,
        weeklyDeltas: {
          isReal: false,
          lastFetch: new Date().toISOString(),
          confidence: 0,
          error: err.code || 'FETCH_ERROR',
          fallbackReason: err.message || 'Failed to fetch weekly deltas'
        }
      }));
      
      // Fallback to demo data on error
      const fallbackDeltas = {
        genres: {
          'melodic techno': { change: 5, direction: 'up' },
          'melodic house': { change: 2, direction: 'up' },
          'progressive house': { change: 10, direction: 'up' },
          'organic house': { change: -3, direction: 'down' },
          'techno': { change: 1, direction: 'up' }
        },
        soundCharacteristics: {
          energy: { change: 3, direction: 'up' },
          danceability: { change: 2, direction: 'up' },
          positivity: { change: -1, direction: 'down' },
          acoustic: { change: 1, direction: 'up' }
        }
      };
      
      setWeeklyDeltas(fallbackDeltas);
    }
  };

  // NEW: Tooltip event handlers (moved ABOVE getDataIndicator to avoid TDZ ReferenceError when callback invoked during initial render)
  const handleMouseEnter = useCallback((e) => {
    const content = e.target.getAttribute('data-tooltip');
    if (content) {
      setActiveTooltip({ content });
    }
  }, []);

  const handleMouseLeave = useCallback(() => {
    setActiveTooltip(null);
  }, []);

  const handleMouseMove = useCallback((e) => {
    if (activeTooltip) {
      setTooltipPosition({
        x: e.clientX,
        y: e.clientY
      });
    }
  }, [activeTooltip]);

  // NEW: Enhanced data indicator with themed tooltips (COMPREHENSIVE COMPLETION TRACKING)
  const getDataIndicator = useCallback((sourceKey) => {
    const source = dataSources[sourceKey];
    if (!source) return null;

    // Determine base metrics early (local copies)
    let tracksAnalyzed = source.tracksAnalyzed || 0;
    let pending = source.analysisStatus?.pending || source.pending;
    let sourceIsReal = !!source.isReal;

    // Heuristic: promote to real when content is clearly present even if flags are stale
    try {
      if (sourceKey === 'spotify') {
        const tg = Array.isArray(dashboardData?.genreProfile?.topGenres) ? dashboardData.genreProfile.topGenres : [];
        if ((!sourceIsReal || pending) && tg.length >= 3) {
          sourceIsReal = true;
          pending = false;
          if (!tracksAnalyzed) tracksAnalyzed = Math.max(10, tg.length * 2);
        }
      } else if (sourceKey === 'soundstat') {
        const sc = dashboardData?.soundCharacteristics || {};
        const numericSC = Object.keys(sc).filter(k => typeof sc[k] === 'number');
        if ((!sourceIsReal || pending) && numericSC.length >= 3) {
          sourceIsReal = true;
          pending = false;
          if (!tracksAnalyzed) tracksAnalyzed = 10;
        }
      } else if (sourceKey === 'seasonal') {
        const seasonsMap = (dashboardData?.seasonalAnalysis?.genres) || (dashboardData?.seasonalProfile?.profile) || (dashboardData?.seasonalProfile) || {};
        const seasonKeys = Object.keys(seasonsMap).filter(k => ['spring','summer','autumn','fall','winter'].includes(String(k).toLowerCase()));
        if ((!sourceIsReal || pending) && seasonKeys.length >= 2) {
          sourceIsReal = true;
          pending = false;
          if (!tracksAnalyzed) tracksAnalyzed = 10;
        }
      }
    } catch {}

    // NEW: Global demo eligibility only applies to taste-related sources when there is zero real data
  const globalDemoEligible = isDemoMode && ['spotify','soundstat','seasonal','weeklyDeltas'].includes(sourceKey) && (tracksAnalyzed === 0) && !sourceIsReal;

    // 🎯 COMPREHENSIVE DATA QUALITY ASSESSMENT (per-source)
  let isReal = false;
  let confidence = 0;
  let label = '⚠️ Demo Data';
    
    // For real data assessment, check source.isReal flag first
  // If API marked this as real, respect it; we'll show Limited/Partial labels below when counts are low
  if (!sourceIsReal) {
      if (tracksAnalyzed > 0 && !pending) {
        // Some payloads don't set isReal but do include analyzed counts
        isReal = true;
        label = `⚠️ Limited Data (${tracksAnalyzed} tracks)`;
      } else {
        isReal = false;
        label = '⚠️ Demo Data';
      }
  } else if (sourceKey === 'spotify') {
      // Spotify section: Based on actual artists/tracks analyzed
  const artistsAnalyzed = tracksAnalyzed || 0;
      confidence = source.confidence || 0;
      
      if (pending) {
        isReal = false;
        label = '⚠️ Demo Data';
      } else if (artistsAnalyzed >= 10 && confidence >= 0.8) {
        isReal = true;
        label = '✅ Real Data';
      } else if (artistsAnalyzed >= 5) {
        isReal = true;
        label = `✅ Partial Data (${artistsAnalyzed} tracks)`;
      } else if (artistsAnalyzed > 0) {
        isReal = true;
        label = `⚠️ Limited Data (${artistsAnalyzed} tracks)`;
      } else {
        // Zero tracks but flagged real — treat as limited instead of demo
        isReal = true;
        label = '⚠️ Limited Data (0 tracks)';
      }
      
    } else if (sourceKey === 'soundstat') {
      // Sound characteristics: Based on Essentia analysis
      confidence = source.confidence || 0;
      
      if (pending) {
        isReal = false;
        label = '⚠️ Demo Data';
      } else if (tracksAnalyzed >= 10 && confidence >= 0.8) {
        isReal = true;
        label = '✅ Real Data';
      } else if (tracksAnalyzed >= 5) {
        isReal = true;
        label = `✅ Partial Data (${tracksAnalyzed} tracks)`;
      } else if (tracksAnalyzed > 0) {
        isReal = true;
        label = `⚠️ Limited Data (${tracksAnalyzed} tracks)`;
      } else {
        isReal = true;
        label = '⚠️ Limited Data (0 tracks)';
      }
      
    } else if (sourceKey === 'seasonal') {
      // Seasonal vibes: Based on listening history analysis
      confidence = source.confidence || 0;
      
      if (pending) {
        isReal = false;
        label = '⚠️ Demo Data';
      } else if (tracksAnalyzed >= 20 && confidence >= 0.7) {
        isReal = true;
        label = '✅ Real Data';
      } else if (tracksAnalyzed >= 10) {
        isReal = true;
        label = `✅ Partial Data (${tracksAnalyzed} tracks)`;
      } else if (tracksAnalyzed > 0) {
        isReal = true;
        label = `⚠️ Limited Data (${tracksAnalyzed} tracks)`;
      } else {
        isReal = true;
        label = '⚠️ Limited Data (0 tracks)';
      }
      
    } else if (sourceKey === 'events') {
      // Events: Based on actual events found
  const eventsFound = source.eventsFound || 0;
  isReal = source.isReal && eventsFound >= 0 && !source.error;
      confidence = source.confidence || 0;
      label = isReal ? '✅ Real Data' : '⚠️ Demo Data';
    } else if (sourceKey === 'weeklyDeltas') {
      // Weekly deltas indicator
      tracksAnalyzed = source.tracksAnalyzed || 0;
      confidence = source.confidence || 0;
      if (tracksAnalyzed === 0 || source.analysisStatus?.pending) {
        isReal = false;
        label = '⚠️ Pending Deltas';
      } else {
        isReal = true;
        label = '📈 Weekly Deltas';
      }
    }
    
    // 🎯 ENHANCED TOOLTIP with completion percentage and confidence
  let tooltipContent = '';
  const errorChain = [];
  if (source.error) errorChain.push(`error: ${source.error}`);
  if (source.fallbackReason) errorChain.push(`fallback: ${source.fallbackReason}`);
  if (source.apiError) errorChain.push(`apiError: ${source.apiError}`);
  if (source.networkError) errorChain.push(`network: ${source.networkError}`);
  if (source.errorDetails) errorChain.push(`details: ${source.errorDetails}`);
  if (source.demoReason) errorChain.push(`demo: ${source.demoReason}`);
  const errorSummary = errorChain.length ? `\nIssues: ${errorChain.join(' | ')}` : '';
    if (isReal) {
  if (sourceKey === 'events') {
        // Events tooltip (preserved)
        const integrationDetails = [];
        if (source.musicApiIntegration) integrationDetails.push('Spotify/Apple Music');
        if (source.essentiaIntegration) integrationDetails.push('Essentia Audio Analysis');
        const integrations = integrationDetails.length > 0 ? `\nIntegrations: ${integrationDetails.join(', ')}` : '';
        
        let statsText = '';
        if (source.enhancementStats) {
          const stats = source.enhancementStats;
          statsText = `\nEnhanced: ${stats.enhancedEvents}/${stats.totalEvents} events`;
          if (stats.averageBoost > 0) {
            statsText += `\nAvg Score Boost: +${stats.averageBoost.toFixed(1)} pts`;
          }
        }
        
  tooltipContent = `${label}${integrations}\n${source.eventsFound || 0} events found\nLocation: ${source.location || 'Unknown'}\nVibe Match: ${source.vibeMatchFilter || 50}%${statsText}\nLast updated: ${source.lastFetch ? new Date(source.lastFetch).toLocaleString() : 'Unknown'}${errorSummary}`;
      } else if (sourceKey === 'weeklyDeltas') {
        const completionPercent = tracksAnalyzed > 0 ? 100 : 0;
        const confidencePercent = Math.round(confidence * 100);
        tooltipContent = `${label}\nTracks analyzed (recent): ${tracksAnalyzed}\nConfidence: ${confidencePercent}%\nLast updated: ${source.lastFetch ? new Date(source.lastFetch).toLocaleString() : 'Unknown'}${errorSummary}`;
      } else {
        // Music data sections with detailed completion info
        const completionPercent = tracksAnalyzed >= 10 ? 100 : Math.round((tracksAnalyzed / 10) * 100);
        const confidencePercent = Math.round(confidence * 100);
        
  tooltipContent = `${label}\n${tracksAnalyzed} tracks analyzed\nCompletion: ${completionPercent}%\nConfidence: ${confidencePercent}%\nSource: ${source.source || 'spotify'}\nPeriod: ${source.timePeriod || 'recent'}\nLast updated: ${source.lastFetch ? new Date(source.lastFetch).toLocaleString() : 'Unknown'}${errorSummary}`;
        
        // Add analysis method if available
        const analysisMethod = [];
        if (source.spotifyData) analysisMethod.push('Spotify API');
        if (source.essentiaAnalysis) analysisMethod.push('Essentia Audio Features');
        if (analysisMethod.length > 0) {
          tooltipContent += `\nAnalysis: ${analysisMethod.join(', ')}`;
        }
      }
    } else {
      // Fallback/demo data tooltip
  const errorCode = source.error || 'INSUFFICIENT_DATA';
  const fallbackReason = source.errorDetails || source.demoReason || source.fallbackReason || 'Not enough tracks for reliable analysis';
      
      if (sourceKey === 'events') {
  tooltipContent = `${label}\nReason: ${fallbackReason}\nUsing demonstration events${errorSummary}\nNote: Real events require valid location and API access`;
      } else {
        const completionPercent = tracksAnalyzed > 0 ? Math.round((tracksAnalyzed / 10) * 100) : 0;
        const confidencePercent = Math.round(confidence * 100);
        
  const pendingLine = pending ? '\nStatus: Pending analysis (queued)' : '';
  tooltipContent = `${label}\nReason: ${fallbackReason}\nTracks analyzed: ${tracksAnalyzed}\nCompletion: ${completionPercent}%\nConfidence: ${confidencePercent}%${pendingLine}${errorSummary}\nUsing genre-based estimates\nNote: Need 10+ tracks for reliable analysis`;
      }
    }

    return (
      <div 
        className={`${styles.dataIndicator} ${isReal ? styles.realData : styles.fallbackData}`}
        onMouseEnter={handleMouseEnter}
        onMouseLeave={handleMouseLeave}
        onMouseMove={handleMouseMove}
        data-tooltip={tooltipContent}
      >
        {label}
      </div>
    );
  }, [dataSources, isDemoMode, activeTooltip, handleMouseEnter, handleMouseLeave, handleMouseMove]);

  // Delta indicator component
  const getDeltaIndicator = useCallback((type, key) => {
    if (!weeklyDeltas || !weeklyDeltas[type]) return null;
    const normalizedKey = key.toLowerCase().trim();
    const delta = weeklyDeltas[type][normalizedKey];
    if (!delta || typeof delta.change === 'undefined' || Math.abs(delta.change) === 0) return null;
    const isPositive = delta.direction === 'up';
    return {
      arrow: isPositive ? '↗️' : '↘️',
      change: `${Math.abs(delta.change)}%`,
      color: isPositive ? '#00FF88' : '#FF4444'
    };
  }, [weeklyDeltas]);

  // 🎵 NEW: Enhanced taste collection progress with detailed steps
  const handleTasteCollectionComplete = (status) => {
    console.log('🎵 Taste collection completed:', status);
    
    // If user clicked "Continue with Basic Profile", immediately show dashboard
    if (status?.fastMode) {
      console.log('🎵 Fast mode activated - showing dashboard with demo data');
      console.log('🎵 Note: Values shown are demo data, not your real taste profile');
      setTasteCollectionStatus('completed');
      setIsDemoMode(true); // Mark as demo mode
      
      // Clear any stale progress by calling a progress reset endpoint
      fetch('/api/user/reset-taste-progress', { method: 'POST' })
        .then(() => console.log('🎵 Progress reset for future sessions'))
        .catch(err => console.warn('🎵 Progress reset failed:', err.message));
      
      // Load dashboard data immediately for fast mode
      loadDashboardData();
      loadWeeklyDeltas();
      // autoDetectLocation removed
      return;
    }
    
    // Normal completion flow
    setTasteCollectionStatus('completed');
    
    // Load dashboard data after taste collection
    loadDashboardData();
    loadWeeklyDeltas();
    // autoDetectLocation removed
  };

  // 🎵 NEW: Events loading component for when dashboard is ready but events are loading
  const EventsLoadingIndicator = () => (
    <div className={styles.eventsLoadingContainer}>
      <div className={styles.eventsLoader}>
        <div className={styles.searchAnimation}>🔍</div>
        <span className={styles.eventsLoadingText}>Fetching your events</span>
        <div className={styles.loadingDots}>
          <span></span>
          <span></span>
          <span></span>
        </div>
      </div>
    </div>
  );

  // 🔐 CLEAR AUTHENTICATION GATE - No onboarding for unauthenticated users
  if (!session) {
    return (
      <div className={styles.container}>
        <div className={styles.authenticationPrompt}>
          <div className={styles.authContent}>
            <h1 style={{ 
              fontSize: '2.5rem',
              background: 'linear-gradient(135deg, #00CFFF 0%, #FF00CC 100%)',
              WebkitBackgroundClip: 'text',
              WebkitTextFillColor: 'transparent',
              marginBottom: '1rem'
            }}>
              Welcome to TIKO
            </h1>
            <p style={{ 
              color: '#888', 
              marginBottom: '2rem',
              fontSize: '1.1rem',
              lineHeight: '1.5'
            }}>
              Discover EDM events that match your unique music taste.<br/>
              Connect your Spotify account to get personalized recommendations.
            </p>
            <button 
              onClick={() => window.location.href = '/api/auth/signin'}
              className={styles.spotifySignInButton}
              style={{
                background: 'linear-gradient(135deg, #1db954 0%, #1ed760 100%)',
                color: 'white',
                padding: '16px 32px',
                borderRadius: '50px',
                border: 'none',
                cursor: 'pointer',
                fontSize: '18px',
                fontWeight: '600',
                display: 'flex',
                alignItems: 'center',
                gap: '12px',
                margin: '0 auto',
                transition: 'transform 0.2s ease, box-shadow 0.2s ease',
                boxShadow: '0 4px 15px rgba(29, 185, 84, 0.3)'
              }}
              onMouseOver={(e) => {
                e.target.style.transform = 'translateY(-2px)';
                e.target.style.boxShadow = '0 8px 25px rgba(29, 185, 84, 0.4)';
              }}
              onMouseOut={(e) => {
                e.target.style.transform = 'translateY(0)';
                e.target.style.boxShadow = '0 4px 15px rgba(29, 185, 84, 0.3)';
              }}
            >
              <span style={{ fontSize: '20px' }}>🎵</span>
              Connect with Spotify
            </button>
            <p style={{ 
              color: '#666', 
              marginTop: '1.5rem',
              fontSize: '0.9rem'
            }}>
              We'll analyze your music taste to find events you'll love
            </p>
          </div>
        </div>
      </div>
    );
  }

  // 🎵 ENHANCED: First login - show detailed taste collection progress
  if (session && tasteCollectionStatus === 'collecting') {
    return (
      <TasteCollectionProgress 
        onComplete={handleTasteCollectionComplete}
        onTimeout={() => {
          console.log('🎵 Progress timeout - showing dashboard with demo data');
          setTasteCollectionStatus('completed');
          loadDashboardData();
          loadWeeklyDeltas();
          // autoDetectLocation removed
        }}
      />
    );
  }

  if (loading) {
    return (
      <div className={styles.container}>
        <div className={styles.loadingState}>
          <div className={styles.loadingSpinner}></div>
          <p>Loading your personalized dashboard...</p>
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className={styles.container}>
        <div className={styles.errorState}>
          <h2>Unable to load dashboard</h2>
          <p>{typeof error === 'string' ? error : JSON.stringify(error)}</p>
          <button onClick={loadDashboardData} className={styles.retryButton}>
            Try Again
          </button>
        </div>
      </div>
    );
  }

  if (!dashboardData) {
    return (
      <div className={styles.container}>
        <div className={styles.errorState}>
          <p>No dashboard data available</p>
        </div>
      </div>
    );
  }

  return (
    <div className={styles.container}>
      {/* Header removed: now provided by AppLayout for consistency across pages */}

      {/* 🎵 NEW: Demo Mode Notice */}
      {isDemoMode && (
        <div className={styles.demoModeNotice}>
          <div className={styles.demoModeContent}>
            <span className={styles.demoIcon}>⚠️</span>
            <div className={styles.demoText}>
              <strong>Demo Mode Active</strong>
              <p>You're viewing sample data. For personalized results, refresh the page to complete your music taste analysis.</p>
            </div>
            <button 
              className={styles.refreshButton}
              onClick={() => window.location.reload()}
            >
              Refresh & Try Again
            </button>
          </div>
        </div>
      )}
      
      {/* Profile Confidence Indicator */}
      {dashboardData?.profile?.confidence && !isDemoMode && (
        <ConfidenceIndicator 
          confidence={dashboardData.profile.confidence}
          profileType={dashboardData.profile.profileType}
          compact={true}
        />
      )}
      
      <div className={styles.dashboard}>
        {/* ROW 1: TOP 5 GENRES + SEASONAL VIBES */}
        <div className={styles.row1}>
          <div className={styles.leftHalf}>
            <div className={styles.card}>
              <div className={styles.cardHeader}>
                <h2 className={styles.cardTitle}>Your Top 5 Genres</h2>
                {getDataIndicator('spotify')}
              </div>
              <div className={styles.cardContent}>
                {/* Compact mobile summary for genres */}
                {typeof window !== 'undefined' && window.innerWidth <= 640 ? (
                  <div style={{display:'grid', gap:8}}>
                    {(Array.isArray(dashboardData?.genreProfile?.topGenres)
                      ? dashboardData.genreProfile.topGenres
                      : Object.entries(dashboardData?.genreProfile || {})
                          .filter(([k,v]) => typeof v === 'number')
                          .map(([name, score]) => ({ name, score }))
                    )
                      .slice(0,3)
                      .map((g, idx) => {
                        const key = (g.name || g.genre || '').toLowerCase();
                        const delta = getDeltaIndicator('genres', key);
        // Resolve a percent-like value from multiple possible fields
        const rawVal = (g.value!=null?g.value:(g.weight!=null?g.weight*100:(g.score!=null?g.score:(g.pct!=null?(g.pct>1?g.pct:g.pct*100):0))));
        const pctVal = Math.max(0, Math.min(100, Math.round(rawVal)));
        return (
                          <div key={idx} style={{display:'flex', alignItems:'center', justifyContent:'space-between'}}>
                            <div style={{display:'flex', alignItems:'center', gap:8}}>
                              <span style={{fontWeight:600}}>{g.name || g.genre || 'Genre'}</span>
                              {delta && (
                                <span style={{color:delta.color, fontSize:12}}>{delta.arrow} {delta.change}</span>
                              )}
                            </div>
          <div style={{width:120, height:6, background:'rgba(255,255,255,0.1)', borderRadius:4, overflow:'hidden'}}>
          <div style={{width:`${pctVal}%`, height:'100%', background:'linear-gradient(90deg,#00CFFF,#FF00CC)'}} />
                            </div>
                          </div>
                        );
                      })}
                  </div>
                ) : (
                  <Top5GenresSpiderChart 
                    data={dashboardData?.genreProfile?.topGenres || []}
                    dataSource={dataSources.spotify}
                    getDeltaIndicator={getDeltaIndicator}
                  />
                )}
              </div>
            </div>
          </div>
          
          <div className={styles.rightHalf}>
            <div className={styles.card}>
              <div className={styles.cardHeader}>
                <h2 className={styles.cardTitle}>Seasonal Vibes</h2>
                {getDataIndicator('seasonal')}
              </div>
              <div className={styles.cardContent}>
                {/* Compact mobile summary for seasonal vibes */}
                {typeof window !== 'undefined' && window.innerWidth <= 640 ? (
                  <div style={{display:'grid', gap:8}}>
                    {Object.entries((dashboardData?.seasonalProfile?.seasons || dashboardData?.seasonalProfile || dashboardData?.seasonalAnalysis?.seasons) || {})
                      .slice(0,3)
                      .map(([season, val], idx) => (
                        <div key={idx} style={{display:'flex', alignItems:'center', justifyContent:'space-between'}}>
                          <span style={{fontWeight:600}}>{season}</span>
                          <div style={{width:120, height:6, background:'rgba(255,255,255,0.1)', borderRadius:4, overflow:'hidden'}}>
                            {(() => {
                              const raw = (typeof val === 'object' && val != null) ? (val.score ?? val.value ?? 0) : (Number(val) || 0);
                              const pct = raw > 1 ? Math.round(Math.min(100, raw)) : Math.round(Math.min(100, raw * 100));
                              return (
                                <div
                                  style={{
                                    width: `${pct}%`,
                                    height: '100%',
                                    background: 'linear-gradient(90deg,#00CFFF,#FF00CC)'
                                  }}
                                />
                              );
                            })()}
                          </div>
                        </div>
                      ))}
                  </div>
                ) : (
                  <CompactSeasonalVibes data={dashboardData.seasonalProfile || dashboardData.seasonalAnalysis} />
                )}
              </div>
            </div>
          </div>
        </div>

        {/* ROW 2: SOUND CHARACTERISTICS (ENHANCED - NO RED SECTION) */}
        <div className={styles.row2}>
          <div className={styles.fullWidth}>
            <div className={styles.card}>
              <div className={styles.cardHeader}>
                <h2 className={styles.cardTitle}>Your Sound Characteristics</h2>
                {getDataIndicator('soundstat')}
              </div>
              <div className={styles.cardContent}>
                {/* Compact mobile summary for sound characteristics */}
                {typeof window !== 'undefined' && window.innerWidth <= 640 ? (
                  <div style={{display:'grid', gap:8}}>
                    {['energy','danceability','positivity'].map((k) => {
                      const isSoundReal = !!(dataSources?.soundstat?.isReal);
                      const val = isSoundReal ? (dashboardData?.soundCharacteristics?.[k]) : 0;
                      const delta = getDeltaIndicator('soundCharacteristics', k);
                      return (
                        <div key={k} style={{display:'flex', alignItems:'center', justifyContent:'space-between'}}>
                          <div style={{display:'flex', alignItems:'center', gap:8}}>
                            <span style={{textTransform:'capitalize', fontWeight:600}}>{k}</span>
                            {delta && (
                              <span style={{color:delta.color, fontSize:12}}>{delta.arrow} {delta.change}</span>
                            )}
                          </div>
                          <div style={{width:140, height:6, background:'rgba(255,255,255,0.1)', borderRadius:4, overflow:'hidden'}}>
                            <div style={{width:`${Math.min(100, Math.round((val||0)*100))}%`, height:'100%', background:'linear-gradient(90deg,#00CFFF,#FF00CC)'}} />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <SoundCharacteristics 
                    data={dataSources?.soundstat?.isReal ? dashboardData.soundCharacteristics : {}}
                    dataSource={dataSources.soundstat}
                    getDeltaIndicator={getDeltaIndicator}
                  />
                )}
              </div>
            </div>
          </div>
        </div>

        {/* ROW 3: FILTERS + EVENTS */}
        <div className={styles.row3}>
          {/* Filters section: Separate card above events */}
          <div className={styles.fullWidth}>
            <div className={styles.card}>
              <div className={styles.cardHeader}>
                <h2 className={styles.cardTitle}>Your Vibe & City</h2>
              </div>
              <div className={styles.cardContent}>
                <div style={{
                  border: 'none',
                  borderRadius: 12,
                  background: 'transparent',
                  padding: '16px',
                  marginBottom: 0
                }}>
                  {/* Horizontal layout: slider left, location + refresh right */}
                  <div
                    style={{
                      display: 'flex',
                      flexDirection: 'row',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: '1rem',
                      flexWrap: 'wrap'
                    }}
                    className={styles.vibeCityControls}
                  >
                    {/* Left: Vibe slider */}
                    <div style={{
                      display: 'flex',
                      flexDirection: 'column',
                      justifyContent: 'center',
                      minWidth: 260,
                      flex: 1,
                      maxWidth: 720
                    }}>
                      <label style={{ display: 'block', marginBottom: 8, color: 'var(--text-dark)', fontSize: '0.95rem', fontWeight: 700 }}>
                        Vibe Match: {eventFilters.vibeMatch}%
                      </label>
                      <div style={{ position: 'relative', width: '100%' }}>
                        <input
                          type="range"
                          min="0"
                          max="100"
                          value={eventFilters.vibeMatch}
                          onChange={(e) => setEventFilters(prev => ({
                            ...prev,
                            vibeMatch: parseInt(e.target.value)
                          }))}
                          style={{
                            width: '100%',
                            height: 8,
                            background: `linear-gradient(to right, #00CFFF 0%, #FF00CC ${eventFilters.vibeMatch}%, rgba(17,24,39,0.08) ${eventFilters.vibeMatch}%, rgba(17,24,39,0.08) 100%)`,
                            borderRadius: 6,
                            outline: 'none',
                            WebkitAppearance: 'none',
                            cursor: 'pointer',
                            transition: 'background 0.2s ease',
                          }}
                        />
                      </div>
                    </div>

                    {/* Right: Location search (fills right half) + Refresh */}
                    <div style={{
                      display: 'grid',
                      gridTemplateColumns: '1fr auto',
                      alignItems: 'stretch',
                      columnGap: '0.5rem',
                      minWidth: 280,
                      flex: 1
                    }}>
                      {/* Make the search occupy all available width on the right side */}
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div style={{ width: '100%' }}>
                          <EnhancedLocationSearch
                            compact
                            selectedLocation={selectedLocation || userLocation}
                            onLocationSelect={(locationData) => {
                              setSelectedLocation(locationData);
                              setUserLocation(locationData);
                              setEventFilters(prev => ({ ...prev, location: locationData }));
                            }}
                          />
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => setRefreshTick((t) => t + 1)}
                        title="Refresh events"
                        style={{
                          background: 'linear-gradient(135deg, var(--dm-interactive), var(--dm-cta))',
                          border: '1px solid transparent',
                          color: '#fff',
                          padding: '0 12px',
                          height: 40,
                          borderRadius: 999,
                          cursor: 'pointer',
                          fontSize: '0.85rem',
                          fontWeight: 700,
                          display: 'flex',
                          alignItems: 'center',
                          gap: '6px',
                          boxShadow: '0 8px 22px rgba(0,0,0,0.12)'
                        }}
                      >
                        ⟳ Refresh
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* Events section: with Real Data tag in header */}
          <div className={styles.fullWidth}>
            <div className={`${styles.card} ${styles.cardTransparent}`}>
              <div className={styles.cardHeader}>
                <h2 className={styles.cardTitle}>Events Matching Your Vibe</h2>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  {getDataIndicator('events')}
                </div>
              </div>
              <div className={styles.cardContent}>
                
                
                <div style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  margin: '0.5rem 0 0.75rem',
                  padding: '12px 14px',
                  borderRadius: 12,
                  border: 'none', /* remove inner boundary */
                  background: 'transparent',
                  boxShadow: 'none'
                }}>
                  <div style={{ color: 'var(--text-dark)', fontSize: '1rem', fontWeight: 700 }}>
                    See something exciting we’re missing?
                    <span style={{ opacity: 0.85, fontWeight: 500, marginLeft: 6, color: 'var(--text-dim)' }}>Share a link and help the community.</span>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                    {mySubmissionsCount > 0 && (
                      <span style={{ fontSize: '0.85rem', color: 'var(--dm-interactive)', fontWeight: 600 }}>You submitted {mySubmissionsCount} event{mySubmissionsCount>1?'s':''}</span>
                    )}
                    <button
                      type="button"
                      onClick={() => setSubmitOpen(v => !v)}
                      style={{
                        /* TIKO white-theme primary button */
                        background: submitOpen ? 'var(--surface-bg)' : 'linear-gradient(135deg, var(--dm-interactive), var(--dm-cta))',
                        border: submitOpen ? '1px solid var(--surface-border)' : '1px solid transparent',
                        color: submitOpen ? 'var(--surface-text)' : '#fff',
                        padding: '10px 18px',
                        borderRadius: 999,
                        fontWeight: 700,
                        fontSize: '0.95rem',
                        letterSpacing: 0.2,
                        boxShadow: submitOpen ? 'none' : '0 8px 22px rgba(0,0,0,0.12)',
                        transition: 'transform 0.15s ease, box-shadow 0.2s ease',
                        transform: submitOpen ? 'none' : 'translateY(-1px)'
                      }}
                    >
                      {submitOpen ? 'Close' : 'Add an event'}
                    </button>
                  </div>
                </div>

                {submitOpen && (
                  <div className="rounded-xl border border-base-300 p-4 mb-3" style={{ background: 'rgba(255,255,255,0.03)' }}>
                    <p className="text-sm mb-3 opacity-80">Help others discover what’s happening. Share an event link and details. We’ll verify the link before sending it to the admin for approval.</p>
                    <UserEventSuggestForm onSuccess={() => { setSubmitOpen(false); setMySubmissionsCount(c=>c+1); }} onClose={() => setSubmitOpen(false)} defaultCity={(userLocation?.city)||''} />
                  </div>
                )}

                
                {/* Filter chips row */}
                <div style={{ display:'flex', gap: 8, overflowX:'auto', paddingBottom: 12, marginBottom: 20 }}>
                  <FilterChip label='♥ favourites' active={eventFilters.favourites} onClick={() => setEventFilters(prev => ({ ...prev, favourites: !prev.favourites }))} />
                  <FilterChip label='■ my submissions' active={eventFilters.mySubmissions} onClick={() => setEventFilters(prev => ({ ...prev, mySubmissions: !prev.mySubmissions }))} />
                  <FilterChip label='♦ national' active={eventFilters.national} onClick={() => setEventFilters(prev => ({ ...prev, national: !prev.national }))} />
                  <FilterChip label='● international' active={eventFilters.international} onClick={() => setEventFilters(prev => ({ ...prev, international: !prev.international }))} />
                  <FilterChip label='■ EDM only' active={eventFilters.edmOnly} onClick={() => setEventFilters(prev => ({ ...prev, edmOnly: !prev.edmOnly }))} />
                  {/* Removed 'unselect all' chip; unchecking EDM only disables gating */}
                </div>

                {eventsLoadingStatus === 'loading' ? (
                  <EventsLoadingIndicator />
                ) : (
                  <MobileEventSections 
                    userProfile={dashboardData}
                    location={eventFilters.location || userLocation}
                    vibeMatch={eventFilters.vibeMatch}
                    filters={eventFilters}
                    refreshTick={refreshTick}
                    onDataSourceUpdate={(dataSource) => {
                      setDataSources(prev => ({
                        ...prev,
                        events: dataSource
                      }));
                      setEventsLoadingStatus('loaded');
                    }}
                    onLocationResolved={(resolved) => {
                      if (!resolved) return;
                      setSelectedLocation(resolved);
                      setUserLocation(resolved);
                      setEventFilters(prev => ({ ...prev, location: resolved }));
                    }}
                    onDebugUpdate={(dbg) => setEventsDebug(dbg)}
                  />
                )}
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

// TabLink component removed (central nav handled by AppLayout)

