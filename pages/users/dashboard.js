import React, { useState, useEffect, useContext } from 'react';
import { useSession } from 'next-auth/react';
import { useRouter } from 'next/router';
import { pickBestTicketLink } from '../../utils/tickets';
import { useTheme } from '../../contexts/ThemeContext';

const cn = (...xs) => xs.filter(Boolean).join(' ');

// Theme-aware card surface using CSS variables from globals.css
const Card = ({ className = '', children }) => (
  <div className={cn('rounded-2xl card-surface tiko-surface', className)}>{children}</div>
);
const CardContent = ({ className = '', children }) => (
  <div className={cn('p-4', className)}>{children}</div>
);
const Badge = ({ className = '', children }) => (
  <span className={cn('inline-flex items-center gap-1 text-xs font-medium px-2 py-1 rounded-md border border-gray-200 dark:border-[rgba(255,255,255,0.12)]', className)}>{children}</span>
);
const Button = ({ className = '', variant, children, ...props }) => (
  <button className={cn('inline-flex items-center justify-center rounded-md border px-3 py-2 text-sm font-medium transition-colors', variant === 'outline' ? 'bg-transparent border-gray-300 dark:border-[rgba(255,255,255,0.16)] text-inherit' : 'bg-[#111827] text-white border-[#111827] hover:opacity-90', className)} {...props}>{children}</button>
);
const Input = ({ className = '', ...props }) => (
  <input className={cn('border rounded-md px-3 py-2 w-full border-gray-300 dark:border-[rgba(255,255,255,0.16)] bg-white dark:bg-[#131322] text-inherit', className)} {...props} />
);

const TabsContext = React.createContext(null);
function Tabs({ defaultValue, children }) { const [value, setValue] = useState(defaultValue); return <TabsContext.Provider value={{ value, setValue }}>{children}</TabsContext.Provider>; }
function TabsList({ className = '', children }) { return <div className={cn('flex w-full gap-2', className)}>{children}</div>; }
function TabsTrigger({ value, className = '', children, ...props }) { const ctx = useContext(TabsContext); const active = ctx?.value === value; return <button data-state={active?'active':'inactive'} onClick={()=>ctx?.setValue(value)} className={cn('px-3 py-2 rounded-md border text-sm', active ? 'bg-[rgba(0,255,255,0.12)] border-[rgba(0,255,255,0.25)] text-[#00FFFF]' : 'bg-transparent border-gray-300 dark:border-[rgba(255,255,255,0.16)]', className)} {...props}>{children}</button>; }
function TabsContent({ value, children, className='' }) { const ctx = useContext(TabsContext); if (ctx?.value !== value) return null; return <div className={className}>{children}</div>; }

const HoloMiniLogo = ({ size = 24, className = '' }) => (
  <div className={cn('rounded-xl shadow-md flex items-center justify-center select-none', className)} style={{ width: size, height: size, background: 'radial-gradient(100% 100% at 30% 30%, rgba(0,255,255,0.95) 0%, rgba(139,92,246,0.8) 55%, rgba(255,0,204,0.85) 100%)', boxShadow: '0 6px 22px rgba(0,0,0,0.35), inset 0 0 18px rgba(0,255,255,0.25)' }} aria-hidden>
    <span style={{ fontSize: size * 0.5, color: '#0B0B12', fontWeight: 800, lineHeight: 1 }}>♪</span>
  </div>
);

function useKV(key, initialValue) {
  const [val, setVal] = useState(() => {
    if (typeof window === 'undefined') return initialValue;
    try { const raw = window.localStorage.getItem(key); return raw != null ? JSON.parse(raw) : initialValue; } catch { return initialValue; }
  });
  useEffect(() => { if (typeof window === 'undefined') return; try { window.localStorage.setItem(key, JSON.stringify(val)); } catch {} }, [key, val]);
  return [val, setVal];
}

const makeIcon = (label) => ({ size = 16, className = '' }) => <span aria-label={label} className={cn('inline-block align-middle', className)} style={{ width: size, height: size, background: 'currentColor', borderRadius: 3 }} />;
const Music = makeIcon('Music');
const Users = makeIcon('Users');
const Headphones = makeIcon('Headphones');
const MapPin = makeIcon('MapPin');
const CaretDown = makeIcon('CaretDown');
const CaretRight = makeIcon('CaretRight');

