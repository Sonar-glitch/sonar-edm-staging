import React, { useState, useEffect, useContext, useMemo, useRef, useCallback } from 'react';
import dynamic from 'next/dynamic';
// Lazy load worker status panel (admin-only) to avoid impacting initial dashboard TTI
const DynamicWorkerStatusPanel = dynamic(()=> import('../../components/WorkerStatusPanel'), { ssr:false, loading:()=> <div className="text-[10px] opacity-60">Loading worker telemetry…</div> });
import { useSession, signIn, signOut } from 'next-auth/react';
import { pickBestTicketLink } from '../../utils/tickets';
import { useTheme } from '../../contexts/ThemeContext';
import { getServerSession } from 'next-auth/next';
import { authOptions } from '../api/auth/[...nextauth]';
// Replaced phosphor-react icons with minimal inline SVG placeholders to avoid adding a new dependency.
const Icon = ({ path, size=18, className='' }) => <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" className={className}><path d={path} /></svg>;
// Glyphs tuned to match the Figma look
const Calendar = (props)=> (
  <svg width={props.size||18} height={props.size||18} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" className={props.className}>
    <rect x="3" y="5" width="18" height="16" rx="3" ry="3" />
    <path d="M3 9h18" />
    <path d="M8 3v4M16 3v4" />
  </svg>
);
const MusicNote = (props)=> (
  <svg width={props.size||18} height={props.size||18} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" className={props.className}>
    <path d="M9 19a3 3 0 1 0 0-6 3 3 0 0 0 0 6Z" />
    <path d="M12 13V5l9-2v10" />
  </svg>
);
const User = (props)=> (
  <svg width={props.size||18} height={props.size||18} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" className={props.className}>
    <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" />
    <circle cx="12" cy="7" r="4" />
  </svg>
);
// Simplified map pin (circle + point)
const MapPin = ({ size=18, className='' }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" className={className}>
    <path d="M12 21c4-5 6-8 6-11a6 6 0 0 0-12 0c0 3 2 6 6 11z" />
    <circle cx="12" cy="10" r="2" />
  </svg>
);
const CaretDown = ({ size=20 }) => <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round"><path d="M6 9l6 6 6-6" /></svg>;
const CaretRight = ({ size=20 }) => <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round"><path d="M9 6l6 6-6 6" /></svg>;

// Additional small icons for buttons
const Heart = ({ size=16, className='' }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" className={className}>
    <path d="M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.6l-1-1a5.5 5.5 0 1 0-7.8 7.8l1 1L12 22l7.8-8.6 1-1a5.5 5.5 0 0 0 0-7.8z" />
  </svg>
);
const Ticket = ({ size=16, className='' }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" className={className}>
    <rect x="3" y="7" width="18" height="10" rx="2" ry="2" />
    <path d="M7 7v10M17 7v10" />
    <circle cx="12" cy="12" r="1" />
  </svg>
);

// Placeholder logo (fallback if real component not present)
const HoloMiniLogo = ({ size=28 }) => <div style={{width:size,height:size}} className="rounded-lg bg-gradient-to-br from-cyan-400 to-fuchsia-600 flex items-center justify-center font-bold text-[10px] select-none">TK</div>;

// Explicit UI revision identifier to verify deployment version.
export const DASHBOARD_UI_REV = 'dash-rev-2025-10-19a';

// ---------- Utility / Primitives ----------
const cn = (...xs) => xs.filter(Boolean).join(' ');

const Card = ({ className='', children }) => <div className={cn('glass-card rounded-2xl', className)}>{children}</div>;
const CardContent = ({ className='', children }) => <div className={cn('p-4', className)}>{children}</div>;
const Badge = ({ className='', children }) => <span className={cn('inline-flex items-center gap-1 text-xs font-medium px-2 py-1 rounded-md border border-gray-200 dark:border-[rgba(255,255,255,0.12)]', className)}>{children}</span>;
const Button = ({ className='', variant, children, style, ...props }) => (
  <button
    className={cn(
      'inline-flex items-center justify-center px-3 py-2 text-sm font-semibold transition-colors',
      variant==='primary' ? 'tiko-btn-primary'
      : variant==='action' ? 'tiko-btn-action'
      : variant==='outline' ? 'bg-transparent border border-white/15 hover:bg-white/5'
      : 'tiko-btn-secondary',
      className
    )}
    style={{ borderRadius:'12px', ...style }}
    {...props}
  >{children}</button>
);

// Simple persistent key/value hook (localStorage backed)
function useKV(key, initial){
  const [val,setVal]=useState(()=>{ if(typeof window==='undefined') return initial; try{ const s=localStorage.getItem(key); return s!=null? JSON.parse(s): initial; } catch { return initial; } });
  useEffect(()=>{ try{ localStorage.setItem(key, JSON.stringify(val)); } catch{} },[key,val]);
  return [val,setVal];
}

// Lightweight Tabs implementation
const TabsContext = React.createContext(null);
function Tabs({ defaultValue, children }){ const [value,setValue]=useState(defaultValue); return <TabsContext.Provider value={{value,setValue}}>{children}</TabsContext.Provider>; }
function TabsList({ children, className='' }){
  return <div
    className={cn('rounded-full p-1 border border-white/10 bg-white/5 backdrop-blur grid grid-cols-3 gap-1', className)}
    style={{ boxShadow:'inset 0 0 0 1px rgba(255,255,255,0.15)' }}
  >{children}</div>;
}
function TabsTrigger({ value, children, className='' }){
  const ctx = useContext(TabsContext);
  if (!ctx) {
    // Fallback: render non-interactive button if provider missing
    return <button className={cn('flex items-center justify-center gap-1 rounded-full px-3 py-2 text-xs font-medium border bg-transparent border-white/10', className)}>{children}</button>;
  }
  const active = ctx.value === value;
  return (
    <button
      onClick={()=> ctx.setValue(value)}
      className={cn('flex items-center justify-center gap-1 rounded-full px-3 py-1.5 text-sm font-semibold transition-colors', className)}
      style={active ? { background:'linear-gradient(135deg,#00CFFF 0%, #8B5CF6 60%, #FF00CC 100%)', color:'#0a0b12', boxShadow:'inset 0 0 0 1px rgba(255,255,255,0.18), 0 6px 20px rgba(255,0,204,0.2)', border:'0' } : { border:'1px solid rgba(255,255,255,0.12)', background:'transparent' }}
    >{children}</button>
  );
}
function TabsContent({ value, children, className='' }){
  const ctx = useContext(TabsContext);
  if (!ctx || ctx.value !== value) return null;
  return <div className={className}>{children}</div>;
}

// Basic Input component
const Input = ({ className='', ...props }) => <input {...props} className={cn('tiko-input rounded-2xl px-3 py-2 text-sm', className)} />;

// Main Dashboard component (restored after accidental corruption)
export default function Dashboard(){
  const { data:session, status } = useSession();
  const { theme } = useTheme();
  const [events,setEvents]=useState([]);
  const [loadingEvents,setLoadingEvents]=useState(true);
  const [eventsError,setEventsError]=useState(null);
  const [reloadEvents,setReloadEvents]=useState(0);
  const [searchQuery,setSearchQuery]=useKV('dash-search','');
  const [activeFilters,setActiveFilters]=useKV('dash-filters',['all']);
  const [savedIds,setSavedIds]=useState(new Set());
  const [savingInterest,setSavingInterest]=useState(null);
  const [openBreakdowns,setOpenBreakdowns]=useState(new Set());
  const [expandedSections,setExpandedSections]=useKV('dash-expanded',{ must:true, weekend:true, upcoming:true });
  const [buildInfo,setBuildInfo]=useState(null); const [buildError,setBuildError]=useState(null);
  const [edmUsage,setEdmUsage]=useState(null); const [edmLogs,setEdmLogs]=useState(null); const [loadingEdmLogs,setLoadingEdmLogs]=useState(false);
  const [edmToggle,setEdmToggle]=useState(null); const [loadingToggle,setLoadingToggle]=useState(false); const [toggling,setToggling]=useState(false);
  const [isAdmin,setIsAdmin]=useState(false);
  const [localMode,setLocalMode]=useKV('dash-localMode',false); const [geo,setGeo]=useState(null);
  const [showAddModal,setShowAddModal]=useState(false);
  const [adminModalOpen,setAdminModalOpen]=useState(false);
  const adaptiveEnabled = true; // adaptive-only system per spec

  // Fetch events (basic placeholder - assumes API endpoint exists)
  useEffect(()=>{ if(status!=='authenticated') return; let dead=false; (async()=>{ try{ setLoadingEvents(true); setEventsError(null); const r=await fetch('/api/events/recommendations?limit=120&adaptive=1'); if(!r.ok) throw new Error('events '+r.status); const j=await r.json(); if(!dead) setEvents(Array.isArray(j.events)? j.events: (Array.isArray(j)? j: [])); } catch(e){ if(!dead) setEventsError(e.message);} finally { if(!dead) setLoadingEvents(false);} })(); return ()=>{dead=true}; },[status,reloadEvents]);

  // Favourites
  useEffect(()=>{ if(status!=='authenticated') return; let dead=false; (async()=>{ try{ const r=await fetch('/api/user/favourites'); if(!r.ok) return; const j=await r.json(); const ids = Array.isArray(j.favourites)? j.favourites.map(f=> String(f.eventId||f._id)).filter(Boolean): []; if(!dead) setSavedIds(new Set(ids)); } catch{} })(); return ()=>{dead=true}; },[status]);
  // Build info & edm usage & admin
  useEffect(()=>{ if(status!=='authenticated') return; let dead=false; (async()=>{ try{ const r=await fetch('/api/build-info'); if(r.ok){ const j=await r.json(); if(!dead) setBuildInfo(j);} else if(!dead) setBuildError('build-info '+r.status); } catch(e){ if(!dead) setBuildError(e.message);} })(); return ()=>{dead=true}; },[status]);
  useEffect(()=>{ let dead=false; (async()=>{ try{ const r=await fetch('/api/admin/status'); if(r.ok){ const j=await r.json(); if(!dead) setIsAdmin(!!j.isAdmin || !!j.ok); } } catch{} })(); return ()=>{dead=true}; },[]);
  useEffect(()=>{ if(status!=='authenticated') return; let dead=false; (async()=>{ try{ const r=await fetch('/api/admin/edmtrain-usage'); if(!r.ok){ if(r.status!==403) throw new Error('edm '+r.status); return; } const j=await r.json(); if(!dead) setEdmUsage(j);} catch(e){ /* ignore */ } })(); return ()=>{dead=true}; },[status]);
  // EDMtrain runtime toggle status
  useEffect(()=>{ if(status!=='authenticated') return; let dead=false; (async()=>{ try{ setLoadingToggle(true); const r=await fetch('/api/admin/edmtrain-toggle'); if(r.ok){ const j=await r.json(); if(!dead) setEdmToggle(j); } } finally { if(!dead) setLoadingToggle(false);} })(); return ()=>{dead=true}; },[status,reloadEvents]);

  const toggleFilter=(f)=>{ if(f==='all') return setActiveFilters(['all']); setActiveFilters(prev=>{ const base=prev.filter(x=> x!=='all'); if(base.includes(f)){ const next=base.filter(x=> x!==f); return next.length? next:['all']; } return [...base,f]; }); };
  const toggleBreakdown=(id)=> setOpenBreakdowns(s=>{ const n=new Set(s); n.has(id)? n.delete(id): n.add(id); return n; });
  const [minMatchScore,setMinMatchScore]=useKV('dash-minMatchScore',50);
  const [mustSeeTopPercent,setMustSeeTopPercent]=useKV('dash-mustSeeTopPercent',15);
  const [showDebug,setShowDebug]=useKV('dash-showDebug',false);

  const filteredEvents = events.filter(ev=>{ const q=searchQuery.toLowerCase(); const namePart=(ev.artist||ev.name||'').toLowerCase(); const venuePart=(ev.venue||'').toLowerCase(); const matches= namePart.includes(q) || venuePart.includes(q); if(!matches) return false; if((ev.adaptiveScore||0) < (minMatchScore||0)) return false; if(activeFilters.includes('all')) return true; return activeFilters.some(f=>{ switch(f){ case 'favourites': return savedIds.has(String(ev.id)); case 'edm-only': return (ev.genres||[]).some(g=> /edm|electronic/i.test(g)); case 'submitted': return !!(ev.submitted || ev.isSubmitted || ev.source==='user' || ev.provider==='user' || ev.sourceProvider==='user'); default: return true; } }); });
  const sorted=[...filteredEvents].sort((a,b)=>(b.adaptiveScore||0)-(a.adaptiveScore||0));
  const topCount = Math.max(1, Math.round(sorted.length * (mustSeeTopPercent/100)));
  const must = sorted.slice(0, topCount);
  const rest = sorted.slice(topCount);
  const mustSeeThreshold = must.length? (must[must.length-1].adaptiveScore||0): null;
  const now=new Date(); const dow=now.getDay(); const friOffset=(5-dow+7)%7; const friday=new Date(now.getFullYear(),now.getMonth(),now.getDate()+friOffset); const sunday=new Date(friday.getFullYear(),friday.getMonth(),friday.getDate()+2,23,59,59);
  // Tonight: events happening today (local time)
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const endOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59);
  const tonight = rest.filter(e=>{ try{ const d=new Date(e.dateISO || e.date); return d>=startOfToday && d<=endOfToday; } catch { return false; } });
  const weekend = rest.filter(e=>{ try{ const d=new Date(e.dateISO || e.date); return d>=friday && d<=sunday; } catch { return false; } });
  const upcoming = rest.filter(e=> !weekend.includes(e) && !tonight.includes(e));
  const [groupVisible,setGroupVisible]=useKV('dash-groupVisible',{ must:5, weekend:5, upcoming:5 });
  const incGroup=(g,total)=> setGroupVisible(v=> ({...v, [g]: Math.min(total, v[g]+5)}));
  const slice=(g,arr)=> arr.slice(0, groupVisible[g]);
  const toggleInterest= async (evt)=>{ const id=String(evt.id); if(!id) return; setSavingInterest(id); const has=savedIds.has(id); const next=new Set(savedIds); try { if(has){ const r=await fetch(`/api/user/favourites?eventId=${encodeURIComponent(id)}`,{method:'DELETE'}); if(!r.ok) throw new Error('rm'); next.delete(id);} else { const r=await fetch('/api/user/favourites',{method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({eventId:id})}); if(!r.ok) throw new Error('add'); next.add(id);} setSavedIds(next); } catch { /* silent */ } finally { setSavingInterest(null);} };
  const openSection=(key)=> setExpandedSections(s=> ({...s, [key]: !s[key]}));

  // Taste profile hooks early for stable order
  const [tasteProfile,setTasteProfile]=useState(null);
  useEffect(()=>{ if(status!=='authenticated') return; let dead=false; (async()=>{ try{ const r=await fetch('/api/user/taste-profile'); if(r.ok){ const j=await r.json(); if(!dead) setTasteProfile(j);} } catch{} })(); return ()=>{dead=true}; },[status]);
  const userTopGenres = useMemo(()=>{ const raw=(tasteProfile?.topGenres||tasteProfile?.genres)||[]; return raw.map(g=> (g?.name||g)?.toString().toLowerCase()).filter(Boolean); },[tasteProfile]);
  const userTopArtists = useMemo(()=>{ const raw=(tasteProfile?.topArtists||tasteProfile?.artists)||[]; return raw.map(a=> (a?.name||a?.artist||a)?.toString().toLowerCase()).filter(Boolean); },[tasteProfile]);
  const kpiData = useMemo(()=>{ const total=events.length; const providerCounts = events.reduce((acc,e)=>{ const p=e.provider||'unknown'; acc[p]=(acc[p]||0)+1; return acc; },{}); const distinctProviders = Object.keys(providerCounts).length; const uniqueIds = new Set(events.map(e=> e.id)).size; const duplicates = total - uniqueIds; const ts = tasteProfile?.generated_at||tasteProfile?.updated_at||tasteProfile?.timestamp; let freshnessHours = null; if(ts){ const tMs=Date.parse(ts); if(!isNaN(tMs)) freshnessHours = Math.round((Date.now()-tMs)/(1000*60*60)); } const modelVersion = buildInfo?.scoringModelVersion || buildInfo?.modelVersion || (buildInfo?.commit? buildInfo.commit.slice(0,7): null); return { sourceCoverage:{ distinct:distinctProviders, total, providerCounts }, personalizationFreshnessHours:freshnessHours, dedupeQuality:{ unique:uniqueIds, total, duplicates }, modelVersion}; },[events,tasteProfile,buildInfo]);

  // Tab selection (moved before early return to keep hook order consistent across renders)
  const [initialTab,setInitialTab] = useState('events');
  useEffect(()=>{
    try{
      const qs = new URLSearchParams(window.location.search);
      const tab = qs.get('tab');
      if(tab && ['events','music-taste','profile'].includes(tab)) setInitialTab(tab);
    }catch{}
  },[]);

  // If not authenticated, redirect to branded sign-in surface (/) instead of NextAuth built-in UI
  useEffect(()=>{ if(status==='unauthenticated'){ try{ window.location.href='/?callbackUrl='+ encodeURIComponent('/users/dashboard'); } catch{} } },[status]);
  if(status!=='authenticated'){
    return <div className={cn('min-h-screen flex items-center justify-center text-sm', theme==='white'? 'bg-[var(--app-page-bg)] text-[var(--dm-text-primary)]':'bg-[var(--tiko-page-bg)] text-[var(--tiko-text-primary)]')} data-ui-rev={DASHBOARD_UI_REV}>
      <div className="flex flex-col items-center gap-3 opacity-80">
        <HoloMiniLogo size={40} />
        <div className="font-semibold">{status==='loading'? 'Restoring session…':'Redirecting to login…'}</div>
        <div className="text-[10px] tracking-wide uppercase" data-ui-rev={DASHBOARD_UI_REV}>UI {DASHBOARD_UI_REV}</div>
      </div>
    </div>;
  }
  const rootBg = theme==='white'? 'bg-[var(--app-page-bg)] text-[var(--dm-text-primary)]':'bg-[var(--tiko-page-bg)] text-[var(--tiko-text-primary)]';
  const currentLocation = geo? `${geo.lat},${geo.lon}`:'Auto';

  // ---------- Event Card ----------
  const EventCard = ({ event }) => {
    const score = event.adaptiveScore!=null? event.adaptiveScore: 0;
    const provider = event.provider || event.sourceProvider || null;
    const meta = event.adaptiveMeta;
    const comp = meta?.components;
    const manual = comp?.manual_adjustments?.overall;
    const manualPts = manual!=null? Math.round((manual||0)*100): null; // show as points contribution already included
    const open = openBreakdowns.has(event.id);
    const ticketUrl = pickBestTicketLink(event) || '#';
    const interested = savedIds.has(String(event.id));
    const colorTier = score>=75? '#FF1FB8': score>=50? '#00B7D9': '#5558DD';
    const componentColor=(val)=> val>=0.66? '#FF1FB8': val>=0.33? '#00B7D9': '#5558DD';
    // Overlap calculations
    const eventGenres = (event.genres||[]).map(g=> g.toString().toLowerCase());
    const genreOverlap = (userTopGenres.length && eventGenres.length)? Math.round((eventGenres.filter(g=> userTopGenres.includes(g)).length / eventGenres.length)*100): null;
    const eventArtists = (event.artists||[]).map(a=> a.toString().toLowerCase());
    const artistOverlap = (userTopArtists.length && eventArtists.length)? Math.round((eventArtists.filter(a=> userTopArtists.includes(a)).length / eventArtists.length)*100): null;
    return <Card className="rounded-2xl hover:shadow transition-all">
      <CardContent className="p-6">
        <div className="flex items-start justify-between gap-6">
          <div className="flex-1 space-y-3">
            <div className="flex items-center gap-2 flex-wrap">
              <h3 className="text-xl font-bold">{event.artist || event.name}</h3>
              {score!=null && <Badge className="bg-[#10353f] text-cyan-200 border-cyan-500/30 cursor-pointer" title="Adaptive score (click for breakdown)" onClick={()=> toggleBreakdown(event.id)}>{score}%</Badge>}
              {/* Manual adjustment badge removed to simplify card per spec */}
              {(genreOverlap!=null || artistOverlap!=null) && <Badge className="bg-[#1d2438] text-indigo-200 border-indigo-400/30" title="Taste overlap">Genres {genreOverlap??0}% • Artists {artistOverlap??0}%</Badge>}
            </div>
            <div className="opacity-80 font-medium">{(()=>{ try { const raw=event.dateISO||event.date; if(!raw) return 'Unknown date'; const d=new Date(raw); if(isNaN(d)) return raw; const ds=d.toLocaleDateString(undefined,{month:'short', day:'numeric'}); const ts=d.toLocaleTimeString(undefined,{hour:'2-digit',minute:'2-digit'}); return `${ds}${ts? ' • '+ts:''}`; } catch { return event.date||'Unknown date'; } })()} • {event.venue}{provider && <span className="opacity-60"> • {provider}</span>}</div>
            <div className="flex items-center gap-2 flex-wrap">{(event.genres||[]).slice(0,2).map(g=> <Badge key={g} className="bg-orange-100 text-orange-700 border-0">{g}</Badge>)}</div>
            <div className="text-lg font-bold text-blue-600">{event.price==='TBA'? 'Free': event.price}</div>
            {/* Component mini-bars removed for lean card view */}
          </div>
          <div className="flex flex-col items-center">
            <div className="relative w-20 h-20 cursor-pointer" onClick={()=> toggleBreakdown(event.id)}>
              <svg width="80" height="80" className="-rotate-90">
                <defs>
                  <linearGradient id={`scoreGrad-${event.id}`} x1="0" y1="0" x2="80" y2="80" gradientUnits="userSpaceOnUse">
                    <stop offset="0%" stopColor="#00CFFF" />
                    <stop offset="58%" stopColor="#8B5CF6" />
                    <stop offset="100%" stopColor="#FF00CC" />
                  </linearGradient>
                </defs>
                <circle cx="40" cy="40" r="32" stroke="rgba(255,255,255,0.08)" strokeWidth="6" fill="transparent" />
                <circle cx="40" cy="40" r="32" strokeWidth="6" fill="transparent" strokeDasharray={`${(score/100)*201.06} 201.06`} stroke={`url(#scoreGrad-${event.id})`} className="transition-all" strokeLinecap="round" style={{ filter:'drop-shadow(0 0 10px rgba(0,207,255,0.45))' }} />
              </svg>
              <div className="absolute inset-0 flex items-center justify-center"><div className="text-xl font-extrabold text-white" style={{ textShadow:'0 0 6px rgba(255,255,255,0.25), 0 0 10px rgba(0,207,255,0.35)' }}>{score}%</div></div>
            </div>
          </div>
        </div>
        <div className="mt-4 flex gap-2 justify-start">
          <Button size="sm" variant={interested? 'secondary':'outline'} disabled={savingInterest===String(event.id)} onClick={()=> toggleInterest(event)} className={cn('px-4', interested && 'shadow-[0_0_0_1px_rgba(255,255,255,0.15)_inset]')}>
            {savingInterest===String(event.id)? 'Saving…' : (
              <span className="flex items-center gap-2">
                <Heart size={14} />
                {interested? 'Interested' : 'Interested'}
              </span>
            )}
          </Button>
          {ticketUrl && <Button size="sm" variant="action" className="px-4" onClick={()=> window.open(ticketUrl,'_blank')}>
            <span className="flex items-center gap-2">
              <Ticket size={14} />
              Tickets
            </span>
          </Button>}
        </div>
        {open && meta && <EventBreakdown meta={meta} />}
      </CardContent>
    </Card>;
  };

  // Main return

  // Allow selecting initial tab via query param (?tab=events|music-taste|profile)
  

  return <div className={cn('min-h-screen transition-colors font-[var(--tiko-font-family)]', rootBg)} data-ui-rev={DASHBOARD_UI_REV}>
    <DashboardPageStyles />
    <ErrorBoundary>
    <Header currentLocation={currentLocation} />
    <div className="max-w-4xl mx-auto px-4 pt-2 pb-6 space-y-4">
      <Tabs key={initialTab} defaultValue={initialTab}>
        <TabsList className="grid grid-cols-3 h-12">
          <TabsTrigger value="events" className="text-sm px-2 py-3"><Calendar size={18} /><span className="ml-2">Events</span></TabsTrigger>
          <TabsTrigger value="music-taste" className="text-sm px-2 py-3"><MusicNote size={18} /><span className="ml-2">Music Taste</span></TabsTrigger>
          <TabsTrigger value="profile" className="text-sm px-2 py-3"><User size={18} /><span className="ml-2">Profile</span></TabsTrigger>
        </TabsList>
        <TabsContent value="events" className="space-y-4 mt-4">
          <FestivalsBanner />
          <SearchBar query={searchQuery} setQuery={setSearchQuery} />
          <QuickAddCTA onOpen={()=> setShowAddModal(true)} />
          <FilterBar activeFilters={activeFilters} toggleFilter={toggleFilter} savedCount={savedIds.size} />
          {/* Instrumentation panels removed from user-facing Events tab; relocated to pipeline admin view. */}
          <EventsHeader adaptiveEnabled={adaptiveEnabled} loading={loadingEvents} localMode={localMode} setLocalMode={setLocalMode} setGeo={setGeo} geo={geo}
            mustSeeThreshold={mustSeeThreshold} mustSeeTopPercent={mustSeeTopPercent} setMustSeeTopPercent={setMustSeeTopPercent}
            minMatchScore={minMatchScore} setMinMatchScore={setMinMatchScore}
            isAdmin={false} showDebug={showDebug} setShowDebug={setShowDebug}
            loadingLogs={false} onFetchLogs={()=>{}} />
          {eventsError && <div className="text-red-400 text-sm">Failed to load events: {eventsError}</div>}
          <EventsSections must={must} tonight={tonight} weekend={weekend} upcoming={upcoming} expanded={expandedSections} openSection={openSection} slice={slice} incGroup={incGroup} groupVisible={groupVisible} EventCard={EventCard} />
          {(!loadingEvents && !eventsError && filteredEvents.length===0) && <NoEventsNotice onShowDebug={()=> setShowDebug(true)} />}
          {showDebug && <DebugPanel adaptive={adaptiveEnabled} />}
          {isAdmin && <BuildFooter buildInfo={buildInfo} buildError={buildError} />}
        </TabsContent>
  <TabsContent value="music-taste" className="space-y-4 mt-4"><MusicTastePanel isAdmin={isAdmin} onManualAdjustmentsSaved={()=> setReloadEvents(r=> r+1)} /></TabsContent>
        <TabsContent value="profile" className="space-y-4 mt-4">
          <ProfilePanel theme={theme} openAddModal={()=> setShowAddModal(true)} isAdmin={isAdmin} />
          <ConnectedServicesCard />
          <TasteSummaryCard />
          <KPIAndAccountActions kpiData={kpiData} />
        </TabsContent>
      </Tabs>
      
    </div>
  {showAddModal && <AddEventModal onClose={()=> setShowAddModal(false)} onSubmitted={()=>{ setShowAddModal(false); setReloadEvents(v=> v+1); }} />}
    </ErrorBoundary>
  </div>;
}

