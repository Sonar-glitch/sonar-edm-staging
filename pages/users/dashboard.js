import React, { useState, useEffect, useContext, useMemo } from 'react';
import { useSession } from 'next-auth/react';
import { useRouter } from 'next/router';
import { pickBestTicketLink } from '../../utils/tickets';
import { useTheme } from '../../contexts/ThemeContext';

// Explicit UI revision identifier to verify deployment version.
export const DASHBOARD_UI_REV = 'dash-rev-2025-10-07b';

// ---------- Utility / Primitives ----------
const cn = (...xs) => xs.filter(Boolean).join(' ');

const Card = ({ className='', children }) => <div className={cn('rounded-2xl card-surface tiko-surface', className)}>{children}</div>;
const CardContent = ({ className='', children }) => <div className={cn('p-4', className)}>{children}</div>;
const Badge = ({ className='', children }) => <span className={cn('inline-flex items-center gap-1 text-xs font-medium px-2 py-1 rounded-md border border-gray-200 dark:border-[rgba(255,255,255,0.12)]', className)}>{children}</span>;
const Button = ({ className='', variant, children, ...props }) => (
  <button className={cn('inline-flex items-center justify-center rounded-md border px-3 py-2 text-sm font-medium transition-colors', variant==='outline' ? 'bg-transparent border-gray-300 dark:border-[rgba(255,255,255,0.16)] text-inherit' : 'bg-[#111827] text-white border-[#111827] hover:opacity-90', className)} {...props}>{children}</button>
);
const Input = ({ className='', ...props }) => <input className={cn('border rounded-md px-3 py-2 w-full border-gray-300 dark:border-[rgba(255,255,255,0.16)] bg-white dark:bg-[#131322] text-inherit', className)} {...props} />;

// ---------- Tabs (minimal) ----------
const TabsContext = React.createContext(null);
function Tabs({ defaultValue, children }) { const [value,setValue]=useState(defaultValue); return <TabsContext.Provider value={{value,setValue}}>{children}</TabsContext.Provider>; }
function TabsList({ className='', children }) { return <div className={cn('flex w-full gap-2', className)}>{children}</div>; }
function TabsTrigger({ value, className='', children, ...props }) { const ctx=useContext(TabsContext); const active=ctx?.value===value; return <button onClick={()=>ctx?.setValue(value)} data-state={active?'active':'inactive'} className={cn('px-3 py-2 rounded-md border text-sm', active? 'bg-[rgba(0,255,255,0.12)] border-[rgba(0,255,255,0.25)] text-[#00FFFF]' : 'bg-transparent border-gray-300 dark:border-[rgba(255,255,255,0.16)]', className)} {...props}>{children}</button>; }
function TabsContent({ value, className='', children }) { const ctx=useContext(TabsContext); if(ctx?.value!==value) return null; return <div className={className}>{children}</div>; }

// ---------- Icons (placeholder squares) ----------
const makeIcon = (label) => ({ size=16, className='' }) => <span aria-label={label} className={cn('inline-block align-middle', className)} style={{ width:size, height:size, background:'currentColor', borderRadius:3 }} />;
const Music = makeIcon('Music');
const Users = makeIcon('Users');
const Headphones = makeIcon('Headphones');
const MapPin = makeIcon('MapPin');
const CaretDown = makeIcon('CaretDown');
const CaretRight = makeIcon('CaretRight');

// ---------- Misc Hooks ----------
function useKV(key, initialValue) {
  const [val,setVal]=useState(()=>{ if (typeof window==='undefined') return initialValue; try { const raw=localStorage.getItem(key); return raw!=null? JSON.parse(raw): initialValue; } catch { return initialValue; } });
  useEffect(()=>{ if(typeof window==='undefined') return; try { localStorage.setItem(key, JSON.stringify(val)); } catch {} },[key,val]);
  return [val,setVal];
}

const HoloMiniLogo = ({ size=24, className='' }) => <div className={cn('rounded-xl shadow-md flex items-center justify-center select-none', className)} style={{ width:size, height:size, background:'radial-gradient(100% 100% at 30% 30%, rgba(0,255,255,0.95) 0%, rgba(139,92,246,0.8) 55%, rgba(255,0,204,0.85) 100%)', boxShadow:'0 6px 22px rgba(0,0,0,0.35), inset 0 0 18px rgba(0,255,255,0.25)' }} aria-hidden><span style={{ fontSize:size*0.5, color:'#0B0B12', fontWeight:800, lineHeight:1 }}>♪</span></div>;