export default function Dashboard() {
  const { data: session, status } = useSession();
  const router = useRouter();
  useEffect(()=>{ if (status==='unauthenticated') router.replace('/login'); }, [status, router]);

  // Theme integration
  const { theme } = useTheme();

  const [currentLocation] = useKV('user-location', 'Toronto, ON');
  // Normalized filters aligning with agreed feature matrix (favourites, my-submissions, national, international, edm-only)
  const [activeFilters, setActiveFilters] = useState(['all']);
  const [searchQuery, setSearchQuery] = useState('');
  const [expandedSections, setExpandedSections] = useState({ 'must-see': true, tonight: true, 'coming-soon': false });
  const [musicProfile] = useKV('music-profile', { topGenres: [], soundCharacteristics: [], streamingServices: [] });
  const [userPreferences] = useKV('user-preferences', { venueTypes: [] });

  // Real events pulled from API bridge instead of local storage placeholder
  const [events, setEvents] = useState([]);
  const [loadingEvents, setLoadingEvents] = useState(false);
  const [eventsError, setEventsError] = useState(null);
  const [adaptiveEnabled, setAdaptiveEnabled] = useState(true); // future toggle UI
  const [buildInfo, setBuildInfo] = useState(null);
  const [buildError, setBuildError] = useState(null);
  // EDMtrain usage metrics
  const [edmUsage, setEdmUsage] = useState(null);
  const [edmUsageError, setEdmUsageError] = useState(null);
  const [savedIds, setSavedIds] = useState(new Set());
  const [savingInterest, setSavingInterest] = useState(null); // event id currently toggling
  // Local discovery (geo) & breakdown sheet state
  const [localMode, setLocalMode] = useState(false);
  const [geo, setGeo] = useState(null); // {lat,lon}
  const [breakdownEvent, setBreakdownEvent] = useState(null);

  useEffect(() => {
    if (status !== 'authenticated') return;
    let cancelled = false;
    async function load() {
      try {
        setLoadingEvents(true); setEventsError(null);
        let url = `/api/events/recommendations?limit=50${adaptiveEnabled? '&adaptive=1':''}`;
        if (localMode && geo?.lat != null && geo?.lon != null){
          url += `&lat=${geo.lat}&lon=${geo.lon}`;
        }
        const res = await fetch(url);
        if (!res.ok) throw new Error(`events fetch ${res.status}`);
        const data = await res.json();
        const now = Date.now();
        const parsed = (data.events||[]).map(e => {
          const dateISO = e.date || new Date(now).toISOString();
          const d = new Date(dateISO);
            // derive basic date/time strings
          const dateStr = d.toLocaleDateString(undefined,{ month:'short', day:'numeric'});
          const timeStr = d.toLocaleTimeString(undefined,{ hour:'2-digit', minute:'2-digit'});
          const daysAway = Math.floor((d.getTime() - now)/(1000*60*60*24));
          return {
            id: e.id,
            artist: e.name || e.title || 'Unknown Artist',
            artists: Array.isArray(e.artists) ? e.artists.map(a => (a?.name || a?.artist || a)).filter(Boolean) : [e.name || e.title].filter(Boolean),
            date: dateStr,
            time: timeStr,
            venue: e.venue,
            genres: [e.primaryGenre || 'Electronic'],
            price: typeof e.price === 'number' ? `$${e.price}` : (e.price || 'TBA'),
            vibe: e.vibe || 'high-energy',
            eventType: e.eventType || 'dj set',
            venueType: e.venueType || 'club',
            matchScore: e.matchScore,
            adaptiveScore: e.adaptiveScore,
            adaptiveMeta: e.adaptiveMeta,
            daysAway
          };
        });
        if (!cancelled) setEvents(parsed);
      } catch (err) {
        if (!cancelled) setEventsError(err.message);
      } finally { if (!cancelled) setLoadingEvents(false); }
    }
    load();
    return () => { cancelled = true; };
  }, [status, adaptiveEnabled, localMode, geo?.lat, geo?.lon]);

  // Fetch build info (footer) once authenticated
  useEffect(()=>{ if (status!=='authenticated') return; let dead=false; (async()=>{ try{ setBuildError(null); const r= await fetch('/api/build-info'); if(!r.ok) throw new Error('build-info '+r.status); const j= await r.json(); if(!dead) setBuildInfo(j);} catch(e){ if(!dead) setBuildError(e.message);} })(); return ()=>{dead=true}; },[status]);

  // Fetch EDMtrain usage (admin only will return data, others may 403 silently)
  useEffect(()=>{ if(status!=='authenticated') return; let dead=false; (async()=>{ try{ setEdmUsageError(null); const r= await fetch('/api/admin/edmtrain-usage'); if(!r.ok){ if(r.status!==403) throw new Error('usage '+r.status); return; } const j= await r.json(); if(!dead) setEdmUsage(j); } catch(e){ if(!dead) setEdmUsageError(e.message);} })(); return ()=>{dead=true}; },[status]);

  // Load saved interest (favourites) ids
  useEffect(() => {
    if (status !== 'authenticated') return;
    let dead = false;
    (async () => {
      try {
        const r = await fetch('/api/user/favourites');
        if (!r.ok) return;
        const j = await r.json();
        const ids = Array.isArray(j.favourites) ? j.favourites.map(f => String(f.eventId || f._id)).filter(Boolean) : [];
        if (!dead) setSavedIds(new Set(ids));
      } catch {}
    })();
    return () => { dead = true; };
  }, [status]);

  const toggleFilter = (filter) => {
    if (filter === 'all') return setActiveFilters(['all']);
    setActiveFilters(prev => {
      const cleared = prev.filter(f => f !== 'all');
      if (cleared.includes(filter)) {
        const next = cleared.filter(f => f !== filter);
        return next.length === 0 ? ['all'] : next;
      }
      return [...cleared, filter];
    });
  };
  const groupEventsByTime = (arr) => ({ tomorrow: arr.filter(e=>e.daysAway===1), thisWeekend: arr.filter(e=>e.daysAway>1 && e.daysAway<=7), later: arr.filter(e=>e.daysAway>7) });
  const filteredEvents = (events||[]).filter(event => {
    const q = searchQuery.toLowerCase();
    const matches = (event.artist||'').toLowerCase().includes(q) || (event.venue||'').toLowerCase().includes(q);
    if (!matches) return false;
    if (activeFilters.includes('all')) return true;
    return activeFilters.some(f => {
      switch (f) {
  case 'favourites': return savedIds.has(String(event.id));
        case 'my-submissions': return (event.provider||'').toLowerCase()==='user';
        case 'national': return event.category==='national';
        case 'international': return event.category==='international';
        case 'edm-only': return (event.genres||[]).some(g => /electronic|edm/i.test(g));
        default: return false;
      }
    });
  });
  const { tomorrow, thisWeekend, later } = groupEventsByTime(filteredEvents);
  const calculateVibeMatch = (event, profile) => { let matchScore = 0; const userGenres = (profile.topGenres||[]).map(g=>g.name.toLowerCase()); const eventGenres = (event.genres||[]).map(g=>g.toLowerCase()); const genreMatches = eventGenres.filter(eg => userGenres.some(ug => ug.includes(eg.split(' ')[0]) || eg.includes(ug.split(' ')[0]))); const genreScore = (genreMatches.length/Math.max(eventGenres.length,1))*40; matchScore += genreScore; const soundCharScore = (profile.soundCharacteristics||[]).reduce((acc,char)=>{ if (char.name==='Energy' && event.vibe==='high-energy') return acc+10; if (char.name==='Danceability' && ['rave','dj set'].includes((event.eventType||'').toLowerCase())) return acc+10; if (char.name==='Positivity' && event.vibe==='mainstream') return acc+5; if (char.name==='Acoustic' && (event.eventType||'').toLowerCase().includes('live')) return acc+5; return acc; },0); matchScore += soundCharScore; const venueMatch = (userPreferences.venueTypes||[]).find(v=> v.type===event.venueType && v.selected); if (venueMatch) matchScore+=20; const eventTypeMatch = (userPreferences.venueTypes||[]).find(v=> v.type===event.eventType && v.selected); if (eventTypeMatch) matchScore+=10; return Math.min(Math.round(matchScore),100); };
  const toggleInterest = async (evt) => {
    const id = String(evt.id);
    if (!id) return;
    setSavingInterest(id);
    const has = savedIds.has(id);
    const next = new Set(savedIds);
    try {
      if (has) {
        const r = await fetch(`/api/user/favourites?eventId=${encodeURIComponent(id)}`, { method: 'DELETE' });
        if (!r.ok) throw new Error('remove failed');
        next.delete(id);
      } else {
        const r = await fetch('/api/user/favourites', { method: 'POST', headers: { 'Content-Type':'application/json' }, body: JSON.stringify({ eventId: id }) });
        if (!r.ok) throw new Error('add failed');
        next.add(id);
      }
      setSavedIds(next);
      try { window.dispatchEvent(new CustomEvent('favouritesUpdated', { detail:{ eventId:id, action: has? 'removed':'added', allIds: Array.from(next) } })); } catch {}

      // Patch taste profile (best-effort) using genres + artists
      const genres = Array.isArray(evt.genres) ? evt.genres : [];
      const artists = Array.isArray(evt.artists) ? evt.artists : (evt.artist ? [evt.artist] : []);
      fetch('/api/user/interest-taste-patch', {
        method: 'POST',
        headers: { 'Content-Type':'application/json' },
        body: JSON.stringify({ eventId: id, action: has ? 'remove' : 'add', genres, artists })
      }).catch(()=>{});
    } catch (e) {
      // fail silently for now; optional toast later
    } finally {
      setSavingInterest(null);
    }
  };

  const EventCard = ({ event }) => {
  const realVibeMatch = (adaptiveEnabled && event.adaptiveScore!=null) ? event.adaptiveScore : (event.matchScore || calculateVibeMatch(event, musicProfile||{ topGenres: [], soundCharacteristics: [] }));
    const platforms = (musicProfile.streamingServices||[]).filter(s=>s.connected).map(s=>({ name: s.name }));
    const isToday = event.daysAway===0;
    const ticketUrl = pickBestTicketLink(event) || '#';
    const interested = savedIds.has(String(event.id));
    const nicheFlag = !!event?.adaptiveMeta?.niche?.is_niche;
    const penaltyTotal = event?.adaptiveMeta?.penaltiesApplied?.total_penalty;
    const explanation = event?.adaptiveMeta?.explanation;
    const comp = event?.adaptiveMeta?.components;
  return <Card className="rounded-2xl hover:shadow transition-all" onClick={()=> setBreakdownEvent(event)}>
      <CardContent className="p-6">
        <div className="flex items-start justify-between gap-6">
          <div className="flex-1 space-y-3">
            <div className="flex items-center gap-2">
              <h3 className="text-xl font-bold">{event.artist}</h3>
              {isToday && <Badge className="bg-red-100 text-red-600 border-0">Today</Badge>}
              {adaptiveEnabled && event.adaptiveScore!=null && <Badge className="bg-cyan-600/15 text-cyan-400 border-cyan-500/40" onClick={(e)=>{e.stopPropagation(); setBreakdownEvent(event);}}>A:{realVibeMatch}</Badge>}
              {adaptiveEnabled && nicheFlag && <Badge className="bg-purple-600/15 text-purple-300 border-purple-500/40" title="Niche discovery">Niche</Badge>}
            </div>
            <div className="opacity-80 font-medium">{event.date} • {event.time} • {event.venue}</div>
            <div className="flex items-center gap-2 flex-wrap">
              {(event.genres||[]).slice(0,2).map(genre => <Badge key={genre} className="bg-orange-100 text-orange-700 border-0">{genre}</Badge>)}
              <div className="flex items-center gap-2">{platforms.map((p,i)=><Badge key={i} className="bg-transparent border-0 font-semibold opacity-80">{p.name}</Badge>)}</div>
            </div>
            <div className="text-lg font-bold text-blue-600">{event.price==='TBA' ? 'Free' : event.price}</div>
            {adaptiveEnabled && comp && <div className="grid grid-cols-5 gap-1 pt-1">
              {Object.entries(comp).slice(0,5).map(([k,v])=>{ const pct = Math.round((v.overall||0)*100); return <div key={k} className="flex flex-col items-center bg-white/5 dark:bg-white/5 rounded-md p-1" title={`${k.replace(/_/g,' ')}\nscore:${v.overall?.toFixed(2)} conf:${(v.confidence||0).toFixed(2)}`}> <span className="text-[10px] capitalize truncate max-w-[46px]">{k.split('_')[0]}</span><span className="text-xs font-semibold">{pct}</span></div>; })}
            </div>}
            {adaptiveEnabled && penaltyTotal>0 && <div className="text-[10px] opacity-60">Penalties {Math.round(penaltyTotal*100)}%</div>}
          </div>
          <div className="flex flex-col items-center">
            <div className="relative w-20 h-20" onClick={(e)=>{ e.stopPropagation(); setBreakdownEvent(event); }}>
              <svg width="80" height="80" className="-rotate-90">
                <circle cx="40" cy="40" r="32" stroke="#E5E7EB" strokeWidth="6" fill="transparent" />
                <circle cx="40" cy="40" r="32" strokeWidth="6" fill="transparent" strokeDasharray={`${(realVibeMatch/100)*201.06} 201.06`} className={cn('transition-all', adaptiveEnabled && event.adaptiveScore!=null ? 'stroke-cyan-400' : 'stroke-pink-500')} strokeLinecap="round" />
              </svg>
              <div className="absolute inset-0 flex items-center justify-center"><div className="text-xl font-bold">{realVibeMatch}%</div></div>
            </div>
          </div>
        </div>
        <div className="flex justify-end gap-3 mt-6">
          <Button
            variant={interested ? undefined : 'outline'}
            className={`rounded-full px-6 ${interested ? 'bg-pink-600 border-pink-600 hover:opacity-90' : ''}`}
            disabled={savingInterest === String(event.id)}
            onClick={() => toggleInterest(event)}
          >{savingInterest === String(event.id) ? 'Saving…' : (interested ? 'Interested ✓' : 'Interested')}</Button>
          <Button className="rounded-full px-6" onClick={(e)=>{ e.stopPropagation(); ticketUrl && window.open(ticketUrl,'_blank'); }}>Tickets</Button>
        </div>
      </CardContent>
    </Card>;
  };
  const toggleSection = (section) => setExpandedSections(p => ({ ...p, [section]: !p[section] }));
  if (status !== 'authenticated') return null;
  const rootBg = theme === 'white' ? 'bg-[#EFEFF2] text-[#111]' : 'bg-[#0B0B12] text-white';
  return <div className={cn('min-h-screen transition-colors', rootBg)}>
    <div className={cn('border-b sticky top-0 z-20 border-[rgba(255,255,255,0.12)]', theme==='white' ? 'bg-[#EFEFF2]/90' : 'bg-[#0B0B12]/80', 'backdrop-blur')}> 
      <div className="max-w-4xl mx-auto px-4 py-3 flex items-center justify-between">
        <div className="flex items-center gap-3"><HoloMiniLogo />
          <h1 className="text-xl font-black tracking-tight select-none" style={{ background: 'linear-gradient(135deg, #00CFFF 0%, #8B5CF6 55%, #FF00CC 100%)', WebkitBackgroundClip: 'text', WebkitTextFillColor: 'transparent' }}>TIKO</h1>
          <p className="ml-2 text-sm font-semibold tracking-wide" style={{ color: '#00FFFF' }}>Sync Your Sound. Unlock Your Vibe.</p>
        </div>
        <div className="flex items-center gap-2 text-sm px-3 py-2 rounded-full border"><MapPin size={14} className="text-[#00FFFF]" /><span className="font-medium">{currentLocation}</span></div>
      </div>
    </div>
    <div className="max-w-4xl mx-auto px-4 pt-2 pb-6 space-y-4">
      <Tabs defaultValue="events">
        <TabsList className="grid grid-cols-3 h-12">
          <TabsTrigger value="events" className="text-sm px-2 py-3"><Music size={18} /><span className="ml-2">Events</span></TabsTrigger>
          <TabsTrigger value="music-taste" className="text-sm px-2 py-3"><Headphones size={18} /><span className="ml-2">Music Taste</span></TabsTrigger>
          <TabsTrigger value="profile" className="text-sm px-2 py-3"><Users size={18} /><span className="ml-2">Profile</span></TabsTrigger>
        </TabsList>
        <TabsContent value="events" className="space-y-4 mt-4">
          <div className="relative"><Input placeholder="Search events, artists…" value={searchQuery} onChange={(e)=>setSearchQuery(e.target.value)} className="pl-12" /><div className="absolute left-4 top-1/2 -translate-y-1/2 opacity-60"><Music size={18} /></div></div>
          <Card className="rounded-2xl"><CardContent className="py-2 px-3 flex items-center justify-between min-h-0"><div className="flex-1 text-sm"><span className="font-medium">Missing an event? </span><span className="opacity-75">Share the link.</span></div><Button className="rounded-full px-4 py-1 text-sm h-8">Add event</Button></CardContent></Card>
          <div className="flex gap-2 overflow-x-auto pb-2">{
            ['favourites','my-submissions','national','international','edm-only'].map(f => {
              const label = f === 'favourites' ? `interested${savedIds.size ? ' ('+savedIds.size+')':''}` : f.replace('-', ' ');
              return <Button key={f} variant={activeFilters.includes(f)? undefined : 'outline'} onClick={()=>toggleFilter(f)} className="rounded-full px-4 capitalize">{label}</Button>;
            })
          }</div>
          <div className="flex items-center justify-between">
            <h2 className="text-2xl font-bold">Events Matching Your Vibe</h2>
            <div className="flex items-center gap-2">
              {adaptiveEnabled && <Badge className="bg-cyan-100 text-cyan-700 dark:bg-cyan-600/20 dark:text-cyan-300 border-cyan-400/40" title="Adaptive scoring active (?adaptive=1)">Adaptive</Badge>}
              <Badge className="bg-green-100 text-green-700 border-0">{loadingEvents ? 'Loading' : 'Real Data'}</Badge>
              {edmUsage && edmUsage.ok && edmUsage.enabled && edmUsage.usage && (
                <Badge className="bg-purple-100 text-purple-700 dark:bg-purple-600/20 dark:text-purple-300 border-purple-400/40" title={`EDMtrain usage – hour ${edmUsage.usage.hourly.used}/${edmUsage.usage.hourly.limit}, day ${edmUsage.usage.daily.used}/${edmUsage.usage.daily.limit}`}>EDM {edmUsage.usage.hourly.used}/{edmUsage.usage.hourly.limit}</Badge>
              )}
              <Button variant={localMode? undefined:'outline'} className="rounded-full px-4 py-1 text-xs" onClick={()=>{
                if (!localMode){
                  if (navigator.geolocation){
                    navigator.geolocation.getCurrentPosition(pos=>{
                      setGeo({ lat: +pos.coords.latitude.toFixed(4), lon: +pos.coords.longitude.toFixed(4) });
                      setLocalMode(true);
                    },()=> setLocalMode(false), { enableHighAccuracy:false, timeout:5000 });
                  } else { setLocalMode(false); }
                } else { setLocalMode(false); }
              }}>{localMode? 'Local On':'Local Off'}</Button>
            </div>
          </div>
          {eventsError && <div className="text-red-400 text-sm">Failed to load events: {eventsError}</div>}
          {loadingEvents && !eventsError && <div className="grid gap-4">{Array.from({length:3}).map((_,i)=><Card key={i}><CardContent className="animate-pulse space-y-4"><div className="h-4 bg-white/10 rounded w-1/3" /><div className="h-3 bg-white/10 rounded w-1/2" /><div className="flex gap-2">{Array.from({length:2}).map((_,j)=><div key={j} className="h-6 bg-white/10 w-16 rounded" />)}</div><div className="h-8 bg-white/10 rounded w-24" /></CardContent></Card>)}</div>}
          {!loadingEvents && filteredEvents.length===0 && !eventsError && <div className="text-sm opacity-70 pl-1">No events matched. Try broadening your search.</div>}
          {tomorrow.length>0 && <div className="space-y-4"><div className="rounded-2xl p-4 cursor-pointer" onClick={()=>toggleSection('must-see')} style={{ background: 'linear-gradient(90deg, rgba(59,130,246,0.08), rgba(6,182,212,0.08))' }}><div className="flex items-center justify-between"><h3 className="text-xl font-bold">Must See</h3><div className="opacity-60">{expandedSections['must-see'] ? <CaretDown size={20} /> : <CaretRight size={20} />}</div></div></div>{expandedSections['must-see'] && <div className="space-y-6">{tomorrow.map(e => <EventCard key={e.id} event={e} />)}</div>}</div>}
          {thisWeekend.length>0 && <div className="space-y-4"><div className="rounded-2xl p-4 cursor-pointer" onClick={()=>toggleSection('tonight')} style={{ background: 'linear-gradient(90deg, rgba(59,130,246,0.08), rgba(6,182,212,0.08))' }}><div className="flex items-center justify-between"><h3 className="text-xl font-bold">Tonight / This Week</h3><div className="opacity-60">{expandedSections['tonight'] ? <CaretDown size={20} /> : <CaretRight size={20} />}</div></div></div>{expandedSections['tonight'] && <div className="space-y-6">{thisWeekend.map(e => <EventCard key={e.id} event={e} />)}</div>}</div>}
          {later.length>0 && <div className="space-y-4"><div className="rounded-2xl p-4 cursor-pointer" onClick={()=>toggleSection('coming-soon')} style={{ background: 'linear-gradient(90deg, rgba(59,130,246,0.08), rgba(6,182,212,0.08))' }}><div className="flex items-center justify-between"><h3 className="text-xl font-bold">Coming Soon</h3><div className="opacity-60">{expandedSections['coming-soon'] ? <CaretDown size={20} /> : <CaretRight size={20} />}</div></div></div>{expandedSections['coming-soon'] && <div className="space-y-6">{later.map(e => <EventCard key={e.id} event={e} />)}</div>}</div>}
          {/* Fallback: show a flat list if no grouped sections produced cards */}
          {!loadingEvents && !eventsError && tomorrow.length===0 && thisWeekend.length===0 && later.length===0 && filteredEvents.length>0 && (
            <div className="space-y-6 pt-2">
              {filteredEvents.map(e => <EventCard key={e.id} event={e} />)}
            </div>
          )}
          <div className="pt-6 opacity-60 text-[10px] flex flex-wrap gap-2 items-center">
            <span>Source build:</span>
            {buildInfo && <span className="font-mono">{buildInfo.commit?.slice(0,7)} • {buildInfo.timestamp}</span>}
            {buildError && <span className="text-red-400">{buildError}</span>}
            {!buildInfo && !buildError && <span>loading…</span>}
          </div>
        </TabsContent>
        <TabsContent value="music-taste" className="space-y-4 mt-4">
          <MusicTastePanel />
        </TabsContent>
        <TabsContent value="profile" className="space-y-4 mt-4">
          <ProfilePanel theme={theme} />
          <DataProvenancePanel />
          <KPIAndAccountActions />
        </TabsContent>
      </Tabs>
    </div>
    {breakdownEvent && <AdaptiveBreakdownSheet event={breakdownEvent} onClose={()=> setBreakdownEvent(null)} />}
  </div>;
}