// Enforce authentication at SSR to avoid any client-side flash of stats
export async function getServerSideProps(ctx){
  const session = await getServerSession(ctx.req, ctx.res, authOptions);
  if(!session){
    const cb = encodeURIComponent('/users/dashboard');
  return { redirect: { destination: `/?callbackUrl=${cb}`, permanent:false } };
  }
  return { props: {} };
}

// ---------- Header ----------
function Header({ currentLocation }){
  const { theme } = useTheme();
  return <div className={cn('border-b sticky top-0 z-20 border-[var(--glass-border)]', theme==='white'? 'bg-[var(--app-page-bg)]/90':'bg-[var(--tiko-page-bg)]/80', 'backdrop-blur')} data-ui-rev={DASHBOARD_UI_REV}>
    <div className="max-w-4xl mx-auto px-4 py-3 flex items-center justify-between">
      <div className="flex items-center gap-3"><HoloMiniLogo /><h1 className="text-xl font-black tracking-tight select-none" style={{ background: 'var(--semantic-brandGradient,linear-gradient(135deg,#00CFFF 0%,#8B5CF6 55%,#FF00CC 100%))', WebkitBackgroundClip:'text', WebkitTextFillColor:'transparent' }}>TIKO</h1><p className="ml-2 text-sm font-semibold tracking-wide" style={{ color:'var(--semantic-interactive,#00CFFF)' }}>Sync Your Sound. Unlock Your Vibe.</p><span className="text-[10px] px-2 py-1 rounded-full bg-white/5 border border-white/10 opacity-70" title="UI Revision">{DASHBOARD_UI_REV}</span></div>
      <div className="flex items-center gap-2 text-sm px-3 py-2 rounded-full border border-[var(--glass-border)] bg-[var(--glass-bg)]"><MapPin size={14} className="text-[var(--tiko-interactive)]" /><span className="font-medium">{currentLocation}</span></div>
    </div>
  </div>;
}

// ---------- Event Breakdown (inline) ----------
function EventBreakdown({ meta }){
  const basePct = meta.base_score!=null? Math.round(meta.base_score*100): null;
  const finalPct = meta.final_score!=null? Math.round(meta.final_score*100): null;
  return <div className="mt-5 border-t border-white/10 pt-4 space-y-3 text-sm">
    <div className="font-medium flex items-center justify-between flex-wrap gap-2"><span>Score Breakdown</span><span className="text-xs opacity-60 truncate max-w-[260px]">{meta.explanation}</span></div>
    <div className="flex items-center gap-3 text-xs bg-white/5 rounded px-3 py-2">
      <div className="flex flex-col"><span className="uppercase tracking-wide opacity-60 text-[10px]">Base</span><span className="font-semibold text-cyan-300">{basePct!=null? basePct: '—'}%</span></div>
      <span className="opacity-40">→</span>
      <div className="flex flex-col"><span className="uppercase tracking-wide opacity-60 text-[10px]">Final</span><span className="font-semibold text-pink-300">{finalPct!=null? finalPct: '—'}%</span></div>
      {meta.niche?.is_niche && <div className="text-[10px] px-2 py-1 rounded bg-fuchsia-600/20 text-fuchsia-300">Niche +{Math.round(((meta.final_score||0)-(meta.base_score||0))*100)} pts</div>}
      {meta.penaltiesApplied?.total_penalty>0 && <div className="text-[10px] px-2 py-1 rounded bg-yellow-500/20 text-yellow-300">Penalty -{Math.round(meta.penaltiesApplied.total_penalty*100)}%</div>}
    </div>
    <div className="grid gap-2">
      {Object.entries(meta.components || {}).map(([k,v])=>{ const w= meta.adaptiveWeights?.[k] ?? 0; const pct=Math.round((v.overall||0)*100); return <div key={k} className="flex items-center justify-between bg-white/5 rounded px-2 py-1 text-xs">
        <div className="flex flex-col"><span className="uppercase tracking-wide opacity-70 text-[10px]">{k.replace(/_/g,' ')}</span><span className="text-[10px] opacity-50">conf {(v.confidence||0).toFixed(2)} • w {w.toFixed(2)}</span></div>
        <div className="text-sm font-semibold">{pct}</div>
      </div>; })}
    </div>
  </div>;
}

// Empty state diagnostics component
function DebugPanel({ adaptive }){
  const [debugData,setDebugData]=useState(null);
  const [loading,setLoading]=useState(false);
  const run= async()=>{ try{ setLoading(true); const r=await fetch(`/api/events/recommendations?limit=8${adaptive?'&adaptive=1':''}&debug=1`); const j=await r.json(); setDebugData(j); } finally { setLoading(false);} };
  return <div className="text-xs space-y-2 p-4 rounded-xl bg-white/5 border border-white/10">
    <div className="flex items-center justify-between"><div className="font-semibold">Diagnostics & Debug</div><Button variant="outline" className="rounded-full px-3 py-1 text-[10px]" disabled={loading} onClick={run}>{loading?'Running…':'Run'}</Button></div>
    <div className="opacity-60">Inspect upstream fetch health, normalization logs, reasoning for empty results, and adaptive scoring signals.</div>
    {debugData && <div className="space-y-1">
      {debugData.reason && <div className="opacity-80">Reason: <span className="font-mono">{debugData.reason}</span></div>}
      {debugData.debug?.normalizationLogs && <div className="max-h-48 overflow-auto font-mono bg-black/30 rounded p-2 text-[10px]">{JSON.stringify(debugData.debug.normalizationLogs,null,2)}</div>}
    </div>}
    {!debugData && <div className="text-[10px] opacity-50">Run to populate details.</div>}
  </div>;
}

function NoEventsNotice({ onShowDebug }){ return <div className="text-xs space-y-2 p-4 rounded-xl bg-white/5 border border-white/10">
  <div className="font-semibold">No events matched your current filters.</div>
  <div className="opacity-70">Try lowering the match score slider, broadening location scope (coming soon), or adjusting search terms.</div>
  <div><Button variant="outline" className="rounded-full px-4 py-1 text-xs" onClick={onShowDebug}>Open Diagnostics</Button></div>
</div>; }

// ---------- Events Sections ----------
function EventsSections({ must, tonight, weekend, upcoming, expanded, openSection, slice, incGroup, groupVisible, EventCard }){
  const Section = ({ id, title, arr }) => arr.length? <div className="space-y-4">
    <div
      className="rounded-full px-5 py-3 cursor-pointer border"
      onClick={()=> openSection(id)}
      style={{
        background:'linear-gradient(90deg,#00CFFF 0%, #8B5CF6 58%, #FF00CC 100%)',
        color:'#ffffff',
        borderColor:'rgba(255,255,255,0.24)',
        boxShadow:'0 10px 26px rgba(0,207,255,0.18), 0 6px 18px rgba(139,92,246,0.18)'
      }}
    >
      <div className="flex items-center justify-between">
        <h3 className="text-base font-extrabold tracking-tight">{title}</h3>
        <div className="opacity-95 text-white">{expanded[id]? <CaretDown size={20} />: <CaretRight size={20} />}</div>
      </div>
    </div>
    {expanded[id] && <div className="space-y-6">{slice(id,arr).map(e=> <EventCard key={e.id} event={e} />)}{groupVisible[id] < arr.length && <Button variant="outline" className="rounded-full px-4" onClick={()=> incGroup(id, arr.length)}>Show more ({arr.length - groupVisible[id]})</Button>}</div>}
  </div>: null;
  return <>
    <Section id="must" title="Must See" arr={must} />
    <Section id="tonight" title="Tonight" arr={tonight} />
    <Section id="weekend" title="This Weekend" arr={weekend} />
    <Section id="upcoming" title="Upcoming" arr={upcoming} />
  </>;
}

// ---------- Search / Filters / Headers ----------
function SearchBar({ query, setQuery }){ return <div className="relative"><Input placeholder="Search events, artists…" value={query} onChange={e=> setQuery(e.target.value)} className="pl-12" /><div className="absolute left-4 top-1/2 -translate-y-1/2 opacity-60"><MusicNote size={18} /></div></div>; }
function QuickAddCTA({ onOpen }){ return <Card className="rounded-2xl"><CardContent className="py-2 px-3 flex items-center justify-between min-h-0"><div className="flex-1 text-sm"><span className="font-medium">See something exciting vibe missing? </span><span className="opacity-75">Share a link and help the community</span></div><Button variant="action" className="px-4 py-1 text-sm h-8" onClick={onOpen}>Submit an Event</Button></CardContent></Card>; }
function FilterBar({ activeFilters, toggleFilter, savedCount }){
  const filters=['edm-only','favourites','submitted'];
  return <div className="flex gap-2 overflow-x-auto pb-2">{filters.map(f=>{ const label= f==='favourites'? `Interested${savedCount? ' ('+savedCount+')':''}`: (f==='edm-only'? 'EDM only': f); const active=activeFilters.includes(f); return <button key={f} onClick={()=> toggleFilter(f)} className={cn('tiko-pill capitalize', active && 'tiko-pill--active')}>{label}</button>; })}</div>;
}
// Optional banner to mirror Figma's festivals callout
function FestivalsBanner(){
  return (
    <Card className="rounded-2xl">
      <CardContent className="py-3 px-4 flex items-center justify-between">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-lg" style={{background:'linear-gradient(135deg,#00CFFF,#FF00CC)'}} />
          <div>
            <div className="font-semibold">Festivals Coming Up</div>
            <div className="text-[12px] opacity-80">Including Veld, OMFG, Escapade & more</div>
          </div>
        </div>
        <div className="text-2xl font-bold opacity-80 select-none">12</div>
      </CardContent>
    </Card>
  );
}
function EventsHeader({ adaptiveEnabled, loading, edmUsage, localMode, setLocalMode, setGeo, geo, mustSeeThreshold, mustSeeTopPercent, setMustSeeTopPercent, minMatchScore, setMinMatchScore, isAdmin, showDebug, setShowDebug, onFetchLogs, loadingLogs }){
  return <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
    <h2 className="text-2xl font-bold bg-clip-text text-transparent" style={{background:'linear-gradient(135deg,#00CFFF 0%,#8B5CF6 55%,#FF00CC 100%)'}}>Events Matching Your Vibe</h2>
    <div className="flex flex-wrap items-center gap-2">
      {adaptiveEnabled && <Badge className="bg-cyan-100 text-cyan-700 dark:bg-cyan-600/20 dark:text-cyan-300 border-cyan-400/40" title="Adaptive scoring active">Adaptive</Badge>}
      <Badge className="bg-green-100 text-green-700 border-0">{loading? 'Loading':'Real Data'}</Badge>
      {mustSeeThreshold!=null && <Badge className="bg-white/5 border-0 text-[10px]" title="Top X% of events qualify as Must See">Top {mustSeeTopPercent}% ≥{mustSeeThreshold}</Badge>}
      <div className="flex flex-wrap gap-2 items-stretch bg-[rgba(255,255,255,0.04)] rounded-xl px-3 py-2 border border-white/10" style={{background:'linear-gradient(90deg,rgba(0,207,255,0.08),rgba(139,92,246,0.08),rgba(255,0,204,0.08))'}}>
        <div className="flex items-center gap-2">
          <span className="text-[10px] opacity-70">Match ≥</span>
          <div className="flex items-center gap-2">
            <input aria-label="Minimum match score" type="range" min={0} max={100} step={5} value={minMatchScore} onChange={e=> setMinMatchScore(Number(e.target.value))} onDoubleClick={()=> setMinMatchScore(50)} className="match-range w-40" />
            <span className="text-[11px] font-semibold w-6 tabular-nums text-cyan-300 text-center">{minMatchScore}</span>
          </div>
        </div>
        <div className="flex items-center gap-2 pl-3 border-l border-white/10">
          <span className="text-[10px] opacity-70">Must Top %</span>
          <input aria-label="Must See Top Percent" type="number" min={5} max={60} step={5} value={mustSeeTopPercent} onChange={e=> setMustSeeTopPercent(Math.min(60,Math.max(5,Number(e.target.value)||15)))} className="w-14 bg-black/20 dark:bg-white/10 rounded px-2 py-1 text-[11px] outline-none focus:ring-1 ring-cyan-400" />
        </div>
      </div>
      {edmUsage && edmUsage.ok && edmUsage.enabled && edmUsage.usage && <Badge className="bg-purple-100 text-purple-700 dark:bg-purple-600/20 dark:text-purple-300 border-purple-400/40" title={`EDMtrain usage hour ${edmUsage.usage.hourly.used}/${edmUsage.usage.hourly.limit}`}>EDM {edmUsage.usage.hourly.used}/{edmUsage.usage.hourly.limit}</Badge>}
      {isAdmin && edmUsage && <Button variant="outline" className="rounded-full px-4 py-1 text-xs" disabled={loadingLogs} onClick={onFetchLogs}>{loadingLogs? 'Logs…':'Logs'}</Button>}
      <Button variant={localMode? undefined:'outline'} className="rounded-full px-4 py-1 text-xs" onClick={()=>{ if(!localMode){ if(navigator.geolocation){ navigator.geolocation.getCurrentPosition(pos=>{ setGeo({lat:+pos.coords.latitude.toFixed(4), lon:+pos.coords.longitude.toFixed(4)}); setLocalMode(true); },()=> setLocalMode(false),{timeout:5000}); } else setLocalMode(false);} else setLocalMode(false); }}>{localMode? 'Local On':'Local Off'}</Button>
      <Button variant={showDebug? undefined:'outline'} className="rounded-full px-3 py-1 text-xs" onClick={()=> setShowDebug(s=>!s)}>{showDebug? 'Hide Debug':'Debug'}</Button>
    </div>
  </div>;
}

function BuildFooter({ buildInfo, buildError }){ return <div className="pt-6 opacity-60 text-[10px] flex flex-wrap gap-2 items-center"><span>Source build:</span>{buildInfo && <span className="font-mono">{buildInfo.commit?.slice(0,7)} • {buildInfo.timestamp}</span>}{buildError && <span className="text-red-400">{buildError}</span>}{!buildInfo && !buildError && <span>loading…</span>}<span className="opacity-40">• {DASHBOARD_UI_REV}</span></div>; }

// ---------- Music Taste Panel ----------
function MusicTastePanel({ onManualAdjustmentsSaved, isAdmin }){
  // Music Taste tab: detailed per-source raw taste views (legacy interactive + future tracks/artists sections)
  return <div className="space-y-10">
    {/* Removed CompactGenreWeights block per spec; show only Manual Adjustments and Artists & Tracks */}
    <div className="flex items-center justify-between">
      <div />
      {isAdmin && (
        <Button variant="outline" className="rounded-full px-3 py-1 text-xs" onClick={()=> window.open('/api/qa/overrides-diagnostics','_blank')}>Diagnostics</Button>
      )}
    </div>
    <ManualAdjustmentsPanel onSaved={onManualAdjustmentsSaved} />
    <TracksAndArtistsPanel />
  </div>;
}

// Global range styling for match slider
// (scoped via jsx global to avoid leaking unexpected styles)
if (typeof window !== 'undefined') {
  // no-op placeholder to satisfy lint (dynamic style below)
}