// ---------- Dashboard Page ----------
export default function DashboardPage(){
  const { status } = useSession();
  const router = useRouter();
  useEffect(()=>{ if (status==='unauthenticated') router.replace('/login'); },[status,router]);
  const { theme } = useTheme();
  // add modal state
  const [showAddModal,setShowAddModal]=useState(false);
  // Hardened admin flag (server authoritative)
  const [isAdmin,setIsAdmin]=useState(false);
  useEffect(()=>{ if(status!=='authenticated') return; let dead=false; (async()=>{ try{ const r=await fetch('/api/admin/status'); if(!r.ok) return; const j=await r.json(); if(!dead) setIsAdmin(!!j.isAdmin); } catch{/*silent*/} })(); return ()=>{dead=true}; },[status]);

  // Persistent state
  const [currentLocation] = useKV('user-location','Toronto, ON');
  const [musicProfile] = useKV('music-profile',{ topGenres:[], streamingServices:[] });

  // Events state
  const [events,setEvents]=useState([]);
  const [loadingEvents,setLoadingEvents]=useState(false);
  const [eventsError,setEventsError]=useState(null);
  const [adaptiveEnabled] = useState(true);
  const [localMode,setLocalMode]=useState(false);
  const [geo,setGeo]=useState(null);
  const [savedIds,setSavedIds]=useState(new Set());
  const [savingInterest,setSavingInterest]=useState(null);
  // reload flag after new event submission
  const [reloadEvents,setReloadEvents]=useState(0);

  const [searchQuery,setSearchQuery]=useState('');
  const [activeFilters,setActiveFilters]=useKV('dash-activeFilters',['all']);
  const [expandedSections,setExpandedSections]=useKV('dash-expandedSections',{ must:true, weekend:true, upcoming:false });
  const [openBreakdowns,setOpenBreakdowns]=useState(new Set());
  const toggleBreakdown=(id)=> setOpenBreakdowns(prev=>{ const n=new Set(prev); n.has(id)? n.delete(id): n.add(id); return n; });

  // Build info & EDM usage (lightweight)
  const [buildInfo,setBuildInfo]=useState(null);
  const [buildError,setBuildError]=useState(null);
  const [edmUsage,setEdmUsage]=useState(null);
  const [edmLogs,setEdmLogs]=useState(null); // recent edmtrain fetch logs for admins
  const [loadingEdmLogs,setLoadingEdmLogs]=useState(false);

  // --- Fetch events ---
  useEffect(()=>{ if(status!=='authenticated') return; let dead=false; (async()=>{ try { setLoadingEvents(true); setEventsError(null); let url=`/api/events/recommendations?limit=50${adaptiveEnabled?'&adaptive=1':''}`; if(localMode && geo?.lat!=null && geo?.lon!=null) url+=`&lat=${geo.lat}&lon=${geo.lon}`; const r=await fetch(url); if(!r.ok) throw new Error('events '+r.status); const j=await r.json(); const now=Date.now(); const parsed=(j.events||[]).map(e=>{ const d=new Date(e.date || Date.now()); return { id:e.id, artist:e.name||e.title||'Unknown', artists:Array.isArray(e.artists)? e.artists.map(a=> a?.name||a).filter(Boolean): [e.name||e.title].filter(Boolean), date:d.toLocaleDateString(undefined,{month:'short',day:'numeric'}), dateISO:d.toISOString(), time:d.toLocaleTimeString(undefined,{hour:'2-digit',minute:'2-digit'}), venue:e.venue, genres:e.genres||[e.primaryGenre||'Electronic'], price: typeof e.price==='number'? `$${e.price}`: (e.price||'TBA'), vibe:e.vibe||'high-energy', eventType:e.eventType||'dj set', venueType:e.venueType||'club', adaptiveScore:e.adaptiveScore, adaptiveMeta:e.adaptiveMeta, daysAway: Math.floor((d.getTime()-now)/(1000*60*60*24)), provider:e.provider||e.sourceProvider }; }); if(!dead) setEvents(parsed); } catch(e){ if(!dead) setEventsError(e.message);} finally { if(!dead) setLoadingEvents(false);} })(); return ()=>{dead=true}; },[status,adaptiveEnabled,localMode,geo?.lat,geo?.lon,reloadEvents]);

  // Geolocation attempt
  useEffect(()=>{ if(status!=='authenticated') return; if(geo) return; if(!navigator.geolocation) return; navigator.geolocation.getCurrentPosition(p=> setGeo({lat:+p.coords.latitude.toFixed(4), lon:+p.coords.longitude.toFixed(4)}),()=>{}, {timeout:4000}); },[status,geo]);

  // Saved favourites
  useEffect(()=>{ if(status!=='authenticated') return; let dead=false; (async()=>{ try{ const r=await fetch('/api/user/favourites'); if(!r.ok) return; const j=await r.json(); const ids = Array.isArray(j.favourites)? j.favourites.map(f=> String(f.eventId||f._id)).filter(Boolean): []; if(!dead) setSavedIds(new Set(ids)); } catch{} })(); return ()=>{dead=true}; },[status]);

  // Build info & EDM usage
  useEffect(()=>{ if(status!=='authenticated') return; let dead=false; (async()=>{ try{ const r=await fetch('/api/build-info'); if(r.ok){ const j=await r.json(); if(!dead) setBuildInfo(j);} else if(!dead) setBuildError('build-info '+r.status); } catch(e){ if(!dead) setBuildError(e.message);} })(); return ()=>{dead=true}; },[status]);
  useEffect(()=>{ if(status!=='authenticated') return; let dead=false; (async()=>{ try{ const r=await fetch('/api/admin/edmtrain-usage'); if(!r.ok){ if(r.status!==403) throw new Error('edm '+r.status); return; } const j=await r.json(); if(!dead) setEdmUsage(j);} catch(e){ /* ignore for non-admin */ } })(); return ()=>{dead=true}; },[status]);

  const toggleFilter=(f)=>{ if(f==='all') return setActiveFilters(['all']); setActiveFilters(prev=>{ const base=prev.filter(x=> x!=='all'); if(base.includes(f)){ const next=base.filter(x=> x!==f); return next.length? next:['all']; } return [...base,f]; }); };

  // Filtering
  // Match score minimum slider (default 50)
  const [minMatchScore,setMinMatchScore]=useKV('dash-minMatchScore',50);
  // Must See Top X% selector (default 15%)
  const [mustSeeTopPercent,setMustSeeTopPercent]=useKV('dash-mustSeeTopPercent',15);
  // Debug panel visibility
  const [showDebug,setShowDebug]=useKV('dash-showDebug',false);

  const filteredEvents = events.filter(ev=>{ const q=searchQuery.toLowerCase(); const matches=(ev.artist||'').toLowerCase().includes(q) || (ev.venue||'').toLowerCase().includes(q); if(!matches) return false; if((ev.adaptiveScore||0) < (minMatchScore||0)) return false; if(activeFilters.includes('all')) return true; return activeFilters.some(f=>{ switch(f){ case 'favourites': return savedIds.has(String(ev.id)); case 'edm-only': return (ev.genres||[]).some(g=> /edm|electronic/i.test(g)); default: return true; } }); });

  // Grouping via Top X% approach instead of percentile threshold
  const sorted=[...filteredEvents].sort((a,b)=>(b.adaptiveScore||0)-(a.adaptiveScore||0));
  const topCount = Math.max(1, Math.round(sorted.length * (mustSeeTopPercent/100))); // at least one if events exist
  const must = sorted.slice(0, topCount);
  const rest = sorted.slice(topCount);
  const mustSeeThreshold = must.length? (must[must.length-1].adaptiveScore||0): null; // lowest score in must
  const now=new Date(); const dow=now.getDay(); const friOffset=(5-dow+7)%7; const friday=new Date(now.getFullYear(),now.getMonth(),now.getDate()+friOffset); const sunday=new Date(friday.getFullYear(),friday.getMonth(),friday.getDate()+2,23,59,59);
  const weekend = rest.filter(e=>{ try{ const d=new Date(e.dateISO); return d>=friday && d<=sunday; } catch { return false; } });
  const upcoming = rest.filter(e=> !weekend.includes(e));
  const [groupVisible,setGroupVisible]=useKV('dash-groupVisible',{ must:5, weekend:5, upcoming:5 });
  const incGroup=(g,total)=> setGroupVisible(v=> ({...v, [g]: Math.min(total, v[g]+5)}));
  const slice=(g,arr)=> arr.slice(0, groupVisible[g]);

  const toggleInterest= async (evt)=>{ const id=String(evt.id); if(!id) return; setSavingInterest(id); const has=savedIds.has(id); const next=new Set(savedIds); try { if(has){ const r=await fetch(`/api/user/favourites?eventId=${encodeURIComponent(id)}`,{method:'DELETE'}); if(!r.ok) throw new Error('rm'); next.delete(id);} else { const r=await fetch('/api/user/favourites',{method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({eventId:id})}); if(!r.ok) throw new Error('add'); next.add(id);} setSavedIds(next); } catch { /* silent */ } finally { setSavingInterest(null);} };

  const openSection=(key)=> setExpandedSections(s=> ({...s, [key]: !s[key]}));
  // Taste profile hooks MUST be declared before any conditional return to preserve consistent hook order (fixes React error #310).
  const [tasteProfile,setTasteProfile]=useState(null);
  useEffect(()=>{ if(status!=='authenticated') return; let dead=false; (async()=>{ try{ const r=await fetch('/api/user/taste-profile'); if(r.ok){ const j=await r.json(); if(!dead) setTasteProfile(j);} } catch{/*silent*/} })(); return ()=>{dead=true}; },[status]);
  const userTopGenres = useMemo(()=>{ const raw=(tasteProfile?.topGenres||tasteProfile?.genres)||[]; return raw.map(g=> (g?.name||g)?.toString().toLowerCase()).filter(Boolean); },[tasteProfile]);
  const userTopArtists = useMemo(()=>{ const raw=(tasteProfile?.topArtists||tasteProfile?.artists)||[]; return raw.map(a=> (a?.name||a?.artist||a)?.toString().toLowerCase()).filter(Boolean); },[tasteProfile]);

  // KPI data useMemo was previously inline inside JSX (profile tab) AFTER the unauth early return,
  // causing a hook order change post-login (React error #310). We lift it here so it runs on every render.
  const kpiData = useMemo(()=>{
    const total=events.length;
    const providerCounts = events.reduce((acc,e)=>{ const p=e.provider||'unknown'; acc[p]=(acc[p]||0)+1; return acc; },{});
    const distinctProviders = Object.keys(providerCounts).length;
    const uniqueIds = new Set(events.map(e=> e.id)).size;
    const duplicates = total - uniqueIds;
    const ts = tasteProfile?.generated_at||tasteProfile?.updated_at||tasteProfile?.timestamp;
    let freshnessHours = null; if(ts){ const tMs=Date.parse(ts); if(!isNaN(tMs)) freshnessHours = Math.round((Date.now()-tMs)/(1000*60*60)); }
    const modelVersion = buildInfo?.scoringModelVersion || buildInfo?.modelVersion || (buildInfo?.commit? buildInfo.commit.slice(0,7): null);
    return { sourceCoverage:{ distinct:distinctProviders, total, providerCounts }, personalizationFreshnessHours:freshnessHours, dedupeQuality:{ unique:uniqueIds, total, duplicates }, modelVersion};
  },[events,tasteProfile,buildInfo]);

  // Stable auth gate AFTER hooks
  const isAuthed = status==='authenticated';
  if(!isAuthed){
    return <div className={cn('min-h-screen flex items-center justify-center text-sm', theme==='white'? 'bg-[var(--app-page-bg)] text-[var(--dm-text-primary)]':'bg-[var(--tiko-page-bg)] text-[var(--tiko-text-primary)]')} data-ui-rev={DASHBOARD_UI_REV}>
      <div className="flex flex-col items-center gap-3 opacity-80">
        <HoloMiniLogo size={40} />
        <div className="font-semibold">{status==='loading'? 'Restoring session…':'Redirecting to login…'}</div>
        <div className="text-[10px] tracking-wide uppercase" data-ui-rev={DASHBOARD_UI_REV}>UI {DASHBOARD_UI_REV}</div>
      </div>
    </div>;
  }
  const rootBg = theme==='white'? 'bg-[var(--app-page-bg)] text-[var(--dm-text-primary)]':'bg-[var(--tiko-page-bg)] text-[var(--tiko-text-primary)]';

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
              <h3 className="text-xl font-bold">{event.artist}</h3>
              {score!=null && <Badge className="bg-[#10353f] text-cyan-200 border-cyan-500/30 cursor-pointer" title="Adaptive score (click for breakdown)" onClick={()=> toggleBreakdown(event.id)}>{score}%</Badge>}
              {/* Manual adjustment badge removed to simplify card per spec */}
              {(genreOverlap!=null || artistOverlap!=null) && <Badge className="bg-[#1d2438] text-indigo-200 border-indigo-400/30" title="Taste overlap">Genres {genreOverlap??0}% • Artists {artistOverlap??0}%</Badge>}
            </div>
            <div className="opacity-80 font-medium">{event.date} • {event.time} • {event.venue}{provider && <span className="opacity-60"> • {provider}</span>}</div>
            <div className="flex items-center gap-2 flex-wrap">{(event.genres||[]).slice(0,2).map(g=> <Badge key={g} className="bg-orange-100 text-orange-700 border-0">{g}</Badge>)}</div>
            <div className="text-lg font-bold text-blue-600">{event.price==='TBA'? 'Free': event.price}</div>
            {/* Component mini-bars removed for lean card view */}
          </div>
          <div className="flex flex-col items-center">
            <div className="relative w-20 h-20 cursor-pointer" onClick={()=> toggleBreakdown(event.id)}>
              <svg width="80" height="80" className="-rotate-90">
                <circle cx="40" cy="40" r="32" stroke="rgba(255,255,255,0.08)" strokeWidth="6" fill="transparent" />
                <circle cx="40" cy="40" r="32" strokeWidth="6" fill="transparent" strokeDasharray={`${(score/100)*201.06} 201.06`} stroke={colorTier} className="transition-all" strokeLinecap="round" />
              </svg>
              <div className="absolute inset-0 flex items-center justify-center"><div className="text-xl font-bold">{score}%</div></div>
            </div>
          </div>
        </div>
        <div className="mt-4 flex gap-2">
          <Button size="sm" variant={interested? undefined:'outline'} disabled={savingInterest===String(event.id)} onClick={()=> toggleInterest(event)} className={cn('rounded-full px-5', interested && 'bg-pink-600 border-pink-600')}>{savingInterest===String(event.id)?'Saving…': (interested? 'Interested ✓':'Interested')}</Button>
          {ticketUrl && <Button size="sm" className="rounded-full px-5" onClick={()=> window.open(ticketUrl,'_blank')}>Tickets</Button>}
        </div>
        {open && meta && <EventBreakdown meta={meta} />}
      </CardContent>
    </Card>;
  };

  // Replace original return block (wrap with modal state)
  // removed legacy addEventModalOpen state (using showAddModal)

  return <div className={cn('min-h-screen transition-colors font-[var(--tiko-font-family)]', rootBg)} data-ui-rev={DASHBOARD_UI_REV}>
    <DashboardPageStyles />
    <Header currentLocation={currentLocation} />
    <div className="max-w-4xl mx-auto px-4 pt-2 pb-6 space-y-4">
      <Tabs defaultValue="events">
        <TabsList className="grid grid-cols-3 h-12">
          <TabsTrigger value="events" className="text-sm px-2 py-3"><Music size={18} /><span className="ml-2">Events</span></TabsTrigger>
          <TabsTrigger value="music-taste" className="text-sm px-2 py-3"><Headphones size={18} /><span className="ml-2">Music Taste</span></TabsTrigger>
          <TabsTrigger value="profile" className="text-sm px-2 py-3"><Users size={18} /><span className="ml-2">Profile</span></TabsTrigger>
        </TabsList>
        <TabsContent value="events" className="space-y-4 mt-4">
          <SearchBar query={searchQuery} setQuery={setSearchQuery} />
          <QuickAddCTA onOpen={()=> setShowAddModal(true)} />
          <FilterBar activeFilters={activeFilters} toggleFilter={toggleFilter} savedCount={savedIds.size} />
          <EventsHeader adaptiveEnabled={adaptiveEnabled} loading={loadingEvents} edmUsage={edmUsage} localMode={localMode} setLocalMode={setLocalMode} setGeo={setGeo} geo={geo}
            mustSeeThreshold={mustSeeThreshold} mustSeeTopPercent={mustSeeTopPercent} setMustSeeTopPercent={setMustSeeTopPercent}
            minMatchScore={minMatchScore} setMinMatchScore={setMinMatchScore}
            isAdmin={isAdmin} showDebug={showDebug} setShowDebug={setShowDebug}
            loadingLogs={loadingEdmLogs} onFetchLogs={async()=>{ try{ setLoadingEdmLogs(true); const r=await fetch('/api/admin/edmtrain-logs?limit=80'); if(r.ok){ const j=await r.json(); if(j.ok) setEdmLogs(j); } } finally { setLoadingEdmLogs(false);} }} />
          {edmLogs && <div className="text-[10px] font-mono bg-black/30 rounded p-2 max-h-60 overflow-auto space-y-1"><div className="opacity-60 mb-1">Recent EDMtrain Logs (latest first)</div>{(edmLogs.logs||[]).map(l=> <div key={l.ts+'-'+l.action}>{new Date(l.ts).toISOString()} {l.action} {l.source||''} {l.reason||''} {l.error? ('ERR='+l.error): ''}</div>)}{!edmLogs.logs?.length && <div className="opacity-50">No logs.</div>}</div>}
          {eventsError && <div className="text-red-400 text-sm">Failed to load events: {eventsError}</div>}
          <EventsSections must={must} weekend={weekend} upcoming={upcoming} expanded={expandedSections} openSection={openSection} slice={slice} incGroup={incGroup} groupVisible={groupVisible} EventCard={EventCard} />
          {(!loadingEvents && !eventsError && filteredEvents.length===0) && <NoEventsNotice onShowDebug={()=> setShowDebug(true)} />}
          {showDebug && <DebugPanel adaptive={adaptiveEnabled} />}
          {isAdmin && <BuildFooter buildInfo={buildInfo} buildError={buildError} />}
        </TabsContent>
        <TabsContent value="music-taste" className="space-y-4 mt-4"><MusicTastePanel /></TabsContent>
        <TabsContent value="profile" className="space-y-4 mt-4"><ProfilePanel theme={theme} openAddModal={()=> setShowAddModal(true)} isAdmin={isAdmin} /><KPIAndAccountActions kpiData={kpiData} /></TabsContent>
      </Tabs>
    </div>
  {showAddModal && <AddEventModal onClose={()=> setShowAddModal(false)} onSubmitted={()=>{ setShowAddModal(false); setReloadEvents(v=> v+1); }} />}
  </div>;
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
function EventsSections({ must, weekend, upcoming, expanded, openSection, slice, incGroup, groupVisible, EventCard }){
  const Section = ({ id, title, arr }) => arr.length? <div className="space-y-4">
    <div className="rounded-2xl p-4 cursor-pointer" onClick={()=> openSection(id)} style={{ background:'linear-gradient(90deg,var(--semantic-gradientFrom,rgba(59,130,246,0.08)), var(--semantic-gradientTo,rgba(6,182,212,0.08)))', border:'1px solid var(--semantic-surfaceBorder,rgba(255,255,255,0.08))' }}>
      <div className="flex items-center justify-between"><h3 className="text-xl font-bold">{title}</h3><div className="opacity-60">{expanded[id]? <CaretDown size={20} />: <CaretRight size={20} />}</div></div>
    </div>
    {expanded[id] && <div className="space-y-6">{slice(id,arr).map(e=> <EventCard key={e.id} event={e} />)}{groupVisible[id] < arr.length && <Button variant="outline" className="rounded-full px-4" onClick={()=> incGroup(id, arr.length)}>Show more ({arr.length - groupVisible[id]})</Button>}</div>}
  </div>: null;
  return <>
    <Section id="must" title="Must See" arr={must} />
    <Section id="weekend" title="This Weekend" arr={weekend} />
    <Section id="upcoming" title="Upcoming" arr={upcoming} />
  </>;
}