// --- Additional Panels ---
function MusicTastePanel(){
  const [loading,setLoading]=useState(true); const [error,setError]=useState(null); const [taste,setTaste]=useState(null);
  useEffect(()=>{ let dead=false; (async()=>{ try{
    setLoading(true); setError(null);
    const endpoints=['/api/user/taste-profile','/api/spotify/user-taste']; // prefer internal normalized profile first
    for (const ep of endpoints){
      try { const r=await fetch(ep); if(!r.ok) continue; const data=await r.json(); if(dead) return; setTaste(data); break; } catch(e){ /* continue */ }
    }
  }catch(e){ if(!dead) setError(e.message);} finally{ if(!dead) setLoading(false);} })(); return ()=>{dead=true}; },[]);
  const asArray = (val) => { if (Array.isArray(val)) return val; if (val && typeof val==='object') return Object.values(val); return []; };
  const topGenres = asArray(taste?.topGenres || taste?.genres).slice(0,12);
  const topArtists = asArray(taste?.topArtists || taste?.artists).slice(0,10);
  const characteristics = asArray(taste?.soundCharacteristics || taste?.characteristics).slice(0,8);
  return <div className="space-y-4">
    <h2 className="text-lg font-bold" style={{ color: '#00FFFF' }}>Your Music Taste & Preferences</h2>
    {loading && <div className="grid gap-3">{Array.from({length:3}).map((_,i)=><Card key={i}><CardContent className="animate-pulse space-y-3"><div className="h-4 bg-white/10 rounded w-24" /><div className="h-3 bg-white/10 rounded w-3/4" /><div className="h-4 bg-white/10 rounded w-1/2" /></CardContent></Card>)}</div>}
    {error && <Card><CardContent className="text-red-400 text-sm">Failed to load taste: {error}</CardContent></Card>}
    {!loading && !error && taste && <>
      <Card><CardContent>
        <h3 className="font-semibold mb-2">Top Genres</h3>
        {topGenres.length===0 && <div className="text-xs opacity-70">No genres available.</div>}
        <div className="flex flex-wrap gap-2">{topGenres.map(g=>{ const label=g?.name||g; return <Badge key={label} className="bg-[rgba(0,255,255,0.1)] border-[rgba(0,255,255,0.25)] text-[#00FFFF]">{label}</Badge>; })}</div>
      </CardContent></Card>
      <Card><CardContent>
        <h3 className="font-semibold mb-2">Top Artists</h3>
        {topArtists.length===0 && <div className="text-xs opacity-70">No artists available.</div>}
        <ol className="list-decimal ml-5 space-y-1 text-sm opacity-90">{topArtists.map(a=>{ const label=a?.name||a?.artist||a; return <li key={a?.id||label}>{label}</li>; })}</ol>
      </CardContent></Card>
      <Card><CardContent>
        <h3 className="font-semibold mb-2">Characteristics</h3>
        {characteristics.length===0 && <div className="text-xs opacity-70">No characteristic metrics.</div>}
        <div className="grid grid-cols-2 gap-2 text-sm">
          {characteristics.map(c=>{ const name=c?.name||c?.metric||c; const rawVal=c?.value ?? c?.score; const pct=(typeof rawVal==='number' && rawVal<=1)? Math.round(rawVal*100): (typeof rawVal==='number'? rawVal: null); return <div key={name} className="flex justify-between bg-black/10 dark:bg-white/5 rounded-md px-2 py-1"><span>{name}</span><span className="font-semibold">{pct!=null? pct+'%':''}</span></div>; })}
        </div>
      </CardContent></Card>
    </>}
    {!loading && !error && !taste && <Card><CardContent>No taste data yet. Connect Spotify or run collection.</CardContent></Card>}
  </div>;
}