export const DashboardPageStyles = () => (
  <style jsx global>{`
    input.match-range { appearance:none; -webkit-appearance:none; height:6px; border-radius:999px; background:linear-gradient(90deg,#00CFFF,#8B5CF6,#FF00CC); outline:none; cursor:pointer; }
    input.match-range::-webkit-slider-thumb { -webkit-appearance:none; appearance:none; width:16px; height:16px; border-radius:50%; background:#fff; border:2px solid #8B5CF6; box-shadow:0 0 0 2px rgba(0,0,0,0.25); transition:all .2s; }
    input.match-range:active::-webkit-slider-thumb { transform:scale(1.1); border-color:#FF00CC; }
    input.match-range::-moz-range-thumb { width:16px; height:16px; border-radius:50%; background:#fff; border:2px solid #8B5CF6; box-shadow:0 0 0 2px rgba(0,0,0,0.25); transition:all .2s; }
    input.match-range:active::-moz-range-thumb { transform:scale(1.1); border-color:#FF00CC; }

    /* Design tokens (fallbacks) */
    :root {
      --tiko-accent: var(--semantic-interactive, #00CFFF);
      --tiko-magenta: #FF00CC;
      --tiko-indigo: #8B5CF6;
      --tiko-positive: #10B981;
      --tiko-danger: #EF4444;
      --tiko-pill-bg: rgba(255,255,255,0.06);
      --tiko-pill-border: rgba(255,255,255,0.12);
      --tiko-pill-text: rgba(255,255,255,0.92);
      /* Active pill matches cyan interactive accent */
      --tiko-pill-active-bg: rgba(0,207,255,0.18);
      --tiko-pill-active-border: rgba(0,207,255,0.42);
      --tiko-pill-active-text: #CFFAFE;
    }

  .tiko-pill { display:inline-flex; align-items:center; gap:6px; padding:6px 10px; border-radius:9999px; border:1px solid var(--tiko-pill-border); background:var(--tiko-pill-bg); color:var(--tiko-pill-text); font-size:12px; font-weight:600; letter-spacing:0.01em; }
  .tiko-pill--active { background:var(--tiko-pill-active-bg); border-color:var(--tiko-pill-active-border); color:var(--tiko-pill-active-text); box-shadow:0 0 0 3px rgba(0,207,255,0.12) inset, 0 4px 16px rgba(0,207,255,0.18); }
  .pill-danger { background: rgba(239,68,68,0.18); border-color: rgba(239,68,68,0.38); color: #FCA5A5; }
    .tiko-pill .pct { opacity:0.65; font-variant-numeric:tabular-nums; }
    .tiko-section-title { font-size:13px; font-weight:700; letter-spacing:0.01em; color:var(--tiko-positive); }
    .tiko-section-title.danger { color:var(--tiko-danger); }
  `}</style>
);

// ---------- Profile / Provenance / KPIs ----------
function ProfilePanel({ theme, openAddModal, isAdmin }){
  // Local state for Admin modal; avoids referencing a setter outside this component's scope
  const [adminModalOpen, setAdminModalOpen] = useState(false);
  const { data:session } = useSession();
  const [showDeep,setShowDeep]=useState(false);
  const [showAdvanced,setShowAdvanced]=useState(false);
  const [services,setServices]=useState(null);
  useEffect(()=>{ let dead=false; (async()=>{ try{ const r=await fetch('/api/user/services-status'); if(r.ok){ const j=await r.json(); if(!dead) setServices(j?.services||null); } } catch {} })(); return ()=>{dead=true}; },[]);
  // Persist login preference (used by provider Connect flows)
  const [persistLogin,setPersistLogin]=useState(()=>{ try{ const s=localStorage.getItem('auth-persist'); return s!=null? JSON.parse(s): true; } catch { return true; } });
  useEffect(()=>{ try{ localStorage.setItem('auth-persist', JSON.stringify(persistLogin)); } catch{} },[persistLogin]);
  const brandFor=(key)=>{
    switch(key){
      case 'spotify': return { bg:'#1DB954', fg:'#0b3f20', label:'Spotify' };
      case 'appleMusic': return { bg:'#FA2450', fg:'#ffffff', label:'Apple Music' };
      case 'soundcloud': return { bg:'#ff5500', fg:'#2b1200', label:'SoundCloud' };
      default: return { bg:'#334155', fg:'#ffffff', label:'Service' };
    }
  };
  const primary = ['spotify','appleMusic','soundcloud'].find(k=> services?.[k]?.connected);
  const brand = brandFor(primary||'spotify');
  return <div className="space-y-4">
    <h2 className="text-lg font-bold" style={{color:'#00FFFF'}}>Profile Settings</h2>
    <Card><CardContent className="space-y-3 text-sm">
      <div className="flex items-center gap-3">
        <div className="relative w-14 h-14 rounded-full bg-gradient-to-br from-cyan-400 to-fuchsia-500 flex items-center justify-center font-bold text-lg cursor-pointer" title="Change avatar (placeholder)" onClick={()=>alert('Avatar update coming soon')}>{(session?.user?.name||'U')?.slice(0,2).toUpperCase()}</div>
        <div className="flex-1">
          <div className="font-semibold">{session?.user?.name||'—'}</div>
          <div className="text-xs opacity-80">{session?.user?.email||'—'}</div>
          {primary && (
            <div className="flex items-center gap-2 mt-1">
              <div className="w-5 h-5 rounded-md flex items-center justify-center text-[10px] font-bold" style={{background:brand.bg,color:brand.fg}}>♪</div>
              <div className="text-[11px] opacity-90">Connected via {brand.label}</div>
            </div>
          )}
        </div>
  <Button variant="outline" className="rounded-full px-3 py-1 text-xs" onClick={()=> setShowDeep(s=> !s)}>{showDeep? 'Hide':'Taste'}</Button>
  <Button variant="outline" className="rounded-full px-3 py-1 text-xs" onClick={()=> setShowAdvanced(s=> !s)}>{showAdvanced? 'Advanced -':'Advanced +'}</Button>
        <Button className="rounded-full px-3 py-1 text-xs" onClick={openAddModal}>Submit Event</Button>
        {isAdmin && <div className="flex gap-2">
          {/* Single entry point for all admin actions */}
          <Button variant="outline" className="rounded-full px-3 py-1 text-xs" onClick={()=> setAdminModalOpen(true)}>Admin</Button>
        </div>}
      </div>
      {showDeep && <TasteDeepPanel />}
      {showAdvanced && (
        <div className="pt-1">
          <Card><CardContent className="space-y-2 text-sm">
            <div className="font-semibold">Advanced Preferences</div>
            <label className="flex items-center justify-between gap-3">
              <span>Persist login on this device</span>
              <input type="checkbox" checked={persistLogin} onChange={e=> setPersistLogin(e.target.checked)} />
            </label>
            <div className="text-[10px] opacity-70">When off, we’ll try to force a fresh sign-in prompt during Connect (provider support varies). Refresh always re-consents to update scopes/tokens.</div>
          </CardContent></Card>
        </div>
      )}
      {isAdmin && (typeof adminModalOpen !== 'undefined') && adminModalOpen && (
        <AdminControlsModal onClose={()=> setAdminModalOpen(false)} />
      )}
      <div className="text-[10px] opacity-60">Avatar + integrations pending.</div>
    </CardContent></Card>
  </div>;
}

function AdminControlsModal({ onClose }){
  const [loading,setLoading]=useState(false);
  const [cfg,setCfg]=useState(null);
  const [saving,setSaving]=useState(false);
  const [loadError,setLoadError]=useState(null);
  useEffect(()=>{ let dead=false; (async()=>{ try{ setLoading(true); const r=await fetch('/api/admin/sync-controls'); if(r.ok){ const j=await r.json(); if(!dead) setCfg({
        spotifyTTLMinutes:j.spotifyTTLMinutes??60,
        youtubeTTLMinutes:j.youtubeTTLMinutes??1440,
        jitterPct:j.jitterPct??20,
        spotifyTrackLimit:j.spotifyTrackLimit??50,
        youtubeLikesLimit:j.youtubeLikesLimit??50,
    youtubePlaylistsLimit:j.youtubePlaylistsLimit??50,
    ytRecencyHalfLifeDays: j.ytRecencyHalfLifeDays??90
      }); } else { const msg = `Admin controls unavailable (${r.status})`; if(!dead) setLoadError(msg); } } catch(e){ if(!dead) setLoadError(e.message||'Failed to load admin controls'); } finally { if(!dead) setLoading(false);} })(); return ()=>{dead=true}; },[]);
  const save= async()=>{ try{ setSaving(true); await fetch('/api/admin/sync-controls',{ method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify(cfg) }); } finally { setSaving(false);} };
  const doRefresh= async(provider)=>{ await fetch('/api/user/refresh-provider',{ method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ provider }) }); };
  return <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60">
    <div className="w-full max-w-2xl">
      <Card>
        <CardContent className="space-y-3">
          <div className="flex items-center justify-between"><div className="font-semibold">Admin Controls</div><Button variant="outline" className="rounded-full px-3 py-1 text-xs" onClick={onClose}>Close</Button></div>
          {loading && <div className="text-[10px] opacity-60">Loading…</div>}
          {loadError && <div className="text-[11px] text-yellow-300">{loadError}. Quick links below may still help diagnose.</div>}
          {cfg && <>
            {/* Quick links consolidated here to reduce header clutter */}
            <div className="flex flex-wrap items-center gap-2 text-[11px]">
              <Button variant="outline" className="rounded-full px-3 py-1" onClick={()=> window.open('/api/qa/overrides-diagnostics','_blank')}>Overrides Diagnostics</Button>
              <Button variant="outline" className="rounded-full px-3 py-1" onClick={()=> window.open('/api/qa/refresh-diagnostics','_blank')}>Refresh Diagnostics</Button>
              <Button variant="outline" className="rounded-full px-3 py-1" onClick={()=> window.open('/admin/monitor','_blank')}>Monitor</Button>
              <Button variant="outline" className="rounded-full px-3 py-1" onClick={()=> window.open('/admin/pipeline','_blank')}>Pipeline</Button>
            </div>
            <div className="grid md:grid-cols-3 gap-3 text-[11px]">
              <label className="flex items-center justify-between gap-2"><span>Spotify TTL (min)</span><input type="number" className="w-24 bg-white/10 rounded px-2 py-1" value={cfg.spotifyTTLMinutes} onChange={e=> setCfg({...cfg, spotifyTTLMinutes: Number(e.target.value)||60})} /></label>
              <label className="flex items-center justify-between gap-2"><span>YouTube TTL (min)</span><input type="number" className="w-24 bg-white/10 rounded px-2 py-1" value={cfg.youtubeTTLMinutes} onChange={e=> setCfg({...cfg, youtubeTTLMinutes: Number(e.target.value)||1440})} /></label>
              <label className="flex items-center justify-between gap-2"><span>Jitter %</span><input type="number" className="w-24 bg-white/10 rounded px-2 py-1" value={cfg.jitterPct} onChange={e=> setCfg({...cfg, jitterPct: Number(e.target.value)||20})} /></label>
            </div>
            <div className="grid md:grid-cols-3 gap-3 text-[11px]">
              <label className="flex items-center justify-between gap-2"><span>Spotify track cap</span><input type="number" className="w-24 bg-white/10 rounded px-2 py-1" value={cfg.spotifyTrackLimit} onChange={e=> setCfg({...cfg, spotifyTrackLimit: Math.max(1,Math.min(50,Number(e.target.value)||50))})} /></label>
              <label className="flex items-center justify-between gap-2"><span>YT likes cap</span><input type="number" className="w-24 bg-white/10 rounded px-2 py-1" value={cfg.youtubeLikesLimit} onChange={e=> setCfg({...cfg, youtubeLikesLimit: Math.max(1,Math.min(50,Number(e.target.value)||50))})} /></label>
              <label className="flex items-center justify-between gap-2"><span>YT playlists cap</span><input type="number" className="w-24 bg-white/10 rounded px-2 py-1" value={cfg.youtubePlaylistsLimit} onChange={e=> setCfg({...cfg, youtubePlaylistsLimit: Math.max(1,Math.min(50,Number(e.target.value)||50))})} /></label>
              <label className="flex items-center justify-between gap-2"><span>YT recency half-life (days)</span><input type="number" className="w-28 bg-white/10 rounded px-2 py-1" value={cfg.ytRecencyHalfLifeDays} onChange={e=> setCfg({...cfg, ytRecencyHalfLifeDays: Math.max(7,Math.min(365,Number(e.target.value)||90))})} /></label>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Button variant="outline" className="rounded-full px-3 py-1 text-[11px]" disabled={saving} onClick={save}>{saving? 'Saving…':'Save'}</Button>
              <Button variant="outline" className="rounded-full px-3 py-1 text-[11px]" onClick={()=> doRefresh('spotify')}>Refresh Spotify now</Button>
              <Button variant="outline" className="rounded-full px-3 py-1 text-[11px]" onClick={()=> doRefresh('youtube')}>Refresh YouTube now</Button>
            </div>
           </>}
           {!cfg && !loading && (
             <div className="space-y-2 text-[11px]">
               <div className="opacity-80">Admin config not loaded.</div>
               <div className="flex flex-wrap items-center gap-2">
                 <Button variant="outline" className="rounded-full px-3 py-1" onClick={()=> window.open('/api/qa/overrides-diagnostics','_blank')}>Overrides Diagnostics</Button>
                 <Button variant="outline" className="rounded-full px-3 py-1" onClick={()=> window.open('/api/qa/refresh-diagnostics','_blank')}>Refresh Diagnostics</Button>
               </div>
             </div>
           )}
        </CardContent>
      </Card>
    </div>
  </div>;
}