// ---------- Search / Filters / Headers ----------
function SearchBar({ query, setQuery }){ return <div className="relative"><Input placeholder="Search events, artists…" value={query} onChange={e=> setQuery(e.target.value)} className="pl-12" /><div className="absolute left-4 top-1/2 -translate-y-1/2 opacity-60"><Music size={18} /></div></div>; }
function QuickAddCTA({ onOpen }){ return <Card className="rounded-2xl"><CardContent className="py-2 px-3 flex items-center justify-between min-h-0"><div className="flex-1 text-sm"><span className="font-medium">Missing an event? </span><span className="opacity-75">Share the link.</span></div><Button className="rounded-full px-4 py-1 text-sm h-8" onClick={onOpen}>Add event</Button></CardContent></Card>; }
function FilterBar({ activeFilters, toggleFilter, savedCount }){
  const filters=['favourites','edm-only'];
  return <div className="flex gap-2 overflow-x-auto pb-2">{filters.map(f=>{ const label= f==='favourites'? `interested${savedCount? ' ('+savedCount+')':''}`: f.replace('-', ' '); return <Button key={f} variant={activeFilters.includes(f)? undefined:'outline'} onClick={()=> toggleFilter(f)} className="rounded-full px-4 capitalize">{label}</Button>; })}</div>;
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
function MusicTastePanel(){
  const [loading,setLoading]=useState(true); const [error,setError]=useState(null); const [taste,setTaste]=useState(null); const [manual,setManual]=useState(null);
  useEffect(()=>{ let dead=false; (async()=>{ try{ setLoading(true); setError(null); const tReq=fetch('/api/user/taste-profile').then(r=> r.ok?r.json():null); const mReq=fetch('/api/user/manual-adjustments').then(r=> r.ok?r.json():null); const [t,m]=await Promise.all([tReq,mReq]); if(dead) return; setTaste(t); setManual(m); } catch(e){ if(!dead) setError(e.message);} finally { if(!dead) setLoading(false);} })(); return ()=>{dead=true}; },[]);
  const arr = (v)=> Array.isArray(v)? v: v && typeof v==='object'? Object.values(v): [];
  const derivedGenres = (()=>{ if(Array.isArray(taste?.topGenres) && taste.topGenres.length) return taste.topGenres.map(g=> g.name||g.genre||g); if(Array.isArray(taste?.genrePreferences)) return [...taste.genrePreferences].sort((a,b)=> (b.weight||0)-(a.weight||0)).map(g=> g.name).slice(0,12); return []; })();
  const topGenres = derivedGenres.slice(0,12);
  const boostedArtists = Object.keys(manual?.manual_adjustments?.boosted_artists||{});
  const topArtists = (Array.isArray(taste?.topArtists) && taste.topArtists.length? taste.topArtists.map(a=> a.name||a.artist||a): boostedArtists).slice(0,10);
  let characteristics=[]; if(taste?.soundCharacteristics && typeof taste.soundCharacteristics==='object' && !Array.isArray(taste.soundCharacteristics)){ characteristics=Object.entries(taste.soundCharacteristics).map(([k,v])=> ({name:k, value:(v&&typeof v==='object')? (v.value??v.score??null): v})); } else { characteristics=arr(taste?.characteristics).map(c=> ({ name: c?.name||c?.metric||'metric', value: c?.value ?? c?.score ?? null })); }
  characteristics = characteristics.filter(c=>c.name && typeof c.value==='number').slice(0,8);
  const weekly = taste?.weeklyDeltas;
  return <div className="space-y-4">
    <h2 className="text-lg font-bold" style={{color:'#00FFFF'}}>Your Music Taste & Preferences</h2>
    {loading && <div className="grid gap-3">{Array.from({length:3}).map((_,i)=><Card key={i}><CardContent className="animate-pulse space-y-3"><div className="h-4 bg-white/10 rounded w-24" /><div className="h-3 bg-white/10 rounded w-3/4" /><div className="h-4 bg-white/10 rounded w-1/2" /></CardContent></Card>)}</div>}
    {error && <Card><CardContent className="text-red-400 text-sm">Failed to load taste: {error}</CardContent></Card>}
    {!loading && !error && taste && <>
      <Card><CardContent><h3 className="font-semibold mb-2">Top Genres</h3><div className="flex flex-wrap gap-2">{topGenres.map(label=> <Badge key={label} className="bg-[rgba(0,255,255,0.1)] border-[rgba(0,255,255,0.25)] text-[#00FFFF]">{label}</Badge>)}{topGenres.length===0 && <div className="text-xs opacity-70">No genres.</div>}</div></CardContent></Card>
      <Card><CardContent><h3 className="font-semibold mb-2">Top Artists</h3><ol className="list-decimal ml-5 space-y-1 text-sm opacity-90">{topArtists.map(label=> <li key={label}>{label}</li>)}{topArtists.length===0 && <div className="text-xs opacity-70">No artists.</div>}</ol></CardContent></Card>
      <Card><CardContent><h3 className="font-semibold mb-2">Characteristics</h3><div className="grid grid-cols-2 gap-2 text-sm">{characteristics.map(c=>{ const pct = c.value<=1? Math.round(c.value*100): Math.round(c.value); return <div key={c.name} className="flex justify-between bg-black/10 dark:bg:white/5 rounded-md px-2 py-1"><span>{c.name}</span><span className="font-semibold">{pct}%</span></div>; })}{characteristics.length===0 && <div className="text-xs opacity-70">No metrics.</div>}</div></CardContent></Card>
      {weekly && <Card><CardContent><h3 className="font-semibold mb-2">Weekly Deltas</h3><div className="grid md:grid-cols-2 gap-3 text-xs"><div><div className="font-semibold mb-1">Genres</div><ul className="space-y-1">{weekly.topGenres?.slice(0,5).map(g=> <li key={g.name} className="flex justify-between"><span>{g.name}</span><span className={g.delta>0? 'text-green-400': g.delta<0? 'text-red-400':'opacity-60'}>{g.delta>0? '+':''}{g.delta}</span></li>) || <li className="opacity-60">—</li>}</ul></div><div><div className="font-semibold mb-1">Characteristics</div><ul className="space-y-1">{weekly.soundCharacteristics?.slice(0,5).map(c=> <li key={c.key} className="flex justify-between"><span>{c.key}</span><span className={c.delta>0? 'text-green-400': c.delta<0? 'text-red-400':'opacity-60'}>{c.delta>0? '+':''}{c.delta}</span></li>) || <li className="opacity-60">—</li>}</ul></div></div><div className="mt-2 text-[10px] opacity-60">Derived from last profile build (0 = no change placeholder).</div></CardContent></Card>}
    </>}
    {!loading && !error && !taste && <Card><CardContent>No taste data yet.</CardContent></Card>}
    {/* Relocated Manual Adjustments from Profile tab to here per user request */}
    <ManualAdjustmentsPanel />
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
  `}</style>
);

// ---------- Profile / Provenance / KPIs ----------
function ProfilePanel({ theme, openAddModal, isAdmin }){
  const { data:session } = useSession();
  const [showDeep,setShowDeep]=useState(false);
  return <div className="space-y-4">
    <h2 className="text-lg font-bold" style={{color:'#00FFFF'}}>Profile Settings</h2>
    <Card><CardContent className="space-y-3 text-sm">
      <div className="flex items-center gap-3">
        <div className="relative w-14 h-14 rounded-full bg-gradient-to-br from-cyan-400 to-fuchsia-500 flex items-center justify-center font-bold text-lg cursor-pointer" title="Change avatar (placeholder)" onClick={()=>alert('Avatar update coming soon')}>{(session?.user?.name||'U')?.slice(0,2).toUpperCase()}</div>
        <div className="flex-1">
          <div className="font-semibold">{session?.user?.name||'—'}</div>
          <div className="text-xs opacity-80">{session?.user?.email||'—'}</div>
        </div>
        <Button variant="outline" className="rounded-full px-3 py-1 text-xs" onClick={()=> setShowDeep(s=>!s)}>{showDeep? 'Hide':'Taste'}</Button>
        <Button className="rounded-full px-3 py-1 text-xs" onClick={openAddModal}>Submit Event</Button>
        {isAdmin && <div className="flex gap-2">
          <Button variant="outline" className="rounded-full px-3 py-1 text-xs" onClick={()=> window.open('/admin/monitor','_blank')}>Monitor</Button>
          <Button variant="outline" className="rounded-full px-3 py-1 text-xs" onClick={()=> window.open('/admin/pipeline','_blank')}>Pipeline</Button>
        </div>}
      </div>
      {showDeep && <ProvenanceDeepDive />}
      {/* Integrated Effective Genre Weights (Top 5) inline, keeps wider coverage of existing taste sources */}
      <EffectiveGenreWeights />
      <div className="text-[10px] opacity-60">Avatar + integrations pending.</div>
    </CardContent></Card>
    <ProfileScoreSummary />
  </div>;
}

// Inline Effective Genre Weights table (separate from legacy summary for verification)
function EffectiveGenreWeights(){
  const [loading,setLoading]=useState(true); const [error,setError]=useState(null);
  const [taste,setTaste]=useState(null); const [manual,setManual]=useState(null);
  const [showAll,setShowAll]=useState(false);
  useEffect(()=>{ let dead=false; (async()=>{ try { const [t,m]=await Promise.all([
    fetch('/api/user/taste-profile').then(r=> r.ok?r.json():null),
    fetch('/api/user/manual-adjustments').then(r=> r.ok?r.json():null)
  ]); if(dead) return; setTaste(t); setManual(m); } catch(e){ if(!dead) setError(e.message);} finally { if(!dead) setLoading(false);} })(); return ()=>{dead=true}; },[]);
  const manualAdj = manual?.manual_adjustments?.boosted_genres || {};
  const weekly = (taste?.weeklyDeltas && (taste.weeklyDeltas.genres || taste.weeklyDeltas.topGenres)) || {};
  // Normalize weekly deltas into a name -> delta map
  let weeklyMap = {};
  if(Array.isArray(weekly)){
    weekly.forEach(g=>{ if(g && g.name) weeklyMap[g.name]=g.delta||g.change||0; });
  } else if(weekly && typeof weekly==='object') {
    for(const [k,v] of Object.entries(weekly)) weeklyMap[k] = (v && (v.change||v.delta)) || 0;
  }
  // Base list (cap at 50 for now to avoid extreme tables)
  const baseGenres = Array.isArray(taste?.genrePreferences)
    ? taste.genrePreferences.map(g=> ({ name:g.name, base:(g.weight||0) }))
    : (Array.isArray(taste?.topGenres)? taste.topGenres.map(g=> ({ name:(g.name||g.genre), base: (g.weight||g.score||g.value||0) })) : []);
  const limited = baseGenres.slice(0,50);
  const rows = limited.map(g=>{
    const manualBoost = manualAdj[g.name] || 0;
    const weeklyBoost = weeklyMap[g.name] || 0;
    const basePct = Math.round((g.base<=1? g.base*100: g.base));
    const manualPct = Math.round((manualBoost<=1? manualBoost*100: manualBoost));
    const weeklyPct = Math.round((Math.abs(weeklyBoost)<=1 && weeklyBoost!==0? weeklyBoost*100: weeklyBoost));
    // Weekly negative deltas currently informational (not subtracting until decay shipped)
    const finalPct = basePct + manualPct + (weeklyPct>0? weeklyPct:0);
    return { ...g, basePct, manualPct, weeklyPct, finalPct };
  }).sort((a,b)=> b.finalPct - a.finalPct);
  const topRows = rows.slice(0,5);
  // KPI style aggregates (wider scope) so user sees contribution composition health
  const baseTotal = rows.reduce((s,r)=> s + r.basePct,0);
  const manualTotalPos = rows.reduce((s,r)=> s + Math.max(0,r.manualPct),0);
  const weeklyTotalPos = rows.reduce((s,r)=> s + Math.max(0,r.weeklyPct),0);
  const weeklyTotalNeg = rows.reduce((s,r)=> s + (r.weeklyPct<0? r.weeklyPct:0),0);
  // Distinct boosted genres count
  const boostedCount = Object.keys(manualAdj).length;
  const summaryLine = `Base Σ ${baseTotal}% | Manual +${manualTotalPos}% (${boostedCount} boosted) | Weekly +${weeklyTotalPos}%${weeklyTotalNeg? ' ' + weeklyTotalNeg + '%':''} | Top Final = ${topRows[0]? topRows[0].finalPct+'%': '—'}`;
  const visibleRows = showAll? rows : topRows;
  return <div className="space-y-2">
    <div className="flex items-center justify-between flex-wrap gap-2">
      <h3 className="font-semibold text-sm">Effective Genre Weights {showAll? '(Full List)': '(Top 5)'}</h3>
      <div className="flex items-center gap-2">
        {loading && <span className="text-[10px] opacity-50">Loading…</span>}
        {!loading && rows.length>5 && <button onClick={()=> setShowAll(s=> !s)} className="text-[10px] px-2 py-1 rounded bg-white/10 hover:bg-white/20 transition">{showAll? 'Collapse':'Show All ('+rows.length+')'}</button>}
      </div>
    </div>
    {error && <div className="text-[10px] text-red-400">Failed to load: {error}</div>}
    {!error && !loading && rows.length>0 && <div className="space-y-1">
      <div className="text-[10px] font-mono bg-black/20 rounded px-2 py-1 flex items-center gap-2 overflow-x-auto" title="Roll-up KPIs across the current (max 50) genre universe">{summaryLine}</div>
      <div className="text-[11px] overflow-auto max-h-72 border border-white/10 rounded-md">
        <table className="w-full text-left">
          <thead className="sticky top-0 bg-black/40 backdrop-blur">
            <tr className="text-[10px] uppercase opacity-70"><th className="py-1 px-2">#</th><th className="py-1 px-2">Genre</th><th className="py-1 px-2">Base</th><th className="py-1 px-2">Manual</th><th className="py-1 px-2">Weekly</th><th className="py-1 px-2">Final</th></tr>
          </thead>
          <tbody>
            {visibleRows.map((r,i)=> <tr key={r.name} className="odd:bg-white/5 even:bg-white/[0.03] hover:bg-white/10">
              <td className="py-1 px-2 text-[10px] opacity-60 tabular-nums">{i+1}</td>
              <td className="py-1 px-2 font-medium whitespace-nowrap">{r.name}</td>
              <td className="py-1 px-2 tabular-nums">{r.basePct}%</td>
              <td className="py-1 px-2 tabular-nums text-cyan-300">{r.manualPct? '+'+r.manualPct+'%':'—'}</td>
              <td className="py-1 px-2 tabular-nums text-emerald-300">{r.weeklyPct>0? '+'+r.weeklyPct+'%': (r.weeklyPct<0? r.weeklyPct+'%':'—')}</td>
              <td className="py-1 px-2 tabular-nums font-semibold text-pink-300">{r.finalPct}%</td>
            </tr>)}
          </tbody>
        </table>
      </div>
      {!showAll && rows.length>5 && <div className="text-[10px] opacity-60">Showing top 5 of {rows.length}. Expand for full distribution.</div>}
      {showAll && <div className="text-[10px] opacity-60">Full list capped at first 50 base genres. Sorting by Final weight desc.</div>}
      <div className="mt-1 text-[10px] opacity-60 leading-relaxed">Precedence: Manual boosts override baseline; Weekly positive deltas add on; negatives displayed (planned future decay / eventual decay subtraction). Final displayed uses only positive weekly increments today. KPI roll-up provides distribution health for transparency.</div>
    </div>}
    {!loading && !error && rows.length===0 && <div className="text-[10px] opacity-50">No genre weighting data.</div>}
  </div>;
}

// ---------- Profile Score Summary (base + manual + weekly boosts) ----------
function ProfileScoreSummary(){
  const [loading,setLoading]=useState(true); const [error,setError]=useState(null);
  const [taste,setTaste]=useState(null); const [manual,setManual]=useState(null);
  useEffect(()=>{ let dead=false; (async()=>{ try { setLoading(true); const [t,m]=await Promise.all([
    fetch('/api/user/taste-profile').then(r=> r.ok?r.json():null),
    fetch('/api/user/manual-adjustments').then(r=> r.ok?r.json():null)
  ]); if(dead) return; setTaste(t); setManual(m); } catch(e){ if(!dead) setError(e.message);} finally { if(!dead) setLoading(false);} })(); return ()=>{dead=true}; },[]);
  const manualAdj = manual?.manual_adjustments?.boosted_genres || {};
  const weekly = (taste?.weeklyDeltas && (taste.weeklyDeltas.genres || taste.weeklyDeltas.topGenres)) || {};
  // Normalize weekly object into {genre: change}
  let weeklyMap = {};
  if(Array.isArray(weekly)){ weekly.forEach(g=>{ if(g && g.name) weeklyMap[g.name]=g.delta||g.change||0; }); } else if(weekly && typeof weekly==='object') {
    for(const [k,v] of Object.entries(weekly)) weeklyMap[k] = (v && (v.change||v.delta)) || 0;
  }
  // Base genres with weights
  const baseGenres = Array.isArray(taste?.genrePreferences)
    ? taste.genrePreferences.map(g=> ({ name:g.name, base:(g.weight||0) }))
    : (Array.isArray(taste?.topGenres)? taste.topGenres.map(g=> ({ name:(g.name||g.genre), base: (g.weight||g.score||g.value||0) })) : []);
  // Merge boosts
  const rows = baseGenres.slice(0,25).map(g=>{
    const manualBoost = manualAdj[g.name]?.toFixed ? manualAdj[g.name] : manualAdj[g.name] || 0;
    const weeklyBoost = weeklyMap[g.name] || 0; // already in percentage points (assumption)
    const basePct = Math.round((g.base<=1? g.base*100: g.base));
    const manualPct = Math.round((manualBoost<=1? manualBoost*100: manualBoost));
    const weeklyPct = Math.round((weeklyBoost<=1 && weeklyBoost!==0? weeklyBoost*100: weeklyBoost));
    const finalPct = basePct + manualPct + (weeklyPct>0? weeklyPct:0);
    return { ...g, basePct, manualPct, weeklyPct, finalPct };
  });
  // Sort by final contribution and take top 5
  const topRows = rows.sort((a,b)=> b.finalPct - a.finalPct).slice(0,5);
  return <Card><CardContent className="space-y-3 text-sm">
    <div className="flex items-center justify-between"><h3 className="font-semibold">Effective Genre Weights (Top 5)</h3>{loading && <span className="text-[10px] opacity-50">Loading…</span>}</div>
    {error && <div className="text-xs text-red-400">Failed to load: {error}</div>}
    {!loading && !error && topRows.length>0 && <div className="text-xs overflow-auto max-h-72">
      <table className="w-full text-left border-separate" style={{borderSpacing:'0 4px'}}>
        <thead>
          <tr className="text-[10px] uppercase opacity-60"><th className="py-1 px-2">Genre</th><th className="py-1 px-2">Base</th><th className="py-1 px-2">Manual</th><th className="py-1 px-2">Weekly</th><th className="py-1 px-2">Final</th></tr>
        </thead>
        <tbody>
          {topRows.map(r=> <tr key={r.name} className="bg-white/5 hover:bg-white/10">
            <td className="py-1 px-2 font-medium">{r.name}</td>
            <td className="py-1 px-2 tabular-nums">{r.basePct}%</td>
            <td className="py-1 px-2 tabular-nums text-cyan-300">{r.manualPct? '+'+r.manualPct+'%':'—'}</td>
            <td className="py-1 px-2 tabular-nums text-emerald-300">{r.weeklyPct>0? '+'+r.weeklyPct+'%': (r.weeklyPct<0? r.weeklyPct+'%':'—')}</td>
            <td className="py-1 px-2 tabular-nums font-semibold text-pink-300">{r.finalPct}%</td>
          </tr>)}
        </tbody>
      </table>
      <div className="mt-2 text-[10px] opacity-60">Precedence: Manual boosts override baseline; Weekly positive deltas add on; negatives displayed (planned future decay). Showing top 5 by final weight.</div>
    </div>}
    {!loading && !error && topRows.length===0 && <div className="text-[10px] opacity-60">No genre weighting data available.</div>}
  </CardContent></Card>;
}

function KPIAndAccountActions(){
  return <div className="space-y-4">
    <Card><CardContent><h3 className="font-semibold mb-2">Account Connections</h3><div className="text-xs opacity-70">Integration UI pending — previous badges were placeholders.</div></CardContent></Card>
    <Card><CardContent><h3 className="font-semibold mb-2">Account Actions</h3><div className="flex flex-wrap gap-2"><Button variant="outline" className="rounded-full px-4 py-1 text-xs">Sign Out</Button><Button variant="outline" className="rounded-full px-4 py-1 text-xs">Delete Account</Button></div><div className="mt-2 text-[10px] opacity-60">KPIs will move to admin tooling.</div></CardContent></Card>
  </div>;
}

// (DataProvenancePanel removed – will reappear in admin / diagnostics view.)

// ---------- Manual Adjustments ----------
function ManualAdjustmentsPanel(){
  const [loading,setLoading]=useState(true); const [error,setError]=useState(null); const [data,setData]=useState(null); const [saving,setSaving]=useState(false); const [dirty,setDirty]=useState(false); const [preview,setPreview]=useState(null); const [suggested,setSuggested]=useState([]);
  useEffect(()=>{ let dead=false; (async()=>{ try{ setLoading(true); const r=await fetch('/api/user/manual-adjustments'); if(r.ok){ const j=await r.json(); if(!dead){ setData(j.manual_adjustments||{}); setPreview(j.effectPreview||null); setSuggested(j.inferredSuggestions||[]); }} else if(!dead) setError('Failed to load'); } catch(e){ if(!dead) setError(e.message);} finally { if(!dead) setLoading(false);} })(); return ()=>{dead=true}; },[]);
  const updateBucket=(bucket,key,val)=>{ setData(d=>{ const n={...(d||{})}; n[bucket]={...(n[bucket]||{})}; if(val===null){ delete n[bucket][key]; if(!Object.keys(n[bucket]).length) delete n[bucket]; } else { n[bucket][key]=val; } return n;}); setDirty(true); };
  const save= async()=>{ try{ setSaving(true); const body={}; for(const b of ['boosted_genres','disliked_genres','boosted_artists','disliked_artists']) if(data?.[b]) body[b]=data[b]; const r=await fetch('/api/user/manual-adjustments',{ method:'PATCH', headers:{'Content-Type':'application/json'}, body:JSON.stringify(body)}); if(r.ok){ const j=await r.json(); setData(j.manual_adjustments||{}); setPreview(j.effectPreview||null); setDirty(false);} else setError('Save failed'); } finally { setSaving(false);} };
  const buckets=[{key:'boosted_genres',label:'Boosted Genres',accent:'#00FFA8'},{key:'disliked_genres',label:'Disliked Genres',accent:'#FF4D67'},{key:'boosted_artists',label:'Boosted Artists',accent:'#00B2FF'},{key:'disliked_artists',label:'Disliked Artists',accent:'#FF9F40'}];
  return <Card><CardContent className="space-y-3"><div className="flex items-center gap-2"><h3 className="font-semibold">Manual Adjustments</h3>{dirty && <span className="text-[10px] px-2 py-0.5 rounded bg-yellow-500/20 text-yellow-300">unsaved</span>}</div>{loading && <div className="text-xs opacity-60">Loading…</div>}{error && <div className="text-xs text-red-400">{error}</div>}{!loading && !error && <div className="grid md:grid-cols-2 gap-4">{buckets.map(cfg=> <AdjustmentBucket key={cfg.key} cfg={cfg} data={data} updateBucket={updateBucket} />)}</div>}<div className="flex items-center justify-end gap-2"><button disabled={!dirty||saving} onClick={save} className="text-xs px-3 py-1 rounded-full font-semibold" style={{background: dirty? 'linear-gradient(90deg,var(--semantic-gradientFrom,#00CFFF),var(--semantic-gradientTo,#FF00CC))':'#444', opacity: saving?0.6:1}}>{saving?'Saving…':'Save Changes'}</button></div>{suggested.length>0 && <div className="text-[10px] opacity-80 bg-white/5 rounded p-2"><div className="font-semibold mb-1">Suggested Boosts</div><div className="flex flex-wrap gap-2">{suggested.map(s=> <button key={s.name} onClick={()=> updateBucket('boosted_genres', s.name, s.suggestedWeight)} className="px-2 py-0.5 rounded bg-cyan-600/20 hover:bg-cyan-600/30 text-cyan-300">{s.name} <span className="opacity-60">{Math.round(s.suggestedWeight*100)}%</span></button>)}</div></div>}{preview && <div className="text-[10px] opacity-70 bg-white/5 rounded p-2 font-mono overflow-x-auto max-h-40 mt-2">{JSON.stringify(preview,null,2)}</div>}<div className="text-[10px] opacity-50 leading-relaxed">Adjust weights to nudge the adaptive engine. Preview reflects persisted state.</div></CardContent></Card>;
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