function ProfilePanel({ theme }) {
  const { data: session } = useSession();
  const { changeTheme } = useTheme();
  const [updating,setUpdating]=useState(false);
  const themes=['black','dark','neon','purple','white'];
  const apply=(t)=>{ setUpdating(true); changeTheme(t); setTimeout(()=>setUpdating(false),400); };
  return <div className="space-y-4">
    <h2 className="text-lg font-bold" style={{ color: '#00FFFF' }}>Profile Settings</h2>
    <Card><CardContent className="space-y-2 text-sm">
      <div><span className="font-semibold">User:</span> {session?.user?.name || '—'}</div>
      <div><span className="font-semibold">Email:</span> {session?.user?.email || '—'}</div>
      <div><span className="font-semibold">Theme:</span> <span className="uppercase tracking-wide">{theme}</span></div>
    </CardContent></Card>
    <Card><CardContent>
      <h3 className="font-semibold mb-2">Appearance</h3>
      <div className="flex flex-wrap gap-2">
        {themes.map(t => <Button key={t} onClick={()=>apply(t)} variant={t===theme?undefined:'outline'} className="rounded-full px-4 py-1 text-xs">{t}</Button>)}
      </div>
      {updating && <div className="text-xs mt-2 opacity-70">Applying…</div>}
    </CardContent></Card>
  </div>;
}