// Connected Services card showing per-service connection state and tracks analyzed
function ConnectedServicesCard(){
  const [services,setServices]=useState(null);
  const [dash,setDash]=useState(null);
  const [taste,setTaste]=useState(null);
  const [tsMeta,setTsMeta]=useState(null); // compact taste-summary for counts alignment
  const [prefs,setPrefs]=useState({});
  const [busy,setBusy]=useState(null); // provider key during action
  const [ytNudge,setYtNudge]=useState(null); // legacy inline hint (kept but superseded by modal)
  const [ytModalOpen,setYtModalOpen]=useState(false);
  const [ytModalBusy,setYtModalBusy]=useState(false);
  const [ytModalMsg,setYtModalMsg]=useState('');
  // YouTube Playlist selection modal state
  const [ytPlModalOpen,setYtPlModalOpen]=useState(false);
  const [ytPlLoading,setYtPlLoading]=useState(false);
  const [ytPlSaving,setYtPlSaving]=useState(false);
  const [ytPlError,setYtPlError]=useState(null);
  const [ytPlList,setYtPlList]=useState([]);
  const [ytPlSel,setYtPlSel]=useState([]);
  const [ytPlSource,setYtPlSource]=useState(null); // 'live' or 'library'
  const [toasts,setToasts]=useState([]);
  const [ytNeedsChannel,setYtNeedsChannel]=useState(false);
  const [ytApiDisabled,setYtApiDisabled]=useState(null); // {consoleUrl, projectId}
  const [ytHasTokenLocal,setYtHasTokenLocal]=useState(false);
  const youtubeHasToken = !!services?.youtube?.hasToken || ytHasTokenLocal;
  const pushToast = (text, type='info', ttl=4500)=>{
    const id = Math.random().toString(36).slice(2);
    setToasts(prev=> [...prev, { id, text, type }]);
    setTimeout(()=> setToasts(prev=> prev.filter(t=> t.id!==id)), ttl);
  };
  // Hoisted so modal can call it outside of Row closure
  const openYouTubeAndAutoFinish = async()=>{
    // Open YouTube in a new tab so user can click Create channel, we keep polling and auto-finish once API starts returning items
    try{
      setYtModalBusy(true);
      // Use YouTube Studio; accounts without a channel are guided through onboarding
      window.open('https://studio.youtube.com/', '_blank', 'noopener,noreferrer');
      pushToast("We’re finishing setup…", 'info', 6000);
      // Start polling diagnostics for up to ~90s
      const start = Date.now();
      while(Date.now()-start < 90000){
        await new Promise(r=> setTimeout(r, 3500));
        await loadAll();
        const ytNum = tracks('youtube');
        if(ytNum>0){ setYtNudge(null); setYtNeedsChannel(false); setYtModalOpen(false); pushToast('YouTube connected—Likes imported', 'success', 5000); try{ localStorage.removeItem('yt-connect-intent'); localStorage.removeItem('yt-refresh-intent'); } catch{} break; }
        // also trigger a refresh attempt every ~10s
        if(((Date.now()-start)/3500) % 3 === 0){ await fetch('/api/user/refresh-provider',{ method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ provider:'youtube' }) }); }
      }
      if(Date.now()-start >= 90000){ pushToast('Still waiting for YouTube—complete channel setup, then tap Refresh', 'warning', 6000); }
    } catch {} finally { setYtModalBusy(false); }
  };

  // helper to (re)load service state + counts + preferences
  const loadAll = async()=>{
    const [s,cd,tp,pf,ts] = await Promise.all([
      fetch('/api/user/services-status').then(r=> r.ok?r.json():null),
      fetch('/api/user/cached-dashboard-data').then(r=> r.ok?r.json():null),
      fetch('/api/user/taste-profile').then(r=> r.ok?r.json():null),
      fetch('/api/user/provider-preferences').then(r=> r.ok?r.json():null),
      fetch('/api/user/taste-summary').then(r=> r.ok?r.json():null),
    ]);
    setServices(s?.services||null); setDash(cd); setTaste(tp); setPrefs(pf?.providerInclusion||{}); setTsMeta(ts||null);
  };

  // Open playlist selector and load playlists/selection
  const openPlaylistSelector = async()=>{
    try{
      setYtPlError(null); setYtPlLoading(true); setYtPlModalOpen(true);
      // Prefer live fetch to reflect the current root playlists directly from YouTube
  const r = await fetch('/api/user/youtube-playlists?live=1');
      if(!r.ok) throw new Error('Failed to load playlists ('+r.status+')');
      const j = await r.json();
      setYtPlList(Array.isArray(j.playlists)? j.playlists: []);
      setYtPlSel(Array.isArray(j.selected)? j.selected: []);
  setYtPlSource(j?.source||null);
    } catch(e){ setYtPlError(e.message||String(e)); }
    finally{ setYtPlLoading(false); }
  };
  const togglePl = (id)=> setYtPlSel(sel=> sel.includes(id)? sel.filter(x=> x!==id): [...sel,id]);
  const savePlaylistSelection = async()=>{
    try{
      setYtPlSaving(true); setYtPlError(null);
      const r = await fetch('/api/user/youtube-playlists', { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ playlists: ytPlSel }) });
      if(!r.ok) throw new Error('Failed to save selection ('+r.status+')');
      // Ensure YouTube is included once user has explicitly chosen playlists
      try{ await fetch('/api/user/provider-preferences',{ method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ provider:'youtube', include:true }) }); setPrefs(p=> ({ ...(p||{}), youtube:true })); } catch{}
      // Notify other panels (e.g., Taste Summary) that playlist selection changed
      try { window.dispatchEvent(new CustomEvent('provider-prefs-changed', { detail:{ provider:'youtube', playlists: ytPlSel } })); } catch {}
      // Trigger a refresh to ingest selected playlist tracks
      try{ await fetch('/api/user/refresh-provider',{ method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ provider:'youtube' }) }); } catch{}
      // Optimistically close and reload counts shortly
      setYtPlModalOpen(false);
      pushToast('Saved. Refreshing YouTube playlists…', 'info', 4000);
      // Poll for updated counts briefly
      const start = tracks('youtube');
      for(let i=0;i<10;i++){
        await new Promise(r=> setTimeout(r, 2500));
        await loadAll();
        const cur = tracks('youtube');
        if(cur>start){ pushToast('YouTube playlists imported', 'success', 4500); break; }
      }
    } catch(e){ setYtPlError(e.message||String(e)); }
    finally{ setYtPlSaving(false); }
  };

  useEffect(()=>{ let dead=false; (async()=>{ try{ await loadAll(); } catch{} })(); return ()=>{dead=true}; },[]);
  // Probe lightweight to decide if YouTube needs a setup nudge and to infer token presence if services-status lags
  useEffect(()=>{ let dead=false; (async()=>{
    try{
      const enabled = (process.env.NEXT_PUBLIC_ENABLE_YOUTUBE==='1' || process.env.NEXT_PUBLIC_ENABLE_YOUTUBE==='true');
      if(!enabled) return;
      const isConnected = !!services?.youtube?.connected;
      const hasToken = !!services?.youtube?.hasToken;
      const ytItems = (dash?.dataSources?.youtube?.tracksAnalyzed||dash?.dataSources?.youtube?.trackCount||0) + (Array.isArray(dash?.dataSources?.youtube?.items)? dash.dataSources.youtube.items.length:0);
      // Only skip if we already have items; otherwise always probe to learn token/api state
      if(ytItems>0) return;
      const r = await fetch('/api/qa/refresh-diagnostics?probe=1');
      if(!r.ok) return;
  const j = await r.json();
  if (j?.tokens?.google?.hasRefresh) setYtHasTokenLocal(true);
      if (j?.probe?.apiDisabled) {
        setYtApiDisabled({ consoleUrl: j.probe.consoleUrl, projectId: j.probe.projectId });
      } else { setYtApiDisabled(null); }
      const ch = j?.probe?.channels; const mr=j?.probe?.myRating; const pls=j?.probe?.playlists;
      const needsChannel = (ch && mr && pls && ch.ok===false && mr.ok===false && pls.ok===false && (ch.status===403 || mr.status===403 || pls.status===403));
      // If user just connected or triggered a refresh, open the guided modal instead of a passive hint
      const hadIntent = (()=>{ try{ return localStorage.getItem('yt-connect-intent')==='1' || localStorage.getItem('yt-refresh-intent')==='1'; } catch { return false; } })();
      setYtNeedsChannel(!!needsChannel);
      if(needsChannel){
        if(hadIntent){ setYtModalOpen(true); setYtModalMsg('You’re almost done. Create your YouTube channel in one click and we’ll finish syncing automatically.'); }
        else setYtNudge({ reason:'403', message:'To sync your YouTube Music, enable your YouTube channel (1 click) and we’ll finish setup automatically.' });
      } else {
        setYtNudge(null);
        // Clear intent once we detect items
        if(ytItems>0){ setYtNeedsChannel(false); try{ localStorage.removeItem('yt-connect-intent'); localStorage.removeItem('yt-refresh-intent'); } catch{} }
      }
    } catch { /* ignore */ }
  })(); return ()=>{dead=true}; },[services,dash]);

  // Auto-refresh YouTube after returning from OAuth if we have a token but aren't connected yet
  useEffect(()=>{ let cancelled=false; (async()=>{
    try{
      if(!youtubeHasToken) return;
      if(services?.youtube?.connected) return;
      const hadIntent = (()=>{ try{ return localStorage.getItem('yt-connect-intent')==='1'; } catch { return false; } })();
      if(!hadIntent) return;
      // Kick a refresh and poll briefly; fall back to guided modal if API indicates missing channel
      setBusy('youtube');
      try{
        await fetch('/api/user/refresh-provider',{ method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ provider:'youtube' }) });
      } catch{}
      const startCount = tracks('youtube');
      const maxAttempts=10;
      for(let i=0;i<maxAttempts;i++){
        if(cancelled) break;
        await new Promise(r=> setTimeout(r, 2500));
        await loadAll();
        const cur = tracks('youtube');
        if(cur>startCount){ try{ localStorage.removeItem('yt-connect-intent'); } catch{}; break; }
      }
      // If still zero, run probe and open modal on 403 to guide channel creation
      if(!services?.youtube?.connected){
        try{
          const pr = await fetch('/api/qa/refresh-diagnostics?probe=1');
          if(pr.ok){ const jj=await pr.json(); const ch=jj?.probe?.channels; const mr=jj?.probe?.myRating; const pls=jj?.probe?.playlists; const needs=(ch && mr && pls && ch.ok===false && mr.ok===false && pls.ok===false && (ch.status===403 || mr.status===403 || pls.status===403)); if(needs) setYtModalOpen(true); }
        } catch{}
      }
    } catch{} finally { setBusy(null); }
  })(); return ()=>{cancelled=true}; },[youtubeHasToken, services?.youtube?.connected]);

  // One-time auto-kick refresh when a token exists but YouTube isn't connected yet (no prior intent required)
  useEffect(()=>{ let cancelled=false; (async()=>{
    try{
      if(!youtubeHasToken) return;
      if(services?.youtube?.connected) return;
      const ytNum = tracks('youtube');
      if(ytNum>0) return;
      const already = (()=>{ try{ return localStorage.getItem('yt-auto-kick-done')==='1'; } catch { return false; } })();
      if(already) return;
      setBusy('youtube');
      try{
        await fetch('/api/user/refresh-provider',{ method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ provider:'youtube' }) });
      } catch{}
      try{ localStorage.setItem('yt-auto-kick-done','1'); } catch{}
      const start = ytNum;
      const maxAttempts=10;
      for(let i=0;i<maxAttempts;i++){
        if(cancelled) break;
        await new Promise(r=> setTimeout(r, 2500));
        await loadAll();
        if(tracks('youtube')>start) break;
      }
    } catch{} finally { setBusy(null); }
  })(); return ()=>{cancelled=true}; },[youtubeHasToken, services?.youtube?.connected, dash]);
  // One-time auto-kick for Spotify when connected but showing 0 tracks (cache miss)
  useEffect(()=>{ let cancelled=false; (async()=>{
    try{
      const isConn = !!services?.spotify?.connected;
      if(!isConn) return;
      const cur = tracks('spotify');
      if(cur>0) return;
      const already = (()=>{ try{ return localStorage.getItem('sp-auto-kick-done')==='1'; } catch { return false; } })();
      if(already) return;
      setBusy('spotify');
      try{ await fetch('/api/user/refresh-provider',{ method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ provider:'spotify' }) }); } catch{}
      try{ localStorage.setItem('sp-auto-kick-done','1'); } catch{}
      const start = cur;
      for(let i=0;i<10;i++){
        if(cancelled) break;
        await new Promise(r=> setTimeout(r, 2500));
        await loadAll();
        if(tracks('spotify')>start) break;
      }
    } catch{} finally { setBusy(null); }
  })(); return ()=>{cancelled=true}; },[services?.spotify?.connected, dash]);
  const ds = dash?.dataSources || {};
  // Count logic tightened to avoid misleading fallback of "50" across all services
  const getNumeric = (obj)=>{
    if(!obj) return 0; const keys=['tracksAnalyzed','totalTracks','trackCount','count'];
    for(const k of keys){ const v=obj[k]; if(typeof v==='number' && v>0) return v; }
    return 0;
  };
  const tracks=(k)=>{
    const connected = !!services?.[k]?.connected;
    // Only show counts sourced from that provider; do not inherit global taste counts
    if(k==='spotify'){
      if(!connected) return 0;
      const cached = (getNumeric(ds.spotify) || 0);
      if(cached>0) return cached;
      // fallback to taste-summary rawCounts when cache omitted
      const tsCount = tsMeta?.rawCounts?.spotify || 0;
      return tsCount;
    }
    if(k==='youtube'){
      // YouTube may expose items array; prefer numeric fields first
      const ytNum = getNumeric(ds.youtube);
      if(ytNum>0) return ytNum;
      const itemsLen = Array.isArray(ds?.youtube?.items)? ds.youtube.items.length: 0;
      if(itemsLen>0) return itemsLen;
      const tsCount = (tsMeta?.rawCounts?.youtubeLikes||0) + (tsMeta?.rawCounts?.youtubePlaylists||0);
      return tsCount || 0;
    }
    // Apple Music & SoundCloud not wired yet => always 0 (until real ingestion exists)
    return 0;
  };
  const Row=({k,label,color, showDivider})=>{
    const connected = !!services?.[k]?.connected;
    const refreshing = busy===k;
    const doConnect= async()=>{
      try{
        setBusy(k);
        const persist = (()=>{ try{ const s=localStorage.getItem('auth-persist'); return s!=null? JSON.parse(s): true; } catch { return true; } })();
        if(k==='spotify'){
          // Force re-consent to ensure fresh tokens and scopes
          const opts = { callbackUrl: '/users/dashboard?tab=profile', showDialog:true };
          // Spotify: ensure show_dialog is forwarded
          await signIn('spotify', { ...opts, prompt:'consent', show_dialog: true });
          return;
        }
        if(k==='youtube'){
          // Feature-flagged: use Google OAuth with YouTube scope (backend must be configured)
          const enabled = process.env.NEXT_PUBLIC_ENABLE_YOUTUBE === '1' || process.env.NEXT_PUBLIC_ENABLE_YOUTUBE === 'true';
          if(!enabled){ alert('YouTube integration is not enabled yet.'); return; }
          // If we already have a Google refresh token, skip OAuth and just finish setup
          if (services?.youtube?.hasToken) {
            try{ localStorage.setItem('yt-connect-intent','1'); } catch{}
            await doRefresh();
            return;
          }
          try{ localStorage.setItem('yt-connect-intent','1'); } catch{}
          await signIn('google', { callbackUrl: '/users/dashboard?tab=profile', prompt:'consent', access_type:'offline', scope:'https://www.googleapis.com/auth/youtube.readonly openid profile email' });
          return;
        }
        if(k==='soundcloud'){
          // SoundCloud supports OAuth; prompt behavior varies.
          await signIn('soundcloud', { callbackUrl: '/users/dashboard?tab=profile' });
          return;
        }
        if(k==='appleMusic'){
          // Apple Music will use MusicKit JS flow (wired later)
          alert('Apple Music connect coming soon');
          return;
        }
      } finally { setBusy(null); }
    };
    const doRefresh= async()=>{
      // Background refresh: enqueue provider refresh and poll for updated counts
      try{
        setBusy(k);
        if(k==='youtube'){ try{ localStorage.setItem('yt-refresh-intent','1'); } catch{} }
        // Kick server-side refresh (non-blocking)
  const resp = await fetch('/api/user/refresh-provider',{ method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ provider:k }) });
        if(!resp.ok){
          // If admin-only endpoint rejects, fall back to re-consent connect for providers that support it
          if(resp.status===401 || resp.status===403){
            return doConnect();
          }
        }
        // Poll for up to ~25s for counts/state to change
        const start = tracks(k);
        const maxAttempts = 10; // 10 * 2.5s = 25s
        for(let i=0;i<maxAttempts;i++){
          await new Promise(r=> setTimeout(r, 2500));
          await loadAll();
          const cur = tracks(k);
          if(cur>start){ break; }
        }
        if(k==='youtube'){
          // After polling, if still zero items, run probe and open modal if 403
          try{
            const pr = await fetch('/api/qa/refresh-diagnostics?probe=1');
            if(pr.ok){ const jj=await pr.json(); const ch=jj?.probe?.channels; const mr=jj?.probe?.myRating; const pls=jj?.probe?.playlists; const needs=(ch && mr && pls && ch.ok===false && mr.ok===false && pls.ok===false && (ch.status===403 || mr.status===403 || pls.status===403)); if(needs) setYtModalOpen(true); }
          } catch{}
        }
      } finally { setBusy(null); }
    };
    const toggleInclude = async(e)=>{
      try{
        const include = !!e.target.checked;
        await fetch('/api/user/provider-preferences',{ method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ provider:k, include }) });
        // Store normalized boolean locally so UI stays consistent regardless of server shape
        setPrefs(p=> ({ ...(p||{}), [k]: include }));
          // Notify other panels (e.g., Taste Summary) to refresh
          try { window.dispatchEvent(new CustomEvent('provider-prefs-changed', { detail:{ provider:k, include } })); } catch {}
      } catch {}
    };
    const doDisconnect = async()=>{
      try{
        setBusy(k);
        const r = await fetch('/api/user/unlink-provider',{ method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ provider:k }) });
        if(r.ok){
          // Locally mark as disconnected
          setServices(s=> ({ ...(s||{}), [k]: { ...(s?.[k]||{}), connected:false } }));
          // Update preferences to exclude from blend after unlink
          setPrefs(p=> ({ ...(p||{}), [k]: false }));
          await loadAll();
        }
      } finally { setBusy(null); }
    };
    return <div className={cn("flex items-center justify-between text-sm py-2", showDivider && "border-t border-white/10") }>
      <div className="flex items-center gap-2"><div className="w-5 h-5 rounded-sm" style={{background:color}} /><span>{label}</span></div>
      <div className="flex items-center gap-3">
  <div className="text-xs opacity-80 min-w-[220px] text-right">{(connected && k==='youtube' && ytNeedsChannel)? 'Setup required' : (connected? 'Connected':'Not connected')} • {(k==='youtube'?'Items':'Tracks')} {tracks(k)}{refreshing && <span className="ml-2 px-2 py-0.5 rounded-full border border-white/10 bg-white/5">Refreshing…</span>}</div>
        {connected
          ? <div className="flex items-center gap-2">
              {(k==='youtube' && ytNeedsChannel)
                ? (<>
                    <Button className="rounded-full px-3 py-1 text-[11px]" onClick={()=> setYtModalOpen(true)} disabled={busy===k}>Finish setup</Button>
                    <Button variant="outline" className="rounded-full px-3 py-1 text-[11px]" disabled={busy===k} onClick={doDisconnect}>{busy===k? 'Unlink…':'Disconnect'}</Button>
                  </>)
                : (<>
                    {(()=>{ const includedEffective = (k==='spotify') ? (prefs?.spotify !== false) : (k==='youtube') ? (prefs?.youtube === true) : (!!prefs?.[k]); return (
                      <label className="text-[11px] flex items-center gap-1 opacity-80"><input type="checkbox" checked={includedEffective} onChange={toggleInclude} /> Include in blend</label>
                    ); })()}
                    {k==='youtube' && <Button variant="outline" className="rounded-full px-3 py-1 text-[11px]" onClick={openPlaylistSelector}>Select playlists</Button>}
                    <Button variant="outline" className="rounded-full px-3 py-1 text-[11px]" disabled={busy===k} onClick={doRefresh}>{busy===k? 'Working…':'Refresh'}</Button>
                    <Button variant="outline" className="rounded-full px-3 py-1 text-[11px]" disabled={busy===k} onClick={doDisconnect}>{busy===k? 'Unlink…':'Disconnect'}</Button>
                  </>)
              }
            </div>
      : (k==='youtube' && (services?.youtube?.hasToken || ytHasTokenLocal))
              ? <Button className="rounded-full px-3 py-1 text-[11px]" disabled={busy===k} onClick={doRefresh}>{busy===k? 'Working…':'Finish setup'}</Button>
              : <Button className="rounded-full px-3 py-1 text-[11px]" disabled={busy===k} onClick={doConnect}>{busy===k? 'Connecting…':'Connect'}</Button>
        }
      </div>
    </div>;
  };
  return <Card><CardContent className="space-y-3">
    <h3 className="font-semibold">Connected Services</h3>
    {ytApiDisabled && (
      <div className="p-3 rounded-md border border-yellow-400/40 bg-yellow-500/10 text-[11px]">
        <div className="font-semibold text-yellow-300">Admin action required: Enable YouTube Data API</div>
        <div className="opacity-80">Google API project appears disabled for YouTube Data API v3{ytApiDisabled.projectId? ` (project ${ytApiDisabled.projectId})`:''}. Enable it, wait ~2–3 minutes, then click Finish setup.</div>
        <div className="mt-2">
          <Button variant="outline" className="rounded-full px-3 py-1 text-[11px]" onClick={()=> window.open(ytApiDisabled.consoleUrl, '_blank')}>Open Google API Console</Button>
        </div>
      </div>
    )}
    {services? <div className="space-y-0">
      <Row k="spotify" label="Spotify" color="#1DB954" />
      <Row k="appleMusic" label="Apple Music" color="#FA2450" showDivider />
      <Row k="soundcloud" label="SoundCloud" color="#ff5500" showDivider />
      {(process.env.NEXT_PUBLIC_ENABLE_YOUTUBE==='1' || process.env.NEXT_PUBLIC_ENABLE_YOUTUBE==='true') && (
        <Row k="youtube" label="YouTube" color="#FF0000" showDivider />
      )}
    </div> : <div className="text-xs opacity-60">Loading…</div>}
    {/* Lightweight toast container */}
    {toasts.length>0 && (
      <div className="fixed right-4 bottom-4 z-50 space-y-2">
        {toasts.map(t=> (
          <div key={t.id} className={`px-3 py-2 rounded-md text-sm border shadow-lg ${t.type==='success'? 'bg-green-600/90 border-green-300/30 text-white' : t.type==='warning'? 'bg-yellow-600/90 border-yellow-300/30 text-white' : 'bg-black/80 border-white/10 text-white'}`}>
            {t.text}
          </div>
        ))}
      </div>
    )}
    {ytModalOpen && (
      <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/50">
        <div className="rounded-2xl bg-[var(--tiko-page-bg)] border border-white/10 shadow-xl max-w-md w-full mx-4 p-5 space-y-3">
          <div className="text-lg font-bold">Finish YouTube setup</div>
          <div className="text-[12px] opacity-80">{ytModalMsg || 'We detected your Google account hasn’t finished YouTube setup. Create your channel in one click; we’ll monitor and complete the sync automatically without leaving this page.'}</div>
          <div className="flex items-center gap-2">
            <Button className="rounded-full px-4 py-2 text-sm" onClick={openYouTubeAndAutoFinish} disabled={ytModalBusy}>{ytModalBusy? 'Waiting for YouTube…':'Open YouTube to create channel'}</Button>
            <Button variant="outline" className="rounded-full px-4 py-2 text-sm" onClick={()=> setYtModalOpen(false)} disabled={ytModalBusy}>Later</Button>
          </div>
          <div className="text-[11px] opacity-60">Tip: Keep this page open. We’ll refresh in the background and close this once we see your library.</div>
        </div>
      </div>
    )}
    {ytPlModalOpen && (
      <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/50">
        <div className="rounded-2xl bg-[var(--tiko-page-bg)] border border-white/10 shadow-xl max-w-lg w-full mx-4 p-5 space-y-4">
          <div className="text-lg font-bold">Select YouTube playlists</div>
          <div className="text-[12px] opacity-80">Choose playlists to include. We always import your Likes; selected playlists add more tracks.</div>
          <div className="text-[11px] opacity-60">Note: YouTube’s dynamic mixes (e.g., On Repeat, Discover) aren’t exposed as standard playlists via the public API, so they won’t appear here.</div>
          {ytPlSource && <div className="text-[11px] opacity-60">Loaded from {ytPlSource==='live'? 'YouTube' : 'cache'}</div>}
          {ytPlError && <div className="text-[12px] text-red-400">{ytPlError}</div>}
          {ytPlLoading
            ? <div className="text-[12px] opacity-70">Loading playlists…</div>
            : (
              <div className="max-h-72 overflow-auto space-y-2">
                {ytPlList.length===0 && <div className="text-[12px] opacity-70">No playlists found. Like songs or create playlists in YouTube Music.</div>}
                {ytPlList.map(pl=> (
                  <label key={pl.id} className="flex items-center justify-between gap-2 text-[12px] bg-white/5 border border-white/10 rounded px-3 py-2">
                    <div className="flex items-center gap-2">
                      {pl.readonly ? (
                        <input type="checkbox" checked disabled />
                      ) : (
                        <input type="checkbox" checked={ytPlSel.includes(pl.id)} onChange={()=> togglePl(pl.id)} />
                      )}
                      <span className="font-medium">{pl.title||'Untitled'}</span>
                      {pl.alwaysIncluded && <span className="ml-2 text-[10px] px-1.5 py-0.5 rounded bg-white/10 border border-white/10">always</span>}
                    </div>
                    <span className="opacity-70">{pl.count!=null? pl.count: '-'} tracks</span>
                  </label>
                ))}
              </div>
            )}
          <div className="flex items-center gap-2 justify-end">
            <Button variant="outline" className="rounded-full px-4 py-2 text-sm" onClick={()=> setYtPlModalOpen(false)} disabled={ytPlSaving}>Cancel</Button>
            <Button className="rounded-full px-4 py-2 text-sm" onClick={savePlaylistSelection} disabled={ytPlSaving || ytPlLoading}>{ytPlSaving? 'Saving…':'Save & Refresh'}</Button>
          </div>
        </div>
      </div>
    )}
  </CardContent></Card>;
}

// Compact Music Taste summary for Profile tab
function TasteSummaryCard(){
  const [data,setData]=useState(null);
  const [prefs,setPrefs]=useState(null);
  const [dash,setDash]=useState(null);
  const [ts,setTs]=useState(null); // compact taste summary for insights
  const [loading,setLoading]=useState(true);
  const [showExplainer,setShowExplainer]=useState(false);
  // Helper to normalize inclusion (supports legacy {include:true} and boolean true/false)
  const isIncluded = useCallback((p, key, def=false)=>{
    const v = p?.[key];
    if (typeof v === 'boolean') return v;
    if (v && typeof v.include === 'boolean') return v.include;
    return !!def;
  },[]);
  const reload = async()=>{ const [t,p,d,s] = await Promise.all([
      fetch('/api/user/taste-combined').then(r=> r.ok?r.json():null),
      fetch('/api/user/provider-preferences').then(r=> r.ok?r.json():null),
      fetch('/api/user/cached-dashboard-data').then(r=> r.ok?r.json():null),
      fetch('/api/user/taste-summary').then(r=> r.ok?r.json():null),
    ]);
    setData(t); setPrefs(p?.providerInclusion||{}); setDash(d); setTs(s);
  };
  useEffect(()=>{ let dead=false; (async()=>{ try{ await reload(); } finally { if(!dead) setLoading(false);} })(); return ()=>{dead=true}; },[]);
  useEffect(()=>{
    const onPrefsChanged = ()=> { reload(); };
    try { window.addEventListener('provider-prefs-changed', onPrefsChanged); } catch{}
    return ()=>{ try { window.removeEventListener('provider-prefs-changed', onPrefsChanged); } catch{} };
  },[]);
  // Keep-warm ping while dashboard is open to let server auto-heal stale caches
  useEffect(()=>{
    const id = setInterval(()=>{ try{ fetch('/api/user/cached-dashboard-data?keepwarm=1'); } catch{} }, 10*60*1000);
    return ()=> clearInterval(id);
  },[]);
  if(loading) return <Card><CardContent className="text-xs opacity-60">Loading taste…</CardContent></Card>;
  const topGenres=(data?.genres||[]).slice(0,5);
  const soundKeys=['energy','danceability','valence'];
  const pct=v=> Math.round((v||0)*100);
  const ds = dash?.dataSources || {};
  // Compute blend shares from available sources; include providers only if user opted in when known
  const counts = {
    spotify: (ds.spotify && (ds.spotify.tracksAnalyzed||ds.spotify.totalTracks||ds.spotify.trackCount||0)) || 0,
    youtube: (ds.youtube && (ds.youtube.tracksAnalyzed||ds.youtube.totalTracks||ds.youtube.trackCount||0)) || 0
  };
  const included = {
    // Spotify defaults to on if unset
    spotify: isIncluded(prefs,'spotify', true),
    // YouTube defaults to off if unset
    youtube: isIncluded(prefs,'youtube', false)
  };
  const total = Object.entries(counts).reduce((s,[k,v])=> s + (included[k]? v:0), 0) || 0;
  const share = (k)=> total? Math.round(((included[k]? counts[k]:0)/total)*100): 0;
  // Pull per-dimension estimates for targeted placement
  const dims = Array.isArray(ts?.dimensionEstimates)? ts.dimensionEstimates: [];
  const dimGenres = dims.find(d=> (d.name||'').toLowerCase()==='genres' || (d.label||'').toLowerCase()==='genres');
  const dimSound  = dims.find(d=> (d.name||'').toLowerCase()==='sound'  || (d.label||'').toLowerCase()==='sound');
  const includedCounts = { spotify: included.spotify? counts.spotify: 0, youtube: included.youtube? counts.youtube: 0 };
  // Compute last-updated age based on included sources (prefer most recent)
  const parseDt = (x)=>{ try { return x? new Date(x).getTime(): null; } catch { return null; } };
  const includedDates = [];
  if (included.spotify && ds.spotify?.lastFetch) includedDates.push(parseDt(ds.spotify.lastFetch));
  if (included.youtube && ds.youtube?.lastFetch) includedDates.push(parseDt(ds.youtube.lastFetch));
  const latestMs = includedDates.filter(Boolean).sort((a,b)=> b-a)[0] || null;
  const updatedAgo = latestMs? (()=>{ const mins=Math.max(0, Math.round((Date.now()-latestMs)/60000)); if(mins<60) return `${mins}m`; const hrs=Math.round(mins/60); if(hrs<48) return `${hrs}h`; const days=Math.round(hrs/24); return `${days}d`; })(): null;
  // If any included source is older than 7 days, show a small badge; be specific per provider
  const sevenDays = 7*24*60*60*1000;
  const sAgeMs = (included.spotify && ds.spotify?.lastFetch) ? (Date.now() - parseDt(ds.spotify.lastFetch)) : null;
  const yAgeMs = (included.youtube && ds.youtube?.lastFetch) ? (Date.now() - parseDt(ds.youtube.lastFetch)) : null;
  const staleMap = {
    spotify: sAgeMs != null && sAgeMs > sevenDays,
    youtube: yAgeMs != null && yAgeMs > sevenDays
  };
  const anyStale = (!!staleMap.spotify) || (!!staleMap.youtube);
  const staleLabel = (()=>{
    const names = [];
    if (staleMap.spotify) names.push('Spotify');
    if (staleMap.youtube) names.push('YouTube');
    if (!names.length) return null;
    if (names.length === 1) return `refresh recommended: ${names[0]}`;
    return `refresh recommended: ${names.join(' + ')}`;
  })();
  const perSourceTip = (()=>{
    const fmt = (ms)=>{ if(!ms) return '—'; const mins=Math.round(ms/60000); if(mins<60) return `${mins}m`; const hrs=Math.round(mins/60); if(hrs<48) return `${hrs}h`; const days=Math.round(hrs/24); return `${days}d`; };
    const sAge = included.spotify && ds.spotify?.lastFetch ? (Date.now()-parseDt(ds.spotify.lastFetch)) : null;
    const yAge = included.youtube && ds.youtube?.lastFetch ? (Date.now()-parseDt(ds.youtube.lastFetch)) : null;
    return `Updated: ${included.spotify? 'Spotify '+fmt(sAge): ''}${(included.spotify&&included.youtube)? ' • ':''}${included.youtube? 'YouTube '+fmt(yAge): ''}`;
  })();
  const card = <Card><CardContent className="space-y-3">
  <h3 className="font-semibold flex items-center gap-2">Music Taste <button className="text-[10px] px-2 py-0.5 rounded bg-white/5 border border-white/10" onClick={()=> setShowExplainer(true)}>What’s this?</button></h3>
    {/* Insight + compact stats (group similar content) */}
    <div className="text-[11px] opacity-90 flex flex-wrap items-center gap-2">
      {ts?.summary && <span>{ts.summary}</span>}
      {(ts?.diversity || ts?.obscurity) && <>
        {ts?.diversity?.index!=null && <Badge className="bg-white/5 border-white/10" title="More styles = more variety">{Math.round(ts.diversity.index)}% variety</Badge>}
        {ts?.diversity?.std!=null && <Badge className="bg-white/5 border-white/10" title="Lower = more dialed in">{ts.diversity.std.toFixed(2)} focus</Badge>}
        {ts?.obscurity?.index!=null && <Badge className="bg-white/5 border-white/10" title="Off the beaten path">{Math.round(ts.obscurity.index)}% underground{ts?.obscurity?.level? ` • ${ts.obscurity.level}`:''}</Badge>}
      </>}
    </div>
    {/* Blend with clear included/excluded status */}
    <div className="text-[11px] opacity-80">
      Blend: {included.spotify? `Spotify ${share('spotify')}% (${counts.spotify})` : (counts.spotify>0? 'Spotify off ('+counts.spotify+')':'Spotify off')}
      {' '}
      {included.youtube? `• YouTube ${share('youtube')}% (${counts.youtube})` : (counts.youtube>0? '• YouTube off ('+counts.youtube+')':'• YouTube off')}
      <span className="ml-2 opacity-60" title={perSourceTip}>ℹ︎</span>
  {updatedAgo && <span className="ml-2 text-[10px] opacity-60">updated {updatedAgo} ago {anyStale && <span className="ml-1 px-1.5 py-0.5 rounded bg-yellow-600/30 border border-yellow-400/30">{staleLabel||'refresh recommended'}</span>}</span>}
    </div>
    <div className="grid md:grid-cols-2 gap-3 text-[11px]">
      <div>
        {/* Title row with inline contribution/cap; keep hover simple */}
  <div className="flex items-baseline justify-between mb-1" title="Based on your included tracks">
          <div className="text-[10px] uppercase opacity-60">Top Genres</div>
          {dimGenres && (dimGenres.budget!=null || dimGenres.estimate!=null) && (
            <div className="text-[10px] opacity-70">contribution {dimGenres.estimate??'—'}% • up to {dimGenres.budget??'—'}%</div>
          )}
        </div>
        <ul className="space-y-1">{topGenres.map((g,i)=> <li key={g.name} className="flex justify-between items-center">
          <span className="capitalize flex items-center gap-2">{i+1}. {g.name}
            {(g.sourceShares && (g.sourceShares.spotify>0 || g.sourceShares.youtube>0)) && (
              <span className="flex items-center gap-0.5" title={`Spotify ${Math.round((g.sourceShares.spotify||0)*100)}% • YouTube ${Math.round((g.sourceShares.youtube||0)*100)}%`}>
                <span className="inline-block h-2 rounded" style={{width: Math.max(2, Math.round((g.sourceShares.spotify||0)*20))+'px', background:'#1DB954'}} />
                <span className="inline-block h-2 rounded" style={{width: Math.max(2, Math.round((g.sourceShares.youtube||0)*20))+'px', background:'#FF0000'}} />
              </span>
            )}
          </span>
          <span className="text-pink-300 font-semibold tabular-nums">{pct(g.final)}%</span>
        </li>)}</ul>
        {!topGenres.length && <div className="text-[10px] opacity-60">No genres yet.</div>}
      </div>
      <div>
        <div className="flex items-baseline justify-between mb-1" title={(()=>{ const ta=(data?.meta?.tracksAnalyzed||data?.tracksAnalyzed||0); const sp=(data?.meta?.providerTracks?.spotify||0); const yt=(data?.meta?.providerTracks?.youtube||0); const when=(data?.meta?.lastComputeAt||null); const dt=when? new Date(when): null; const whenStr=dt? dt.toLocaleString(): '—'; return `Sound from your tracks; YouTube joins when included. Tracks contributing: ${ta} (sp ${sp}, yt ${yt}). Last compute: ${whenStr}`; })()}>
          <div className="text-[10px] uppercase opacity-60">Sound</div>
          {dimSound && (dimSound.budget!=null || dimSound.estimate!=null) && (
            <div className="text-[10px] opacity-70">contribution {dimSound.estimate??'—'}% • up to {dimSound.budget??'—'}%</div>
          )}
        </div>
        <ul className="space-y-2">{soundKeys.map(k=> {
          const val=pct(data?.sound?.[k]?.final);
          return <li key={k} className="space-y-1 capitalize">
            <div className="flex items-center justify-between"><span>{k}</span><span className="tabular-nums">{val}%</span></div>
            <div className="h-1.5 rounded-full bg-white/10 overflow-hidden"><div className="h-full rounded-full" style={{width:val+'%', background: k==='energy'? '#FF1FB8': (k==='danceability'? '#00B7D9':'#5558DD')}} /></div>
          </li>;
        })}</ul>
      </div>
    </div>
    {/* Footnote only when YouTube is off, has available items, and contributes 0 because it's excluded */}
    {(!included.youtube && counts.youtube>0 && includedCounts.youtube===0) && (
      <div className="text-[10px] opacity-65">Turn on YouTube in Connected Services to include these tracks.</div>
    )}
  </CardContent></Card>;
  
  // Lightweight explainer modal
  return <>
    {card}
    {showExplainer && (
      <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/50" onClick={()=> setShowExplainer(false)}>
        <div className="bg-[var(--tiko-surface,#111)] border border-white/10 rounded-2xl p-4 w-[min(92vw,520px)] text-[12px]" onClick={e=> e.stopPropagation()}>
          <div className="flex items-center justify-between mb-2"><div className="font-semibold">How this works</div><button className="text-[10px]" onClick={()=> setShowExplainer(false)}>✕</button></div>
          <div className="opacity-80 space-y-2">
            <p>“Up to” is the max a section can add. “Contribution” is what it’s adding right now.</p>
            <p>We balance genres, artists, and sound to match your vibe — not a math class.</p>
          </div>
        </div>
      </div>
    )}
  </>;
}

// Collapsible taste deep panel inside Profile (merged distribution + characteristics + sources)
function TasteDeepPanel(){
  return <div className="space-y-10">
    <TasteCombinedPanel />
  </div>;
}

// ---------- Compact Genre Weights (restored) ----------
function CompactGenreWeights({ title, includeManualPanel }){
  const [loading,setLoading]=useState(true); const [error,setError]=useState(null);
  const [taste,setTaste]=useState(null); const [manual,setManual]=useState(null);
  const [pending,setPending]=useState({}); const [saving,setSaving]=useState(false); const saveRef=React.useRef(null); const [dirty,setDirty]=useState(false);
  const [showAll,setShowAll]=useState(false);
  useEffect(()=>{ let dead=false; (async()=>{ try{ setLoading(true); const [t,m]=await Promise.all([
    fetch('/api/user/taste-profile').then(r=> r.ok?r.json():null),
    fetch('/api/user/manual-adjustments').then(r=> r.ok?r.json():null)
  ]); if(dead) return; setTaste(t); setManual(m); } catch(e){ if(!dead) setError(e.message);} finally { if(!dead) setLoading(false);} })(); return ()=>{dead=true}; },[]);

  const manualRaw = manual?.manual_adjustments || {};
  const boosted = manualRaw.boosted_genres || {}; const disliked = manualRaw.disliked_genres || {};
  // Unified manual delta map (positive boost, negative dislike)
  const manualMap = React.useMemo(()=>{ const m={}; for(const [g,v] of Object.entries(boosted)) m[g]=v; for(const [g,v] of Object.entries(disliked)) m[g]=-(v); return m; },[boosted,disliked]);
  const weeklyRaw = (taste?.weeklyDeltas && (taste.weeklyDeltas.genres || taste.weeklyDeltas.topGenres)) || {};
  const weeklyMap={};
  if(Array.isArray(weeklyRaw)) weeklyRaw.forEach(g=>{ if(g && g.name) weeklyMap[g.name]=g.delta||g.change||0; });
  else if(weeklyRaw && typeof weeklyRaw==='object') for(const [k,v] of Object.entries(weeklyRaw)) weeklyMap[k]=(v && (v.delta||v.change))||0;

  const baseGenres = Array.isArray(taste?.genrePreferences)
    ? taste.genrePreferences.map(g=> ({ name:g.name, base: normWeight(g.weight) }))
    : (Array.isArray(taste?.topGenres)? taste.topGenres.map(g=> ({ name:(g.name||g.genre), base: normWeight(g.weight||g.score||g.value) })) : []);

  const enrichedFull = baseGenres.map(g=>{
    const weekly = normWeight(weeklyMap[g.name]||0); // weekly delta not shown as separate fill
    const manualDelta = (pending[g.name]!==undefined? pending[g.name]: (manualMap[g.name]||0));
    // Clamp manual so final remains within [0,1]
    let dynamicMin = -(g.base + weekly); // base+weekly+manual >=0 => manual >= -(base+weekly)
    let dynamicMax = 1 - (g.base + weekly); // base+weekly+manual <=1 => manual <= 1-(base+weekly)
    if(manualDelta < dynamicMin) setPending(p=>({...p,[g.name]:dynamicMin}));
    if(manualDelta > dynamicMax) setPending(p=>({...p,[g.name]:dynamicMax}));
    const final = clamp01(g.base + weekly + manualDelta);
    return { name:g.name, base:g.base, weekly, manual: manualDelta, final, min:dynamicMin, max:dynamicMax };
  }).sort((a,b)=> b.final - a.final);
  const enriched = (showAll? enrichedFull: enrichedFull.slice(0,5));

  // Coverage simplification: show proportion of total final weight represented by displayed subset (prevents >100%)
  const totalFinalWeight = enrichedFull.reduce((s,r)=> s + r.final, 0) || 1;
  const subsetFinalWeight = (showAll? enrichedFull: enriched).reduce((s,r)=> s + r.final, 0);
  const coverage = Math.min(100, Math.round((subsetFinalWeight / totalFinalWeight) * 100));

  const scheduleSave = React.useCallback(()=>{
    if(saveRef.current) clearTimeout(saveRef.current);
    saveRef.current=setTimeout(async()=>{
      const boostedOut={}, dislikedOut={};
      // Merge existing manualMap with pending; convert sign
      const merged={...manualMap, ...pending};
      for(const [g,v] of Object.entries(merged)){
        if(!v) continue;
        if(v>0) boostedOut[g]=v; else if(v<0) dislikedOut[g]=Math.abs(v);
      }
      setSaving(true); try {
        const body={}; if(Object.keys(boostedOut).length) body.boosted_genres=boostedOut; if(Object.keys(dislikedOut).length) body.disliked_genres=dislikedOut;
        const r=await fetch('/api/user/manual-adjustments',{method:'PATCH', headers:{'Content-Type':'application/json'}, body:JSON.stringify(body)});
        if(r.ok){ const j=await r.json(); setManual(j); setPending({}); setDirty(false);} }
      finally { setSaving(false);} },650);
  },[manualMap,pending]);

  const updateManual=(genre,val)=>{ setPending(p=>({...p,[genre]:val})); setDirty(true); scheduleSave(); };

  return <div className="space-y-4">
    <h2 className="text-lg font-bold" style={{color:'#00FFFF'}}>{title}</h2>
    {loading && <Card><CardContent className="animate-pulse space-y-3 text-xs"><div className="h-4 bg-white/10 rounded w-40" /><div className="h-3 bg-white/10 rounded w-full" /></CardContent></Card>}
    {error && <Card><CardContent className="text-red-400 text-sm">Failed to load taste: {error}</CardContent></Card>}
    {!loading && !error && enrichedFull.length>0 && <Card><CardContent className="space-y-5">
      <div className="flex items-center justify-between flex-wrap gap-2">
        <div className="text-[10px] font-mono bg-black/30 rounded px-2 py-1 inline-flex gap-2 items-center" title="Final coverage of displayed genres">{showAll? 'All' : 'Top5'} Coverage ~ {coverage}% {dirty && <span className="text-yellow-300">(saving…{saving?'*':''})</span>}</div>
        {enrichedFull.length>5 && <button onClick={()=> setShowAll(s=> !s)} className="text-[10px] px-2 py-1 rounded bg-white/10 hover:bg-white/20 border border-white/10 transition">{showAll? 'Collapse to Top 5' : 'Expand All ('+enrichedFull.length+')'}</button>}
      </div>
      <div className="space-y-5">
        {enriched.map(g=> <GenreWeightBar key={g.name} g={g} taste={taste} interactive onChange={updateManual} />)}
      </div>
      <div className="text-[10px] opacity-60 leading-relaxed">Interactive: Base (white line) is anchor. Weekly delta shown as badge (not rendered on bar). Manual adjustment (green/red overlay) extends from Base; Final line (pink) reflects Base+Weekly+Manual clamped 0–100%. Drag anywhere on bar to change manual delta (auto-save, debounced).</div>
    </CardContent></Card>}
    {!loading && !error && enriched.length===0 && <Card><CardContent className="text-xs">No genre data yet.</CardContent></Card>}
    {includeManualPanel && <ManualAdjustmentsPanel />}
  </div>;
}

function GenreWeightBar({ g, taste, interactive, onChange }){
  // Restored layout: genre name + final %, bar with Base & Final markers aligned, summary row Manual / Δ underneath.
  const basePct = Math.round(g.base*100);
  const weeklyPct = Math.round(g.weekly*100);
  const manualPct = Math.round(g.manual*100);
  const finalPct = Math.round(g.final*100);
  const basePos = g.base*100; const finalPos = g.final*100; const manualPositive = g.manual>0;
  let overlayLeft, overlayWidth; // Manual overlay segment
  if(g.manual>0){ overlayLeft=basePos; overlayWidth=Math.min(100-basePos, (g.manual*100)); }
  else if(g.manual<0){ const reduced = basePos + (g.manual*100); overlayLeft=Math.max(0,reduced); overlayWidth=basePos-overlayLeft; }
  else { overlayLeft=null; overlayWidth=0; }
  const tooltip = `${g.name}: Base ${basePct}%${weeklyPct? ` | Weekly ${(weeklyPct>=0? '+'+weeklyPct: weeklyPct)}%`:''} | Manual ${(manualPct>=0? '+'+manualPct: manualPct)}% => Final ${finalPct}%`;
  const dynamicMin=g.min; const dynamicMax=g.max; const handlePos = basePos + (g.manual*100);
  const deltaPct = finalPct - basePct; // retained for tooltip; UI shows Weekly separately to avoid confusion
  return <div className="space-y-1" title={tooltip}>
    <div className="flex items-center justify-between">
      <div className="flex items-center gap-2 text-sm font-semibold"><span>{g.name}</span>{weeklyPct!==0 && <span className={weeklyPct>0? 'text-[10px] px-1 rounded bg-emerald-500/20 text-emerald-300':'text-[10px] px-1 rounded bg-red-500/20 text-red-300'}>wk {weeklyPct>=0? '+'+weeklyPct: weeklyPct}%</span>}</div>
      <div className="text-pink-300 font-bold text-sm tabular-nums">{finalPct}%</div>
    </div>
    <div className="relative h-7 mt-0.5">
      <div className="absolute inset-0 rounded-sm border border-white/15 bg-white/5" />
      <div className="absolute top-0 bottom-0 bg-white/12" style={{width: basePos+'%'}} />
      {overlayLeft!=null && <div className={manualPositive? 'absolute top-0 bottom-0 bg-green-400/35':'absolute top-0 bottom-0 bg-red-500/35'} style={{left: overlayLeft+'%', width: overlayWidth+'%'}} />}
      <div className="absolute top-0 bottom-0 w-[2px] bg-white" style={{left: basePos+'%'}} />
      <div className="absolute top-0 bottom-0 w-[2px] bg-pink-400" style={{left: finalPos+'%'}} />
      {/* Inline markers on single horizontal line */}
      <div className="absolute -top-3 text-[9px] font-semibold tracking-wide" style={{left:`calc(${basePos}% - 8px)`}}>Base</div>
      <div className="absolute -top-3 text-[9px] font-semibold tracking-wide text-pink-300" style={{left:`calc(${finalPos}% - 10px)`}}>Final</div>
      {interactive && <>
        <input type="range" min={dynamicMin} max={dynamicMax} step={0.01} value={g.manual} onChange={e=> onChange(g.name, Number(e.target.value))} className="absolute w-full h-7 opacity-0 cursor-ew-resize" />
        <div className="absolute -top-1 w-3 h-3 rounded-full border border-white/70 bg-pink-400 shadow" style={{left:`calc(${handlePos}% - 6px)`}} />
      </>}
    </div>
    <div className="flex justify-between text-[10px] opacity-70 font-medium"><span>Manual {(manualPct>=0? '+'+manualPct: manualPct)}%</span><span>Weekly {weeklyPct>=0? '+'+weeklyPct: weeklyPct}%</span></div>
  </div>;
}

// (Sparkline removed per latest spec)