// KPI & account action placeholders to fulfill feature matrix while backend endpoints are unified.
function KPIAndAccountActions(){
  return <div className="space-y-4">
    <Card><CardContent>
      <h3 className="font-semibold mb-2">Account Connections</h3>
      <div className="flex flex-wrap gap-2 text-xs">
        {['Spotify','Apple Music','SoundCloud'].map(service => (
          <Badge key={service} className="bg-[rgba(0,255,255,0.08)] border-[rgba(0,255,255,0.25)] text-[#00FFFF]">{service}: <span className="opacity-70 ml-1">Not connected</span></Badge>
        ))}
      </div>
      <div className="mt-3 flex flex-wrap gap-2">
        <Button className="rounded-full px-4 py-1 text-xs">Connect Spotify</Button>
        <Button variant="outline" className="rounded-full px-4 py-1 text-xs">Connect SoundCloud</Button>
        <Button variant="outline" className="rounded-full px-4 py-1 text-xs">Connect Apple Music</Button>
      </div>
    </CardContent></Card>
    <Card><CardContent>
      <h3 className="font-semibold mb-2">KPIs & Indicators</h3>
      <ul className="text-xs space-y-1 opacity-80 list-disc ml-5">
        <li>Source coverage: <span className="font-semibold">—</span></li>
        <li>Personalization freshness: <span className="font-semibold">—</span></li>
        <li>Event dedupe quality: <span className="font-semibold">—</span></li>
        <li>Scoring model version: <span className="font-semibold">—</span></li>
      </ul>
      <div className="mt-2 text-[10px] opacity-60">(Placeholders – wired after data services exposure)</div>
    </CardContent></Card>
    <Card><CardContent>
      <h3 className="font-semibold mb-2">Account Actions</h3>
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" className="rounded-full px-4 py-1 text-xs">Manage Settings</Button>
        <Button variant="outline" className="rounded-full px-4 py-1 text-xs">Sign Out</Button>
        <Button variant="outline" className="rounded-full px-4 py-1 text-xs">End Session</Button>
        <Button variant="outline" className="rounded-full px-4 py-1 text-xs">Delete Account</Button>
        <Button variant="outline" className="rounded-full px-4 py-1 text-xs">Admin Controls</Button>
      </div>
      <div className="mt-2 text-[10px] opacity-60">Actions are currently inert placeholders for safe UI build-out.</div>
    </CardContent></Card>
  </div>;
}