function normWeight(x){ if(x==null) return 0; const n=Number(x); if(isNaN(n)) return 0; if(n>1||n<-1) return n/100; return n; }
function clamp01(v){ return v<0?0: (v>1?1:v); }


// ---------- Profile Score Summary (base + manual + weekly boosts) ----------

function KPIAndAccountActions(){
  const [busy,setBusy] = React.useState({ logout:false, delete:false });

  const handleLogout = async () => {
    if (busy.logout) return;
    setBusy((b)=>({...b,logout:true}));
    try {
      // Best-effort server-side cleanup (Spotify token revoke, etc.)
      try { await fetch('/api/auth/logout', { method:'POST' }); } catch {}
      // NextAuth sign out clears session + redirects
      await signOut({ redirect: true, callbackUrl: '/' });
    } catch {
      // Force fallback navigation if signOut didn't redirect
      if (typeof window !== 'undefined') window.location.href = '/';
    } finally {
      setBusy((b)=>({...b,logout:false}));
    }
  };

  const handleDelete = async () => {
    if (busy.delete) return;
    const ok = typeof window !== 'undefined' ? window.confirm('This will permanently delete your profile data and sign you out. Continue?') : true;
    if (!ok) return;
    setBusy((b)=>({...b,delete:true}));
    try {
      const r = await fetch('/api/user/delete-account', { method:'DELETE', headers:{ 'Content-Type':'application/json' } });
      if (!r.ok) {
        let msg = `Delete failed (${r.status})`;
        try { const j = await r.json(); if (j?.message) msg = j.message; } catch {}
        alert(msg);
      }
      // After server-side delete attempt, sign the user out
      await handleLogout();
    } catch (e) {
      alert('Delete encountered an error. We will still sign you out.');
      await handleLogout();
    } finally {
      setBusy((b)=>({...b,delete:false}));
    }
  };

  return <div className="space-y-4">
    <Card>
      <CardContent className="space-y-4">
        <h3 className="font-semibold">Account Actions</h3>

        {/* Sign Out row (mobile template style) */}
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-6 h-6 rounded-lg flex items-center justify-center bg-white/10 text-cyan-300">⎋</div>
            <div>
              <div className="font-medium text-sm">Sign Out</div>
              <div className="text-xs opacity-70">End session</div>
            </div>
          </div>
          <Button onClick={handleLogout} variant="outline" className="rounded-full px-3 py-1 text-xs h-7 min-w-[76px]">
            {busy.logout ? 'Logging…' : 'Logout'}
          </Button>
        </div>

        {/* Delete Account row (mobile template style) */}
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-6 h-6 rounded-lg flex items-center justify-center bg-red-500/20 text-red-300">✖</div>
            <div>
              <div className="font-medium text-sm">Delete Account</div>
              <div className="text-xs opacity-70">Permanently remove</div>
            </div>
          </div>
          <Button onClick={handleDelete} className="rounded-full px-3 py-1 text-xs h-7 bg-red-600 border-red-600 hover:opacity-90">
            {busy.delete ? 'Deleting…' : 'Delete'}
          </Button>
        </div>

        <div className="text-[10px] opacity-60">KPIs will move to admin tooling.</div>
      </CardContent>
    </Card>
  </div>;
}

// (DataProvenancePanel removed – will reappear in admin / diagnostics view.)

// ---------- Manual Adjustments ----------
function ManualAdjustmentsPanel({ onSaved }){
  const [loading,setLoading]=useState(true); const [error,setError]=useState(null); const [data,setData]=useState(null); const [saving,setSaving]=useState(false); const [dirty,setDirty]=useState(false); const [preview,setPreview]=useState(null); const [suggested,setSuggested]=useState([]); const [topGenres,setTopGenres]=useState([]);
  useEffect(()=>{ let dead=false; (async()=>{ try{ setLoading(true); const r=await fetch('/api/user/manual-adjustments'); const tcP = fetch('/api/user/taste-combined').then(rr=> rr.ok? rr.json(): null);
    // Kick a background weekly refresh if stale (non-blocking)
    try { fetch('/api/user/ensure-weekly'); } catch {}
    if(r.ok){ const j=await r.json(); const tc = await tcP; if(!dead){
      const exclArr = Array.isArray(j.excluded_genres)? j.excluded_genres.map(s=> String(s).toLowerCase()): [];
      const excl = Object.fromEntries(exclArr.map(g=> [g,1]));
      // Resolve conflicts: if a genre is both boosted and excluded, prefer explicit exclusion by default (remove from boosts)
  // Strip zero-valued boosts from initial state so a prior Reset appears cleared
  const boostedClean = Object.fromEntries(Object.entries(j.manual_adjustments?.boosted_genres||{}).filter(([_,v])=> Number(v)>0));
      for(const g of Object.keys(boostedClean)){
        if(excl[g]) delete boostedClean[g];
      }
      setData({ ...(j.manual_adjustments||{}), boosted_genres: boostedClean, excluded_genres: excl }); setPreview(j.effectPreview||null);
      // Top 10 genres for pills and suggestions
      const topG = (tc?.genres||[]).slice(0,20).map(g=> ({ name:String(g.name||'').toLowerCase(), base:g.base||0, weekly:g.weekly||0, final:g.final||g.weight||0 }));
      // Build a union so Excluded pills show every relevant genre (top, boosted, explicitly excluded)
      const boostedNames = Object.keys(boostedClean).map(s=> String(s).toLowerCase());
      const explicitExcluded = exclArr;
      const allNames = Array.from(new Set([...topG.map(x=>x.name), ...boostedNames, ...explicitExcluded]));
      const unionRows = allNames.map(name=> {
        const row = topG.find(x=> x.name===name) || { name, base:0, weekly:0, final:0 };
        return row;
      });
      setTopGenres(unionRows);
      // Broaden suggestions: union of top-by-final and top-by-base, then remove already-boosted
      const byBase = [...(tc?.genres||[])].sort((a,b)=> (b.base||0)-(a.base||0)).slice(0,20);
      const byFinal = (tc?.genres||[]).slice(0,20);
  const union = [...byFinal, ...byBase];
      const uniq = [];
      const seen = new Set();
      for(const g of union){ const n=(g?.name||'').toString().toLowerCase(); if(!n || seen.has(n)) continue; seen.add(n); uniq.push({ name:n, base:g.base||0, weekly:g.weekly||0, final:g.final||g.weight||0 }); }
      const excludedSetPre = new Set(exclArr);
  // Suggestions now include boosted genres (only exclude explicitly excluded ones)
  setSuggested(uniq.filter(s=> !excludedSetPre.has(s.name)).slice(0,12));
  }} else if(!dead) setError('Failed to load'); } catch(e){ if(!dead) setError(e.message);} finally { if(!dead) setLoading(false);} })(); return ()=>{dead=true}; },[]);
  const updateBucket=(bucket,key,val)=>{ setData(d=>{ const n={...(d||{})}; if(bucket==='excluded_genres'){ const set=new Set(n.excluded_genres? Object.keys(n.excluded_genres).filter(k=> n.excluded_genres[k]>0): (Array.isArray(n.excluded_genres)? n.excluded_genres: [])); if(val){ set.add(key); } else { set.delete(key); } n.excluded_genres = Object.fromEntries(Array.from(set).map(k=> [k,1])); }
    else { n[bucket]={...(n[bucket]||{})}; if(val===null){ delete n[bucket][key]; if(!Object.keys(n[bucket]).length) delete n[bucket]; } else { n[bucket][key]=val; } }
    return n;}); setDirty(true); };
  const save= async()=>{ try{ setSaving(true); 
    // Guard: If user cleared all boosts but there are saved overrides, confirm before wiping them
    try {
      const hadSaved = !!(preview && preview.genres && Object.keys(preview.genres||{}).length);
      const nowEmpty = !(data?.boosted_genres) || Object.keys(data.boosted_genres||{}).length===0;
      if (hadSaved && nowEmpty) {
        const proceed = typeof window!=='undefined' ? window.confirm('You cleared all manual boosts. Saving will remove your saved boosts. Proceed?') : true;
        if (!proceed) { setSaving(false); return; }
      }
    } catch {}
    const body={}; 
    // Include ALL boosted_genres (even zeros) so server knows to reset them explicitly
    if(data?.boosted_genres) { 
      body.boosted_genres = data.boosted_genres; 
    } // artists buckets removed per new design
    // Also send manualGenreOverrides explicitly to prevent accidental clears if boosted_genres shape is empty
    try {
      const bg = data?.boosted_genres || {};
      const overrides = {};
      for (const [k,v] of Object.entries(bg)) {
        const num = Number(v);
        if (!Number.isFinite(num)) continue;
        // Map 0..1 manual delta to 0..100 slider scale (50=neutral)
        const val = 50 + Math.round(num * 50);
        if (val !== 50) overrides[String(k).toLowerCase()] = Math.max(0, Math.min(100, val));
      }
      if (Object.keys(overrides).length) body.manualGenreOverrides = overrides;
    } catch {}
    // Convert excluded_genres object->array for API (server also accepts objects, but keep lean)
    if(data?.excluded_genres){ body.excluded_genres = Object.keys(data.excluded_genres); }
    const r=await fetch('/api/user/manual-adjustments',{ method:'PATCH', headers:{'Content-Type':'application/json'}, body:JSON.stringify(body)});
    if(r.ok){
      // Force-refresh from server to eliminate any stale local state
      const j=await r.json();
      // Optimistic recompute of topGenres for boosted entries so bars update immediately
      try {
        const mjTemp = j.manual_adjustments || {};
        const boostedTemp = mjTemp.boosted_genres || {};
        if (Object.keys(boostedTemp).length) {
          setTopGenres(prev => {
            const map = new Map(prev.map(g => [g.name, { ...g }]));
            for (const [k,v] of Object.entries(boostedTemp)) {
              const existing = map.get(k) || { name:k, base:0, weekly:0, final:0 };
              const manual = Number(v)||0; // 0..1
              const final = clamp01((existing.base||0) + (existing.weekly||0) + manual);
              map.set(k, { ...existing, final });
            }
            return Array.from(map.values());
          });
        }
      } catch {}
      try{
        const r2 = await fetch('/api/user/manual-adjustments');
        if(r2.ok){
          const fresh = await r2.json();
          const exclObj = Object.fromEntries((fresh.excluded_genres||[]).map(g=> [String(g).toLowerCase(),1]));
          // Filter out zero-valued boosted genres so the selection clears after reset
          const mj = fresh.manual_adjustments||{};
          const boosted = Object.fromEntries(Object.entries(mj.boosted_genres||{}).filter(([_,v])=> Number(v)>0));
          setData({ ...mj, boosted_genres: boosted, excluded_genres: exclObj });
          setPreview(fresh.effectPreview||null);
        } else {
          const exclObj = Object.fromEntries((j.excluded_genres||[]).map(g=> [String(g).toLowerCase(),1]));
          const mj=j.manual_adjustments||{}; const boosted=Object.fromEntries(Object.entries(mj.boosted_genres||{}).filter(([_,v])=> Number(v)>0));
          setData({ ...mj, boosted_genres: boosted, excluded_genres: exclObj });
          setPreview(j.effectPreview||null);
        }
      } catch {
        const exclObj = Object.fromEntries((j.excluded_genres||[]).map(g=> [String(g).toLowerCase(),1]));
        const mj=j.manual_adjustments||{}; const boosted=Object.fromEntries(Object.entries(mj.boosted_genres||{}).filter(([_,v])=> Number(v)>0));
        setData({ ...mj, boosted_genres: boosted, excluded_genres: exclObj });
        setPreview(j.effectPreview||null);
      }
      // Refresh taste-combined so topGenres & suggestions reflect new manual boosts
      try {
        const tc = await fetch('/api/user/taste-combined').then(rr=> rr.ok? rr.json(): null);
        if(tc){
          const topG = (tc.genres||[]).slice(0,20).map(g=> ({ name:String(g.name||'').toLowerCase(), base:g.base||0, weekly:g.weekly||0, final:g.final||g.weight||0 }));
          const boostedNames = Object.keys(data?.boosted_genres||{}).map(s=> String(s).toLowerCase());
          const exclArr = Object.keys(data?.excluded_genres||{});
          const allNames = Array.from(new Set([...topG.map(x=>x.name), ...boostedNames, ...exclArr]));
          const unionRows = allNames.map(name=> topG.find(x=> x.name===name) || { name, base:0, weekly:0, final:0 });
          setTopGenres(unionRows);
          const byBase = [...(tc.genres||[])].sort((a,b)=> (b.base||0)-(a.base||0)).slice(0,20);
          const byFinal = (tc.genres||[]).slice(0,20);
          const union = [...byFinal, ...byBase];
          const uniq=[]; const seen=new Set();
          for(const g of union){ const n=(g?.name||'').toString().toLowerCase(); if(!n||seen.has(n)) continue; seen.add(n); uniq.push({ name:n, base:g.base||0, weekly:g.weekly||0, final:g.final||g.weight||0 }); }
          const excludedSetPre = new Set(exclArr);
          // Include boosted genres in suggestions (only exclude explicitly excluded ones)
          setSuggested(uniq.filter(s=> !excludedSetPre.has(s.name)).slice(0,12));
        }
      } catch {}
      setDirty(false);
      // Trigger events refetch so adaptiveMeta reflects new manual adjustments
      if(onSaved) onSaved();
    } else setError('Save failed'); } finally { setSaving(false);} };

  const excludedSet = new Set(Object.keys(data?.excluded_genres||{}));
  const toggleExclude = (name)=> updateBucket('excluded_genres', name, !excludedSet.has(name));

  return <Card><CardContent className="space-y-4">
    <div className="flex items-center gap-2"><h3 className="font-semibold">Manual Adjustments</h3>{dirty && <span className="text-[10px] px-2 py-0.5 rounded bg-yellow-500/20 text-yellow-300">unsaved</span>}</div>
    {loading && <div className="text-xs opacity-60">Loading…</div>}
    {error && <div className="text-xs text-red-400">{error}</div>}
    {!loading && !error && <>
      {/* Boosted Genres */}
    <div className="space-y-2">
  <div className="flex items-center justify-between"><h4 className="tiko-section-title">Boosted Genres</h4><div className="flex items-center gap-2"><button className="text-[10px] opacity-60 hover:opacity-100" title="Clears local view; won’t persist unless you Save and confirm" onClick={()=> { setData(d=> ({...d, boosted_genres:{}})); setDirty(false); }}>Clear</button><button className="text-[10px] opacity-60 hover:opacity-100" title="Set all manual boosts to 0 (keeps genres visible for saving)" onClick={()=> { setData(d=> { const next={...(d||{})}; const bg=next.boosted_genres||{}; const reset=Object.fromEntries(Object.keys(bg).map(k=> [k,0])); next.boosted_genres=reset; return next; }); setDirty(true); }}>Reset Genres</button></div></div>
    {Object.keys(data?.boosted_genres||{}).length===0 && <div className="text-[10px] opacity-50">None</div>}
    {/* Selected boosts editor uses same visual rhythm as GenreWeightBar - NOW shows genres with 0 values */}
  <div className="space-y-3">{Object.entries(data?.boosted_genres||{}).map(([k,v])=>{ const tg=topGenres.find(g=> g.name===k)||{base:0,weekly:0,final:0}; const base=Number(tg.base||0); const manual=Number(v||0); const weekly = (typeof tg.weekly === 'number' ? Number(tg.weekly||0) : 0); const final=clamp01(base+weekly+manual); const basePct=Math.round(base*100); const wkPct=Math.round(weekly*100); const manPct=Math.round(manual*100); const finPct=Math.round(final*100); const basePos=base*100; const finalPos=final*100; const manualPositive=manual>0; let overlayLeft=null, overlayWidth=0; if(manual>0){ overlayLeft=basePos; overlayWidth=Math.min(100-basePos, manual*100); } else if(manual<0){ const reduced=basePos + (manual*100); overlayLeft=Math.max(0,reduced); overlayWidth=basePos-overlayLeft; } const isReset = manual===0; return <div key={k} className={cn("space-y-1", isReset && "opacity-50 bg-yellow-500/5 rounded p-2 border border-yellow-500/20")}> 
          <div className="flex justify-between items-center">
            <div className="flex items-center gap-2 text-sm font-semibold capitalize">{k}{isReset && <span className="text-[10px] px-1 rounded bg-yellow-500/20 text-yellow-300">RESET (0%)</span>}{wkPct!==0 && <span className={wkPct>0? 'text-[10px] px-1 rounded bg-emerald-500/20 text-emerald-300':'text-[10px] px-1 rounded bg-red-500/20 text-red-300'}>wk {wkPct>=0? '+'+wkPct: wkPct}%</span>}</div>
            <div className="text-pink-300 font-bold text-sm tabular-nums">{finPct}%</div>
          </div>
          <div className="relative h-4 mt-0.5">
            <div className="absolute inset-0 rounded-sm border border-white/15 bg-white/5" />
            <div className="absolute top-0 bottom-0 bg-white/12" style={{width: basePos+'%'}} />
            {overlayLeft!=null && <div className={manualPositive? 'absolute top-0 bottom-0 bg-green-400/35':'absolute top-0 bottom-0 bg-red-500/35'} style={{left: overlayLeft+'%', width: overlayWidth+'%'}} />}
            <div className="absolute top-0 bottom-0 w-[2px] bg-white" style={{left: basePos+'%'}} />
            <div className="absolute top-0 bottom-0 w-[2px] bg-pink-400" style={{left: finalPos+'%'}} />
            <div className="absolute -top-3 text-[9px] font-semibold tracking-wide" style={{left:`calc(${basePos}% - 8px)`}}>Base</div>
            <div className="absolute -top-3 text-[9px] font-semibold tracking-wide text-pink-300" style={{left:`calc(${finalPos}% - 10px)`}}>Final</div>
            <input aria-label={`Adjust boost for ${k}`} type="range" min={-base} max={1-(base+weekly)} step={0.01} value={manual} onChange={e=> updateBucket('boosted_genres',k,Number(e.target.value))} className="absolute w-full h-4 opacity-0 cursor-ew-resize" />
          </div>
          <div className="flex justify-between text-[10px] opacity-70 font-medium"><span>Manual {(manPct>=0? '+'+manPct: manPct)}%</span><span>Weekly {wkPct>=0? '+'+wkPct: wkPct}%</span></div>
        </div>; })}</div>
        {/* Add Suggested Boosts */}
  {suggested.length>0 && <div className="text-[10px] opacity-80 bg-white/5 rounded p-2"><div className="font-semibold mb-1">Add Suggested Boosts</div><div className="flex flex-wrap gap-2">{suggested.map(s=> {
    const base = Number(s.base)||0; const weekly = Number(s.weekly)||0; const target = Number(s.final||s.weight||0);
    // Add with neutral manual value (0). User can slide to adjust; avoids reintroducing boosts after a reset.
    const manualDelta = 0;
    return <button key={s.name} onClick={()=> updateBucket('boosted_genres', s.name, manualDelta)} className="tiko-pill" title={`Base ${Math.round(base*100)}% • Weekly ${Math.round(weekly*100)}% • Target ${Math.round((target||0)*100)}%`}><span className="capitalize">{s.name}</span> <span className="pct">{Math.round((target||0)*100)}%</span></button>;
  })}</div></div>}
  {suggested.length===0 && <div className="text-[10px] opacity-60">No suggestions yet — connect Spotify to populate top genres.</div>}
      </div>

  {/* Unified Genre Toggle List */}
      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <h4 className="tiko-section-title danger">Genres <span className="text-[10px] opacity-60">(Tap to exclude)</span></h4>
          <div className="text-[10px] opacity-70">{Array.from(excludedSet).length} excluded</div>
        </div>
        <div className="flex flex-wrap gap-2">
          {topGenres.map(g=>{
            const isExcluded=excludedSet.has(g.name);
            const base = Number(g.base||0);
            const weekly = Number(g.weekly||0);
            const manualLocal = Number((data?.boosted_genres||{})[g.name]||0); // 0..1
            const showPersisted = !dirty; // after Clear (not dirty), keep showing persisted finals
            const manualUsed = showPersisted ? clamp01((Number(g.final||0)) - base - weekly) : manualLocal;
            const finalVal = showPersisted ? Number(g.final||0) : clamp01(base + weekly + manualUsed);
            const isBoosted = manualUsed>0;
            const cls = isExcluded? 'tiko-pill pill-danger' : (isBoosted? 'tiko-pill tiko-pill--active': 'tiko-pill');
            const baseP=Math.round(base*100);
            const wkP=Math.round(weekly*100);
            const manP=Math.round(manualUsed*100);
            const finalP=Math.round(finalVal*100);
            const label = g.name;
            return <button key={g.name} onClick={()=> toggleExclude(g.name)} className={cls} title={`base ${baseP}% • weekly ${wkP}% • manual ${manP}% → final ${finalP}%`}>
              <span className="capitalize">{label}</span> <span className="pct">{finalP}%</span>
            </button>;
          })}
        </div>
        {Array.from(excludedSet).length>0 && (
          <div className="text-[10px] opacity-75">
            Excluded: {Array.from(excludedSet).map(g=> <span key={g} className="inline-block mr-1 px-1.5 py-0.5 rounded bg-red-500/20 text-red-300 capitalize">{g}</span>)}
          </div>
        )}
        {topGenres.length===0 && <div className="text-[10px] opacity-60">No genres available — sign in to fetch your taste.</div>}
      </div>

      <div className="flex items-center justify-end gap-2"><button disabled={!dirty||saving} onClick={save} className="text-xs px-3 py-1 rounded-full font-semibold" style={{background: dirty? 'linear-gradient(90deg,var(--semantic-gradientFrom,#00CFFF),var(--semantic-gradientTo,#FF00CC))':'#444', opacity: saving?0.6:1}}>{saving?'Saving…':'Save Changes'}</button></div>
      {(()=>{ const hasContent = !!(preview && ((preview.genres && Object.keys(preview.genres||{}).length>0) || (preview.summary) || (preview.effects && Object.keys(preview.effects||{}).length>0))); return hasContent ? (
        <div className="text-[10px] opacity-70 bg-white/5 rounded p-2 font-mono overflow-x-auto max-h-40 mt-2">{JSON.stringify(preview,null,2)}</div>
      ) : null; })()}
      <div className="text-[10px] opacity-50 leading-relaxed">Use boosts to fine-tune genre weights. Changes are saved when you click Save.</div>
    </>}
  </CardContent></Card>;
}