// Data provenance counts & manual adjustments summary
function DataProvenancePanel(){
  const [loading,setLoading]=useState(true); const [error,setError]=useState(null);
  const [taste,setTaste]=useState(null); const [manual,setManual]=useState(null);
  useEffect(()=>{ let dead=false; (async()=>{
    try {
      setLoading(true); setError(null);
      const [t,m] = await Promise.all([
        fetch('/api/user/taste-profile').then(r=> r.ok? r.json(): null).catch(()=>null),
        fetch('/api/user/manual-adjustments').then(r=> r.ok? r.json(): null).catch(()=>null)
      ]);
      if (dead) return; setTaste(t); setManual(m);
    } catch(e){ if(!dead) setError(e.message);} finally { if(!dead) setLoading(false);} })(); return ()=>{dead=true}; },[]);
  const genrePrefs = taste?.genrePreferences?.length || 0;
  const interactionGenres = taste?.interaction_stats?.recency_genre_counts ? Object.keys(taste.interaction_stats.recency_genre_counts).length: 0;
  const manualCounts = manual?.counts || {};
  return <Card><CardContent className="space-y-2 text-xs">
    <h3 className="font-semibold mb-1">Data Provenance</h3>
    {loading && <div className="opacity-60">Loading…</div>}
    {error && <div className="text-red-400">{error}</div>}
    {!loading && !error && <div className="grid grid-cols-2 gap-2">
      <div className="bg-black/10 dark:bg-white/5 rounded p-2 flex flex-col"><span className="opacity-60">Genres</span><span className="font-semibold text-sm">{genrePrefs}</span></div>
      <div className="bg-black/10 dark:bg-white/5 rounded p-2 flex flex-col"><span className="opacity-60">Interaction Genres</span><span className="font-semibold text-sm">{interactionGenres}</span></div>
      <div className="bg-black/10 dark:bg-white/5 rounded p-2 flex flex-col"><span className="opacity-60">Boosted Genres</span><span className="font-semibold text-sm">{manualCounts.boosted_genres||0}</span></div>
      <div className="bg-black/10 dark:bg-white/5 rounded p-2 flex flex-col"><span className="opacity-60">Disliked Genres</span><span className="font-semibold text-sm">{manualCounts.disliked_genres||0}</span></div>
      <div className="bg-black/10 dark:bg-white/5 rounded p-2 flex flex-col"><span className="opacity-60">Boosted Artists</span><span className="font-semibold text-sm">{manualCounts.boosted_artists||0}</span></div>
      <div className="bg-black/10 dark:bg-white/5 rounded p-2 flex flex-col"><span className="opacity-60">Disliked Artists</span><span className="font-semibold text-sm">{manualCounts.disliked_artists||0}</span></div>
    </div>}
    <div className="text-[10px] opacity-50">Counts power adaptive weighting confidence & transparency metrics.</div>
  </CardContent></Card>;
}

// Mobile-first bottom sheet for adaptive breakdown
function AdaptiveBreakdownSheet({ event, onClose }){
  const meta = event?.adaptiveMeta;
  if (!meta) return null;
  const components = meta.components || {};
  const weights = meta.adaptiveWeights || {};
  const penalties = meta.penaltiesApplied || {};
  return <div className="fixed inset-0 z-50 flex flex-col justify-end bg-black/50 backdrop-blur-sm" onClick={onClose}>
    <div className="bg-[#0B0B12] text-white rounded-t-2xl p-4 max-h-[80%] overflow-y-auto w-full" onClick={e=> e.stopPropagation()}>
      <div className="flex items-center justify-between mb-2">
        <h3 className="font-semibold text-lg">Score Breakdown</h3>
        <button onClick={onClose} className="text-sm opacity-70 px-3 py-1 rounded-full bg-white/10">Close</button>
      </div>
      <div className="text-sm mb-2 font-semibold">{event.artist}</div>
      <div className="grid grid-cols-1 gap-2 mb-4">
        {Object.entries(components).map(([k,v])=>{
          const pct = Math.round((v.overall||0)*100);
          const conf = Math.round((v.confidence||0)*100);
          const w = weights[k] != null ? (weights[k]*100).toFixed(1) : '-';
          return <div key={k} className="flex items-center justify-between bg-white/5 rounded-md px-3 py-2 text-xs">
            <div className="flex flex-col"><span className="capitalize font-medium">{k.replace(/_/g,' ')}</span><span className="opacity-60">weight {w}% • conf {conf}%</span></div>
            <div className="text-base font-bold">{pct}</div>
          </div>;
        })}
      </div>
      {penalties.total_penalty>0 && <div className="mb-4 text-xs"><span className="font-semibold">Penalties:</span> −{Math.round(penalties.total_penalty*100)}% (soft adjustment)</div>}
      {meta.niche?.is_niche && <div className="mb-4 text-xs"><span className="font-semibold text-purple-300">Niche Boost Applied</span> • factor {(meta.niche?.nicheFactor||0).toFixed(2)}</div>}
      <div className="text-xs opacity-70">Explanation: {meta.explanation}</div>
      <div className="mt-4 text-[10px] opacity-50">Tap outside to dismiss. This mobile sheet replaces desktop hover tooltips.</div>
    </div>
  </div>;
}
// Canonicalize: optionally redirect /users/dashboard -> /dashboard for a single dashboard entrypoint
// NOTE: Removed redirect here to avoid an infinite loop with /pages/dashboard.js.
// Canonical pattern (Option A): /dashboard -> /users/dashboard. Therefore this page must render content.
// If later we decide to promote /users/dashboard -> /dashboard, invert the redirect (only keep one side).
// getServerSideProps intentionally omitted.