// ---------- Taste Combined Panel (new) ----------
function TasteCombinedPanel(){
  const [data,setData]=useState(null); const [tp,setTp]=useState(null); const [audioStatus,setAudioStatus]=useState(null); const [loading,setLoading]=useState(true); const [error,setError]=useState(null); const [rebuilding,setRebuilding]=useState(false); const [ts,setTs]=useState(null);
  const [build,setBuild]=useState({ state:'idle', progress:0, sections:{} });
  const loadAll= async()=>{
    const [c,p,a,t]=await Promise.all([
      fetch('/api/user/taste-combined').then(r=> r.ok?r.json():null),
      fetch('/api/user/taste-profile').then(r=> r.ok?r.json():null),
      fetch('/api/user/audio-status').then(r=> r.ok?r.json():null),
      fetch('/api/user/taste-summary').then(r=> r.ok?r.json():null)
    ]); setData(c); setTp(p); setAudioStatus(a); setTs(t);
  };
  useEffect(()=>{ let dead=false; (async()=>{ try{ setLoading(true); await loadAll(); } catch(e){ if(!dead) setError(e.message);} finally { if(!dead) setLoading(false);} })(); return ()=>{dead=true}; },[]);
  // Poll build status if running; do not auto-start
  useEffect(()=>{ let cancel=false; let timer=null;
    (async()=>{
      const poll= async()=>{
        try{
          const r=await fetch('/api/user/taste-build');
          if(r.ok){
            const j=await r.json();
            if(!cancel){ setBuild(j.status||{state:'idle',progress:0,sections:{}}); }
            const running = ['queued','fetching_spotify','essentia_analyzing'].includes(j?.status?.state);
            if(!running && timer){ clearInterval(timer); timer=null; }
            if(running && !timer){ timer = setInterval(async()=>{ await poll(); await loadAll(); }, 4000); }
          }
        }catch{}
      };
      await poll();
    })();
    return ()=>{ cancel=true; if(timer) clearInterval(timer); };
  },[]);
  const tracksAnalyzed = ts?.tracksTotal ?? (audioStatus?.tracksAnalyzed || tp?.soundCharacteristicsSummary?.tracksAnalyzed || tp?.soundCharacteristics?.trackCount || tp?.trackCount || tp?.tracksAnalyzed || data?.meta?.tracksAnalyzed || 0);
  const freshness = audioStatus?.freshness;
  const ds = tp?.dataSources || {};
  const anyReal = Object.values(ds).some(m=> m && m.isRealData);
  // Strict: only demo if ALL sources are non-real AND nothing analyzed
  const demoMode = (!anyReal && tracksAnalyzed===0);
  const sourceLabel = ts? (ts.isReal? 'real':'demo') : (demoMode? 'demo':'real');
  const rebuild = async()=>{ try { setRebuilding(true); await fetch('/api/user/taste-profile?force=1'); await loadAll(); } finally { setRebuilding(false);} };
  const genreSource = tp?.dataSources?.genreProfile?.source || 'mixed';
  const topGenres = (data?.genres||[]).sort((a,b)=> b.final - a.final).slice(0,5);
  const topArtists = (data?.artists||[]).sort((a,b)=> b.final - a.final).slice(0,5);
  const topTracks = Array.isArray(tp?.topTracks)? tp.topTracks.slice(0,5): [];
  const soundKeys = ['energy','danceability','valence','acousticness'];
  const pct = v=> Math.round((v||0)*100);
  const approxCount = (percent)=> percent? Math.max(1, Math.round((percent/100)*tracksAnalyzed)): 0;
  return <div className="space-y-4">
  <h2 className="text-lg font-bold" style={{color:'#00FFFF'}}>Taste Summary</h2>
    {/* Build status banner */}
    {build?.state && build.state!=='complete' && (
      <Card><CardContent className="text-xs">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-3">
            <span className="px-2 py-0.5 rounded bg-white/10">Building</span>
            <span>{Math.round(build.progress||0)}%</span>
            {build?.error && <span className="text-red-400">{String(build.error)}</span>}
          </div>
          <div className="text-[10px] opacity-70">spotify: {build?.sections?.spotify?.state||'idle'} • audio: {build?.sections?.audio?.state||'idle'} • persist: {build?.sections?.persist?.state||'idle'}</div>
        </div>
      </CardContent></Card>
    )}
    {loading && <Card><CardContent className="text-xs opacity-60">Loading taste summary…</CardContent></Card>}
    {error && <Card><CardContent className="text-xs text-red-400">Failed: {error}</CardContent></Card>}
    {!loading && !error && data && <>
      {/* Compact header per spec */}
      <Card><CardContent className="space-y-2 text-[11px]">
        <div className="flex items-center justify-between">
          <div className="font-mono flex flex-wrap gap-3 items-center">
            <span className="px-2 py-1 bg-black/30 rounded" title={`Audio profile ${freshness||'unknown'}`}>Tracks {tracksAnalyzed} • {sourceLabel}</span>
            {demoMode && <span className="px-2 py-1 bg-yellow-600/30 rounded text-yellow-200" title="Demo / fallback data">demo</span>}
          </div>
          <div className="text-[12px] leading-none opacity-70 cursor-help" title={`Formula & Sources: Final = Base + Weekly + Manual ± Interest → clamp → normalize; Included Spotify ${ts?.tracksBySource?.spotify||0} • Included YouTube ${(ts?.tracksBySource?.youtubeLikes||0)+(ts?.tracksBySource?.youtubePlaylists||0)} — Available Spotify ${ts?.rawCounts?.spotify||0} • Available YouTube ${(ts?.rawCounts?.youtubeLikes||0)+(ts?.rawCounts?.youtubePlaylists||0)}`}>ℹ︎</div>
        </div>
        {ts?.summary && <div className="text-[11px] opacity-85">{ts.summary}</div>}
        {/* Dimension contributions and ranges (compact chips) */}
        {Array.isArray(ts?.dimensionEstimates) && ts.dimensionEstimates.length>0 && (
          <div className="grid grid-cols-3 gap-2">
            {ts.dimensionEstimates.filter(d=> (d.range?.low||0) + (d.range?.high||0) > 0).map(d=> (
              <div key={d.name} className="bg-white/5 border border-white/10 rounded px-2 py-1 flex items-center justify-between" title={`Max contribution ${d.budget}% • Range ${d.rangeLabel || (d.range? (d.range.low+'–'+d.range.high+'%') : '—')}`}>
                <span className="capitalize">{d.label || d.name}</span>
                <span className="opacity-80">max {d.budget}%</span>
                <span className="opacity-60">est {d.estimate}%</span>
              </div>
            ))}
          </div>
        )}
        {/* Diversity/obscurity + sound insight (compact) */}
        {(ts?.diversity || ts?.obscurity || (ts?.soundInsights||[]).length>0) && (
          <div className="text-[10px] opacity-70 flex flex-wrap gap-3">
            {ts?.diversity?.index!=null && <span>Diversity {Math.round(ts.diversity.index)}%</span>}
            {ts?.diversity?.std!=null && <span>Std {ts.diversity.std.toFixed(2)}</span>}
            {ts?.obscurity?.index!=null && <span>Obscurity {Math.round(ts.obscurity.index)}%</span>}
            {Array.isArray(ts?.soundInsights) && ts.soundInsights.slice(0,2).map((s,i)=> <span key={i}>{s}</span>)}
          </div>
        )}
      </CardContent></Card>
      <Card><CardContent className="space-y-3 text-[11px]">
        <h3 className="font-semibold text-sm">Top 5 Genres</h3>
        <div className="overflow-auto">
          <table className="w-full text-left border-separate border-spacing-y-1">
            <thead className="text-[10px] uppercase opacity-60">
              <tr>
                <th>#</th><th>Genre</th><th>Breakdown</th><th>Final %</th><th>Approx Tracks</th>
              </tr>
            </thead>
            <tbody>
              {topGenres.map((g,i)=>{ const base=pct(g.base); const wk=pct(g.weekly); const man=pct(g.manual); const intr=pct(g.interest); const fin=pct(g.final); const approx=approxCount(fin); const manualTag = g.manual>0? 'boost': (g.manual<0? 'dislike': ''); const interestTag = intr? ` int ${intr>0? '+':'-'}${Math.abs(intr)}% (cnt ${(g.interest_raw??0)})`:''; return <tr key={g.name} className="align-top">
                <td className="pr-2 font-mono">{i+1}</td>
                <td className="pr-2 capitalize font-medium">{g.name}</td>
                <td className="pr-2 font-mono leading-snug">{`base ${base}%`}{wk? ` + wk ${wk}%` : ''}{man? ` + man ${man}%${manualTag? ' ['+manualTag+']':''}`:''}{interestTag}{g.override!=null? ` | ovr ${pct(g.override)}%`:''}</td>
                <td className="pr-2 font-semibold text-pink-300 tabular-nums">{fin}%</td>
                <td className="pr-2 tabular-nums">{approx}</td>
              </tr>; })}
            </tbody>
          </table>
        </div>
      </CardContent></Card>
      <Card><CardContent className="space-y-3 text-[11px]">
        <h3 className="font-semibold text-sm">Top 5 Artists</h3>
        <table className="w-full text-left border-separate border-spacing-y-1">
          <thead className="text-[10px] uppercase opacity-60"><tr><th>#</th><th>Artist</th><th>Breakdown</th><th>Final %</th></tr></thead>
          <tbody>
            {topArtists.map((a,i)=>{ const base=pct(a.base); const man=pct(a.manual); const intr=pct(a.interest); const fin=pct(a.final); const manualTag = a.manual>0? 'boost': (a.manual<0? 'dislike':''); const interestTag = intr? ` int ${intr>0? '+':'-'}${Math.abs(intr)}% (cnt ${(a.interest_raw??0)})`:''; return <tr key={a.name}><td className="pr-2 font-mono">{i+1}</td><td className="pr-2 capitalize font-medium">{a.name}</td><td className="pr-2 font-mono">{`base ${base}%`}{man? ` + man ${man}%${manualTag? ' ['+manualTag+']':''}`:''}{interestTag}</td><td className="pr-2 font-semibold text-pink-300 tabular-nums">{fin}%</td></tr>; })}
          </tbody>
        </table>
      </CardContent></Card>
      <Card><CardContent className="space-y-3 text-[11px]">
        <h3 className="font-semibold text-sm">Sound Characteristics</h3>
        <table className="w-full text-left border-separate border-spacing-y-1">
          <thead className="text-[10px] uppercase opacity-60"><tr><th>Metric</th><th>Value %</th></tr></thead>
          <tbody>
            {soundKeys.map(k=>{ const val = data.sound?.[k]?.final!=null? pct(data.sound[k].final): (tp?.soundCharacteristics?.[k]!=null? (typeof tp.soundCharacteristics[k]==='number'? Math.round((tp.soundCharacteristics[k]>1? tp.soundCharacteristics[k]/100: tp.soundCharacteristics[k])*100): tp.soundCharacteristics[k].value): 0); return <tr key={k}><td className="pr-2 capitalize font-medium">{k}</td><td className="pr-2 font-semibold tabular-nums">{val}%</td></tr>; })}
          </tbody>
        </table>
      </CardContent></Card>
      <Card><CardContent className="space-y-3 text-[11px]">
        <h3 className="font-semibold text-sm">Top 5 Tracks</h3>
        <table className="w-full text-left border-separate border-spacing-y-1">
          <thead className="text-[10px] uppercase opacity-60"><tr><th>#</th><th>Track</th><th>Artist</th><th>Source</th></tr></thead>
          <tbody>
            {topTracks.map((t,i)=> <tr key={t.id||t.uri||t.name}><td className="pr-2 font-mono">{i+1}</td><td className="pr-2 truncate max-w-[180px]">{t.name||t.track||'unknown'}</td><td className="pr-2 truncate max-w-[140px]">{t.artist||t.artists?.[0]?.name||''}</td><td className="pr-2 opacity-60">spotify</td></tr>)}
            {!topTracks.length && <tr><td colSpan={4} className="opacity-50">No track data.</td></tr>}
          </tbody>
        </table>
      </CardContent></Card>
    </>}
  </div>;
}

// ---------- Tracks & Artists (Music Taste tab) ----------
function TracksAndArtistsPanel(){
  const [loading,setLoading]=useState(true); const [error,setError]=useState(null); const [artists,setArtists]=useState([]); const [tracks,setTracks]=useState([]); const [recent,setRecent]=useState([]);
  const [prefs,setPrefs]=useState(null); const [ds,setDs]=useState(null);
  const [reorderA,setReorderA]=useState(false); const [reorderT,setReorderT]=useState(false); const [saving,setSaving]=useState(false); const [drag,setDrag]=useState(null);
  useEffect(()=>{ let dead=false; (async()=>{ try{ setLoading(true); const [tc,tp,pv,cd]= await Promise.all([
    fetch('/api/user/taste-combined').then(r=> r.ok?r.json():null),
    fetch('/api/user/taste-profile').then(r=> r.ok?r.json():null),
    fetch('/api/user/provider-preferences').then(r=> r.ok?r.json():null),
    fetch('/api/user/cached-dashboard-data').then(r=> r.ok?r.json():null)
  ]); if(dead) return; if(tc?.artists){ const arr = tc.artists.slice(0,25); arr.sort((a,b)=> (b?.trackCounts?.total||0) - (a?.trackCounts?.total||0)); setArtists(arr); }
    setPrefs(pv?.providerInclusion||{}); setDs(cd?.dataSources||{});
    const profileTop = Array.isArray(tp?.topTracks)? tp.topTracks: [];
    const combinedTop = Array.isArray(tc?.topTracks)? tc.topTracks: [];
    const chosenTop = profileTop.length? profileTop: combinedTop;
    if(chosenTop.length) setTracks(chosenTop.slice(0,20));
    // Prefer unified recentCombined (has sources), fallback to profile recentTracks if absent
    if (Array.isArray(tc?.recentCombined) && tc.recentCombined.length) {
      const out = tc.recentCombined.slice(0,20).map(t=> ({
        id: t.id||t.uri||'',
        name: t.name||t.track||t.title||'unknown',
        artist: t.artist||t.artists?.[0]?.name||t.artistName||'',
        when: t.when||t.playedAt||t.played_at||null,
        source: (t.source||'').toLowerCase() || 'spotify'
      }));
      setRecent(out);
    } else if(Array.isArray(tp?.recentTracks)){
      const seen=new Set(); const out=[];
      for(const t of tp.recentTracks){
        const name=(t.name||t.track||t.title||'').trim();
        const artist=(t.artist||t.artists?.[0]?.name||'').trim();
        const id=t.id||t.uri||'';
        const key = id? `id:${id}` : `na:${name.toLowerCase()}|${artist.toLowerCase()}`;
        if(!name) continue; // skip empties
        if(seen.has(key)) continue; seen.add(key);
        out.push({ id, name, artist, when: t.playedAt||t.played_at||null, source:'spotify' });
        if(out.length>=20) break;
      }
      setRecent(out);
    }
  } catch(e){ if(!dead) setError(e.message);} finally { if(!dead) setLoading(false);} })(); return ()=>{dead=true}; },[]);
  const moveItem=(arr,i,dir)=>{ const j=i+dir; if(j<0||j>=arr.length) return arr; const copy=[...arr]; const t=copy[i]; copy[i]=copy[j]; copy[j]=t; return copy; };
  const onDragStart = (type, idx)=> setDrag({ type, idx });
  const onDragOver = (e)=> e.preventDefault();
  const onDrop = (type, idx)=>{ if(!drag || drag.type!==type) return; const apply=(list,setter)=>{ const from=drag.idx, to=idx; const copy=[...list]; const [item]=copy.splice(from,1); copy.splice(to,0,moved); setter(copy); }; if(type==='artists'){ const from=drag.idx, to=idx; const copy=[...artists]; const [moved]=copy.splice(from,1); copy.splice(to,0,moved); setArtists(copy);} if(type==='tracks'){ const from=drag.idx, to=idx; const copy=[...tracks]; const [moved]=copy.splice(from,1); copy.splice(to,0,moved); setTracks(copy);} if(type==='recent'){ const from=drag.idx, to=idx; const copy=[...recent]; const [moved]=copy.splice(from,1); copy.splice(to,0,moved); setRecent(copy);} setDrag(null); };
  const saveReorderArtists= async()=>{ try{ setSaving(true); const payload={ artists: artists.map(a=> a.name) }; await fetch('/api/user/reorder-artists',{ method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify(payload)}); setReorderA(false);} finally { setSaving(false);} };
  const saveReorderTracks= async()=>{ try{ setSaving(true); const top10 = tracks.slice(0,10).map(t=> ({ id: t.id, name: t.name, artist: t.artist })); const rec10 = recent.slice(0,10).map(t=> ({ id: t.id, name: t.name, artist: t.artist })); await fetch('/api/user/reorder-tracks',{ method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ tracks: top10, recent: rec10 })}); setReorderT(false);} finally { setSaving(false);} };
  const included = {
    spotify: (typeof prefs?.spotify==='boolean'? prefs.spotify : !!prefs?.spotify?.include) !== false,
    youtube: (typeof prefs?.youtube==='boolean'? prefs.youtube : !!prefs?.youtube?.include) === true
  };
  const counts = {
    spotify: (ds?.spotify?.tracksAnalyzed||ds?.spotify?.trackCount||0),
    youtube: (ds?.youtube?.tracksAnalyzed||ds?.youtube?.trackCount||0)
  };
  const SourceIcon = ({k, className=''})=> (
    <span className={"inline-block align-middle rounded-sm w-3 h-3 mr-1 " + className} style={{background: k==='spotify'? '#1DB954' : k==='youtube'? '#FF0000' : k==='apple'? '#FA2450' : k==='soundcloud'? '#ff5500' : '#888'}} title={k} />
  );
  return <div className="space-y-6">
    <h2 className="text-lg font-bold" style={{color:'#00FFFF'}}>Artists & Tracks</h2>
    <div className="text-[11px] opacity-70">Sources: {included.spotify? <><SourceIcon k="spotify" />Spotify {counts.spotify||0}</> : <>Spotify off</> } • {included.youtube? <><SourceIcon k="youtube" />YouTube {counts.youtube||0}</> : <>YouTube off</>} • <SourceIcon k="apple" />Apple Music (soon) • <SourceIcon k="soundcloud" />SoundCloud (soon)</div>
    {loading && <Card><CardContent className="text-xs opacity-60">Loading artists & tracks…</CardContent></Card>}
    {error && <Card><CardContent className="text-xs text-red-400">Failed: {error}</CardContent></Card>}
    {!loading && !error && <>
  <Card><CardContent className="space-y-3"><div className="flex items-center justify-between"><h3 className="font-semibold text-sm">Top Artists</h3><div className="flex items-center gap-2"><button onClick={()=> setReorderA(v=>!v)} className="text-[10px] px-2 py-0.5 rounded bg-white/10 hover:bg-white/20">{reorderA?'Done':'Reorder'}</button><span className="text-[10px] opacity-60">{included.spotify? `Showing ${artists.length}`:'Spotify excluded'}</span></div></div>{included.spotify? <div className="grid sm:grid-cols-2 gap-2">{artists.map((a,idx)=> { const sp=(a?.trackCounts?.spotify||0); const yt=(a?.trackCounts?.youtube||0); const tot=sp+yt; const tip = tot? `Spotify ${sp} • YouTube ${yt}`:'No track counts yet'; return (<div key={a.name} draggable={reorderA} onDragStart={()=> onDragStart('artists', idx)} onDragOver={onDragOver} onDrop={()=> onDrop('artists', idx)} className="flex items-center justify-between text-xs bg-white/5 rounded px-2 py-1" title={tip}><span className="flex items-center gap-2 w-8 justify-center text-[10px] opacity-60">#{idx+1}</span><span className="capitalize flex-1 truncate">{a.name}</span><span className="tabular-nums text-pink-300 mr-2">{tot||0}</span></div>); })}</div> : <div className="text-[11px] opacity-60">Turn on Spotify in Connected Services to show artists.</div>}{reorderA && included.spotify && <div className="flex justify-end"><button disabled={saving} onClick={saveReorderArtists} className="text-[10px] px-3 py-1 rounded bg-[#123] border border-cyan-600/40">{saving?'Saving…':'Save Order (All)'}</button></div>}</CardContent></Card>

      <div className="grid md:grid-cols-2 gap-4">
  <Card><CardContent className="space-y-3"><div className="flex items-center justify-between"><h3 className="font-semibold text-sm">Top Tracks</h3><div className="flex items-center gap-2"><button onClick={()=> setReorderT(v=>!v)} className="text-[10px] px-2 py-0.5 rounded bg-white/10 hover:bg-white/20">{reorderT?'Done':'Reorder'}</button><span className="text-[10px] opacity-60">{included.spotify? (tracks.length||'—') : 'Spotify excluded'}</span></div></div><div className="space-y-1 max-h-64 overflow-auto text-[11px]">{included.spotify? (tracks.length? tracks.map((t,idx)=> <div key={t.id||t.uri||t.name} draggable={reorderT && idx<10} onDragStart={()=> onDragStart('tracks', idx)} onDragOver={onDragOver} onDrop={()=> onDrop('tracks', idx)} className="flex justify-between gap-3 items-center"><span className="truncate flex items-center"><SourceIcon k="spotify" /><span className="truncate">{t.name||t.track||'unknown'}</span></span><span className="opacity-60 truncate max-w-[120px] text-right flex-1">{t.artist||t.artists?.[0]?.name||''}</span></div>): <div className="opacity-60">No track data — connect Spotify on Settings to populate.</div>) : <div className="opacity-60">Turn on Spotify in Connected Services to show tracks.</div>}</div><div className="text-[10px] opacity-60 mt-1"><SourceIcon k="spotify" />Spotify • <SourceIcon k="youtube" />YouTube • <SourceIcon k="apple" />Apple • <SourceIcon k="soundcloud" />SoundCloud</div></CardContent></Card>
  <Card><CardContent className="space-y-3"><div className="flex items-center justify-between"><h3 className="font-semibold text-sm">Recently Liked</h3><span className="text-[10px] opacity-60">{recent.length || '—'}</span></div><div className="space-y-1 max-h-64 overflow-auto text-[11px]">{recent.length? recent.map((t,idx)=> <div key={(t.when||'')+ (t.id||t.name)} draggable={reorderT && idx<10} onDragStart={()=> onDragStart('recent', idx)} onDragOver={onDragOver} onDrop={()=> onDrop('recent', idx)} className="flex justify-between gap-3 items-center"><span className="truncate flex items-center"><SourceIcon k={(t.source||'spotify')} /><span className="truncate">{t.name||'unknown'}</span></span><span className="opacity-40">{t.when? new Date(t.when).toLocaleDateString(): ''}</span></div>) : <div className="opacity-40">No items yet</div>}</div><div className="text-[10px] opacity-60 mt-1"><SourceIcon k="spotify" />Spotify • <SourceIcon k="youtube" />YouTube • <SourceIcon k="apple" />Apple • <SourceIcon k="soundcloud" />SoundCloud</div><div className="text-[10px] opacity-50">Tip: Spotify shows recent plays while YouTube shows likes/playlist adds; dates reflect each provider’s timestamp.</div></CardContent></Card>
      </div>
      {reorderT && <div className="flex justify-end mt-2"><button disabled={saving} onClick={saveReorderTracks} className="text-[10px] px-3 py-1 rounded bg-[#123] border border-cyan-600/40">{saving?'Saving…':'Save Order (Top 10)'}</button></div>}
      
    </>}
  </div>;
}

function BreakdownSection({ title, open, onToggle, children }){
  return <Card><CardContent className="space-y-3">
    <div className="flex items-center justify-between"><h3 className="font-semibold text-sm">{title}</h3><button onClick={onToggle} className="text-[10px] px-2 py-1 rounded bg-white/10 hover:bg-white/20 border border-white/10">{open?'Hide':'Show'}</button></div>
    {open && children}
  </CardContent></Card>;
}

function pct(x){ return Math.round((x||0)*100); }

function ContributionChips({ g }){
  const chips=[]; if(g.base) chips.push(['Base',pct(g.base),'bg-white/10']); if(g.weekly) chips.push(['Wk', (g.weekly>0? '+' : '')+pct(g.weekly),'bg-cyan-500/20']); if(g.manual) chips.push(['Man', (g.manual>0? '+' : '')+pct(g.manual),'bg-fuchsia-500/20']); if(g.interest) chips.push(['Int', (g.interest>0? '+' : '')+pct(g.interest),'bg-emerald-500/20']); if(g.override!=null) chips.push(['Ovr', pct(g.override),'bg-yellow-500/30']);
  return <div className="flex flex-wrap gap-1">{chips.map(([l,v,c])=> <span key={l} className={`text-[9px] px-1 py-0.5 rounded ${c}`}>{l} {v}%</span>)}</div>;
}

function GenreCombinedRow({ g, interactive, onAdjust }){
  const finalPct=pct(g.final); const weightPct=pct(g.weight); const manualPct=pct(g.manual);
  return <div className="space-y-1" title={`Final ${finalPct}% (norm weight ${weightPct}%)`}>
    <div className="flex justify-between text-xs font-semibold"><span className="flex items-center gap-2 capitalize">{g.name}<ContributionChips g={g} /></span><span className="text-pink-300 tabular-nums">{finalPct}%</span></div>
    <div className="relative h-6">
      <div className="absolute inset-0 bg-white/5 rounded" />
      <div className="absolute inset-y-0 bg-white/15 rounded" style={{width: pct(g.base)+'%'}} />
      {g.manual!==0 && <div className={g.manual>0? 'absolute inset-y-0 bg-fuchsia-500/30':'absolute inset-y-0 bg-red-500/30'} style={{left: pct(g.base)+'%', width: Math.abs(manualPct)+'%'}} />}
      <div className="absolute inset-y-0 bg-pink-500/50 rounded" style={{width: finalPct+'%'}} />
      {interactive && <input type="range" min={-50} max={50} step={1} defaultValue={manualPct} onChange={e=> onAdjust(g.name, e.target.value)} className="absolute w-full h-6 opacity-0 cursor-ew-resize" />}
    </div>
    <div className="flex justify-between text-[9px] opacity-60"><span>Manual {(manualPct>=0? '+'+manualPct: manualPct)}%</span><span>Norm {weightPct}%</span></div>
  </div>;
}

function ArtistCombinedRow({ a }){
  return <div className="space-y-1" title={`Final ${pct(a.final)}%`}>
    <div className="flex justify-between text-xs font-semibold"><span className="capitalize flex items-center gap-2">{a.name}<ContributionChips g={a} /></span><span className="text-pink-300 tabular-nums">{pct(a.final)}%</span></div>
    <div className="relative h-4"><div className="absolute inset-0 bg-white/5 rounded" /><div className="absolute inset-y-0 bg-white/15 rounded" style={{width: pct(a.base)+'%'}} /><div className="absolute inset-y-0 bg-pink-500/50 rounded" style={{width: pct(a.final)+'%'}} /></div>
  </div>;
}

function SoundRow({ kname, v }){
  return <div className="space-y-1 p-2 bg-white/5 rounded" title={`Final ${pct(v.final)}%`}>
    <div className="flex justify-between text-xs font-semibold capitalize"><span>{kname}</span><span className="text-pink-300 tabular-nums">{pct(v.final)}%</span></div>
    <div className="relative h-3"><div className="absolute inset-0 bg-white/10 rounded" /><div className="absolute inset-y-0 bg-pink-500/60 rounded" style={{width: pct(v.final)+'%'}} /></div>
  </div>;
}
function AdjustmentBucket({ cfg, data, updateBucket }){ const entries=Object.entries(data?.[cfg.key]||{}); return <div className="space-y-2"><div className="flex items-center justify-between"><h4 className="font-semibold text-sm" style={{color:cfg.accent}}>{cfg.label}</h4><button className="text-[10px] opacity-60 hover:opacity-100" onClick={()=>{ entries.forEach(([k])=> updateBucket(cfg.key,k,null)); }}>clear</button></div>{entries.length===0 && <div className="text-[10px] opacity-50">None</div>}<div className="space-y-1">{entries.map(([k,v])=> <div key={k} className="flex items-center gap-2 text-xs"><span className="w-28 truncate" title={k}>{k}</span><input type="range" min={0} max={1} step={0.05} value={v} onChange={e=> updateBucket(cfg.key,k,Number(e.target.value))} className="flex-1" /><span className="w-8 text-right tabular-nums">{Math.round(v*100)}</span><button onClick={()=> updateBucket(cfg.key,k,null)} className="text-[10px] px-2 py-0.5 rounded bg-white/10 hover:bg-white/20">✕</button></div>)}</div><AddEntryForm bucket={cfg.key} onAdd={(name)=> updateBucket(cfg.key,name,1)} placeholder={cfg.label.includes('Genres')?'Add genre':'Add artist'} /></div>; }
function AddEntryForm({ bucket, onAdd, placeholder }){ const [val,setVal]=useState(''); return <form onSubmit={e=>{ e.preventDefault(); const k=val.trim().toLowerCase(); if(k){ onAdd(k); setVal(''); } }} className="flex items-center gap-2 mt-1"><input value={val} onChange={e=> setVal(e.target.value)} placeholder={placeholder} className="flex-1 bg-black/20 dark:bg-white/10 rounded px-2 py-1 text-xs outline-none" /><button type="submit" className="text-[10px] px-2 py-1 rounded bg-white/10 hover:bg-white/20">Add</button></form>; }

// ---------- Provenance Deep Dive ----------
function ProvenanceDeepDive(){
  const [loading,setLoading]=useState(true); const [error,setError]=useState(null); const [taste,setTaste]=useState(null); const [manual,setManual]=useState(null);
  useEffect(()=>{ let dead=false; (async()=>{ try{ const [t,m]=await Promise.all([
    fetch('/api/user/taste-profile').then(r=> r.ok?r.json():null),
    fetch('/api/user/manual-adjustments').then(r=> r.ok?r.json():null)
  ]); if(dead) return; setTaste(t); setManual(m); } catch(e){ if(!dead) setError(e.message);} finally { if(!dead) setLoading(false);} })(); return ()=>{dead=true}; },[]);
  if(loading) return <div className="text-[10px] opacity-60">Loading taste…</div>;
  if(error) return <div className="text-[10px] text-red-400">{error}</div>;
  if(!taste) return <div className="text-[10px] opacity-60">No taste data.</div>;
  const genrePrefs = (taste.genrePreferences||[]).slice(0,25);
  const manualAdj = manual?.manual_adjustments||{};
  return <div className="space-y-3 text-xs">
    <div className="font-semibold">Music Profile Deep Dive</div>
    <div className="grid md:grid-cols-2 gap-3">
      <div className="space-y-1">
        <div className="text-[10px] uppercase opacity-60">Top Genres (weighted)</div>
        <ul className="space-y-0.5 max-h-48 overflow-auto pr-1">{genrePrefs.map(g=> <li key={g.name} className="flex justify-between"><span>{g.name}</span><span className="opacity-70">{Math.round((g.weight||0)*100)}%</span></li>)}</ul>
      </div>
      <div className="space-y-2">
        <div className="text-[10px] uppercase opacity-60">Manual Boosts</div>
        {Object.entries(manualAdj.boosted_genres||{}).length===0 && Object.entries(manualAdj.boosted_artists||{}).length===0 && <div className="opacity-50">None</div>}
        {Object.entries(manualAdj.boosted_genres||{}).map(([k,v])=> <div key={k} className="flex justify-between"><span>{k}</span><span className="text-cyan-300">+{Math.round(v*100)}%</span></div>)}
        {Object.entries(manualAdj.boosted_artists||{}).map(([k,v])=> <div key={k} className="flex justify-between"><span>{k}</span><span className="text-cyan-300">+{Math.round(v*100)}%</span></div>)}
      </div>
    </div>
    <div className="grid md:grid-cols-2 gap-3">
      <div>
        <div className="text-[10px] uppercase opacity-60 mb-1">Characteristics</div>
        <ul className="space-y-0.5">{Object.entries(taste.soundCharacteristics||{}).filter(([k,v])=> typeof v==='number').map(([k,v])=> <li key={k} className="flex justify-between"><span>{k}</span><span>{Math.round((v<=1?v*100:v))}%</span></li>)}</ul>
      </div>
      <div>
        <div className="text-[10px] uppercase opacity-60 mb-1">Data Sources</div>
        <ul className="space-y-0.5 max-h-40 overflow-auto pr-1">{Object.entries(taste.dataSources||{}).map(([k,meta])=> <li key={k} className="flex justify-between"><span>{k}</span><span className={meta.isRealData? 'text-green-400':'text-yellow-300'}>{meta.isRealData? 'real':'demo'}</span></li>)}</ul>
      </div>
    </div>
  </div>;
}

// ---------- Add Event Modal ----------
function AddEventModal({ onClose, onSubmitted }){
  const [step,setStep]=useState(0);
  const [link,setLink]=useState('');
  const [loading,setLoading]=useState(false);
  const [error,setError]=useState(null);
  const [meta,setMeta]=useState(null);
  const [form,setForm]=useState({ title:'', date:'', venueName:'', city:'', ticketUrl:'', artists:'', genres:'' });
  const [submitted,setSubmitted]=useState(false);
  const validate=()=> link.startsWith('http://') || link.startsWith('https://');
  const scrape= async()=>{ if(!validate()) return setError('Enter a valid URL'); setError(null); setLoading(true); try{ const r=await fetch('/api/events/validate-link?url='+encodeURIComponent(link)); if(r.ok){ const j=await r.json(); setMeta(j); setForm(f=>({ ...f, title:j?.title||f.title, ticketUrl: link })); setStep(1);} else setError('Validation failed'); } catch(e){ setError(e.message);} finally { setLoading(false);} };
  const submit= async()=>{ setError(null); setLoading(true); try{ const payload={ ...form, artists: form.artists.split(',').map(s=>s.trim()).filter(Boolean), genres: form.genres.split(',').map(s=>s.trim().toLowerCase()).filter(Boolean) }; const r=await fetch('/api/events/submit',{method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(payload)}); if(r.ok){ setSubmitted(true); setTimeout(()=>{ onSubmitted(); },600); } else { const j=await r.json().catch(()=>({})); setError(j.error||'Submit failed'); } } catch(e){ setError(e.message);} finally { setLoading(false);} };
  return <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur">
    <div className="w-full max-w-lg bg-[#0f1624] border border-white/10 rounded-2xl p-6 space-y-4 relative">
      <button onClick={onClose} className="absolute top-2 right-2 text-xs opacity-60 hover:opacity-100">✕</button>
      {step===0 && <div className="space-y-4">
        <h3 className="text-lg font-semibold">Submit an Event</h3>
        <p className="text-xs opacity-70">Paste a ticket or official event link. We’ll validate & prefill details.</p>
        <Input value={link} onChange={e=> setLink(e.target.value)} placeholder="https://..." />
        {error && <div className="text-xs text-red-400">{error}</div>}
        <div className="flex justify-end gap-2"><Button variant="outline" onClick={onClose} className="rounded-full px-4 py-1 text-xs">Cancel</Button><Button disabled={loading} onClick={scrape} className="rounded-full px-4 py-1 text-xs">{loading?'Checking…':'Validate'}</Button></div>
      </div>}
      {step===1 && <div className="space-y-4">
        <h3 className="text-lg font-semibold">Event Details</h3>
        <div className="grid gap-2 text-xs">
          <Input placeholder="Title" value={form.title} onChange={e=> setForm(f=>({...f,title:e.target.value}))} />
          <Input placeholder="Date (YYYY-MM-DD)" value={form.date} onChange={e=> setForm(f=>({...f,date:e.target.value}))} />
            <Input placeholder="Venue Name" value={form.venueName} onChange={e=> setForm(f=>({...f,venueName:e.target.value}))} />
          <Input placeholder="City" value={form.city} onChange={e=> setForm(f=>({...f,city:e.target.value}))} />
          <Input placeholder="Artists (comma separated)" value={form.artists} onChange={e=> setForm(f=>({...f,artists:e.target.value}))} />
          <Input placeholder="Genres (comma separated)" value={form.genres} onChange={e=> setForm(f=>({...f,genres:e.target.value}))} />
        </div>
        {error && <div className="text-xs text-red-400">{error}</div>}
  <div className="flex justify-between items-center"><Button variant="outline" onClick={()=> setStep(0)} className="rounded-full px-4 py-1 text-xs" disabled={submitted}>Back</Button><div className="flex gap-2"><Button variant="outline" onClick={onClose} className="rounded-full px-4 py-1 text-xs" disabled={submitted}>Cancel</Button><Button disabled={loading||submitted} onClick={submit} className="rounded-full px-4 py-1 text-xs">{submitted? 'Saved ✓': (loading?'Submitting…':'Submit')}</Button></div></div>
        {meta && <div className="text-[10px] opacity-50 font-mono overflow-auto max-h-24">{JSON.stringify(meta.details||meta,null,2)}</div>}
      </div>}
    </div>
  </div>;
}

// End of restored dashboard implementation

// Ensure default export (in case of future refactors keeping both pattern)
// (No-op re-export to satisfy any import variations)
export const DashboardPage = Dashboard;

// ---------- Admin EDMtrain Control Panel ----------
function AdminEDMControl({ edmUsage, edmToggle, loadingToggle, toggling, setToggling, refreshToggle, onFlip, onFetchLogs }){
  const effectiveEnabled = edmToggle?.enabled; // runtime doc value
  const envGate = edmToggle?.envEnabled; // true means env allows it
  const hardDisabled = effectiveEnabled===false || envGate===false ? true : false;
  const statusColor = (!envGate? 'bg-red-600/30 text-red-300': (effectiveEnabled? 'bg-emerald-600/30 text-emerald-300':'bg-yellow-600/30 text-yellow-300'));
  const statusLabel = !envGate? 'ENV OFF' : (effectiveEnabled? 'ENABLED':'DISABLED');
  const usageStr = edmUsage?.usage? `${edmUsage.usage.hourly.used}/${edmUsage.usage.hourly.limit}`: '—';
  return <div className="mt-4 p-4 rounded-xl bg-white/5 border border-white/10 space-y-3 text-[11px]">
    <div className="flex items-center justify-between flex-wrap gap-2">
      <div className="flex items-center gap-2 font-semibold">EDMtrain Ingestion Control <span className={"px-2 py-0.5 rounded text-[10px] font-mono "+statusColor}>{statusLabel}</span></div>
      <div className="flex items-center gap-2">
        <button disabled={toggling||loadingToggle} onClick={()=> onFlip(!effectiveEnabled)} className="text-[10px] px-3 py-1 rounded-full font-semibold bg-gradient-to-r from-cyan-600 to-fuchsia-600 disabled:opacity-40">{toggling? 'Applying…': (effectiveEnabled? 'Disable Runtime':'Enable Runtime')}</button>
        <button disabled={loadingToggle} onClick={refreshToggle} className="text-[10px] px-2 py-1 rounded bg-white/10 hover:bg-white/20 disabled:opacity-40">Refresh</button>
        <button onClick={onFetchLogs} className="text-[10px] px-2 py-1 rounded bg-white/10 hover:bg-white/20">Logs</button>
      </div>
    </div>
    <div className="grid md:grid-cols-4 gap-3">
      <InfoBlock label="Runtime" value={statusLabel} note={!envGate? 'env gate blocking':'toggle doc'} />
      <InfoBlock label="Hourly Usage" value={usageStr} note={edmUsage?.usage? 'used/limit':'n/a'} />
      <InfoBlock label="Env Gate" value={envGate? 'true':'false'} note="process.env" />
      <InfoBlock label="UI Rev" value={DASHBOARD_UI_REV} note="dashboard" />
    </div>
    {edmToggle && <div className="font-mono text-[10px] opacity-70 overflow-x-auto max-h-32 bg-black/30 rounded p-2">{JSON.stringify(edmToggle,null,2)}</div>}
    <div className="text-[10px] opacity-60 leading-relaxed">Runtime toggle flips DB document consumed by worker loop mid-city. If immediate stop required, scale edmtrain dyno to 0 (hard kill). Env gate must also be true for runtime enable to have effect. UI rev increment each deploy to visually confirm active build.</div>
  </div>;
}
function InfoBlock({ label, value, note }){ return <div className="flex flex-col gap-1 bg-black/20 rounded p-2"><div className="text-[10px] uppercase opacity-50">{label}</div><div className="text-sm font-semibold leading-none">{value}</div>{note && <div className="text-[9px] opacity-40">{note}</div>}</div>; }

// Generic error boundary to prevent full app crash and reveal the error.
class ErrorBoundary extends React.Component{
  constructor(props){ super(props); this.state={ hasError:false, error:null }; }
  static getDerivedStateFromError(error){ return { hasError:true, error }; }
  componentDidCatch(error, info){ try{ console.error('Dashboard error:', error, info); } catch{} }
  render(){ if(this.state.hasError){ return <div className="p-4 rounded-xl bg-red-500/10 border border-red-500/30 text-sm">
    <div className="font-semibold mb-1">We hit a snag rendering the dashboard.</div>
    <div className="opacity-80 text-[11px]">Try reloading. If this persists, please report the steps. {String(this.state.error)}</div>
  </div>; } return this.props.children; }
}
