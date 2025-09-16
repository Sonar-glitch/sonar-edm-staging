import React, { useEffect, useState } from 'react';
import { getServerSession } from 'next-auth/next';
import { authOptions } from '../api/auth/[...nextauth]';
import { isAdmin } from '../../lib/admin';
import BackLink from '../../components/BackLink';

export async function getServerSideProps(ctx) {
  const session = await getServerSession(ctx.req, ctx.res, authOptions);
  if (!session) return { redirect: { destination: '/api/auth/signin', permanent: false } };
  const ok = await isAdmin(session);
  if (!ok) return { notFound: true };
  return { props: {} };
}

function Bar({ pct, color = '#00FFFF' }) {
  const width = Math.max(0, Math.min(100, Number(pct) || 0));
  return (
    <div style={{ background:'#101522', border:'1px solid rgba(0,255,255,0.2)', borderRadius:6, height:10, width:'100%', position:'relative' }}>
      <div style={{ position:'absolute', top:0, left:0, height:'100%', width:`${width}%`, background:color, borderRadius:6, opacity:0.7 }} />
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
    if (c.venueType) parts.push(c.venueType);
    if (Array.isArray(c.genres) && c.genres.length) parts.push(c.genres.slice(0,3).join('/'));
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
    const id = setInterval(() => loadData(ctrl.signal), 60000);
    return () => { ctrl.abort(); clearInterval(id); };
  }, []);

  return (
    <div className="max-w-6xl mx-auto p-4">
      <div className="mb-4">
        <div className="flex items-center gap-3 mb-3">
          <BackLink />
          <h1 className="text-2xl font-semibold">TIKO admin control</h1>
        </div>
        <div className="flex gap-2">
          <a href="/admin/pipeline" className="px-3 py-2 rounded-md text-sm" style={{background:'linear-gradient(90deg, rgba(0,207,255,0.25), rgba(255,0,204,0.25))',color:'#E6E6E6',border:'1px solid rgba(0,255,255,0.25)'}}>Pipeline Health</a>
          <a href="/admin/submissions" className="px-3 py-2 rounded-md text-sm" style={{background:'#0f1420',color:'#DADADA',border:'1px solid rgba(0,255,255,0.2)'}}>Event Approvals</a>
        </div>
      </div>

      {loading && <div className="alert alert-info">Loading…</div>}
      {err && <div className="alert alert-error">{String(err)}</div>}
      {refreshedAt && (
        <div className="text-xs mb-2" style={{color:'#7a8aa0'}}>Last refreshed: {refreshedAt.toLocaleTimeString()}</div>
      )}
      {data && data.ok && (
        <div className="space-y-6">
          <section className="rounded-md p-4" style={{background:'#0c0d14', border:'1px solid rgba(0,255,255,0.15)'}}>
            <h2 className="text-xl mb-2" style={{color:'#DADADA'}}>Worker Status</h2>
            {/* Monitoring summary inline, before legacy worker heartbeat */}
            {data?.citySummary && (
              <div className="mb-3 text-sm" style={{color:'#9CA3AF'}}>
                <div className="flex items-center gap-2">
                  {data?.health && (
                    <span className="px-2 py-0.5 rounded text-xs font-medium" style={{ background: 'rgba(255,255,255,0.06)', border:`1px solid ${data.health.color}`, color:data.health.color }}>
                      <span style={{display:'inline-block',width:8,height:8,borderRadius:6,background:data.health.color,marginRight:6}} />
                      {data.health.status}
                    </span>
                  )}
                  <span>
                    Tracked cities: {data.citySummary.totalTracked} • pending: {data.citySummary.pending || 0} • processing: {data.citySummary.processing || 0} • completed: {data.citySummary.completed || 0} • errors: {data.citySummary.error || 0}
                  </span>
                </div>
                {data?.health?.reason && (
                  <div className="mt-1">Reason: {data.health.reason}</div>
                )}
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
                    {/* Simple ETA: if last rate limit within cooldown window, show remaining */}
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
          </section>

          {/* Readiness Gap KPIs + Fair Quota Plan */}
          {data?.gapKpis && (
            <section className="rounded-md p-4" style={{background:'#0c0d14', border:'1px solid rgba(0,255,255,0.15)'}}>
              <h2 className="text-xl mb-2" style={{color:'#DADADA'}}>Readiness Gap</h2>
              <div className="text-sm" style={{color:'#9CA3AF'}}>
                Overall gap: {data.gapKpis.overall.gapCount} of {data.gapKpis.overall.totalUpcoming} ({data.gapKpis.overall.gapPct}%) not vibe-ready
              </div>
              <details className="mt-2">
                <summary className="cursor-pointer" style={{color:'#00d1ff'}}>Per-source breakdown</summary>
                <div className="mt-2 text-xs" style={{color:'#8B93A6'}}>
                  {Array.isArray(data.gapKpis.bySource) && data.gapKpis.bySource.map((s,i)=> (
                    <div key={i} className="py-1 border-t border-[rgba(0,255,255,0.08)]">
                      {s.source}: gap {s.gapCount}/{s.totalUpcoming} ({s.gapPct}%) • EDM {s.edmUpcoming} • vibeReady {s.vibeReady}
                    </div>
                  ))}
                </div>
              </details>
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
                            {q.cities.slice(0,6).map((c,j)=> (
                              <div key={j}>{c.city}: {c.rpm} rpm</div>
                            ))}
                            {q.cities.length>6 && <div>… {q.cities.length-6} more</div>}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                </details>
              )}
            </section>
          )}

          {/* Minimal EDMtrain controls (always visible; falls back if no data yet) */}
          {data && (() => {
              const fromSources = Array.isArray(data.sourceMonitoring) ? data.sourceMonitoring.find(s => (s.source||'').toLowerCase() === 'edmtrain') : null;
              const prov = Array.isArray(data.rateLimit?.providers) ? data.rateLimit.providers.find(p => (p.key||'') === 'edmtrain' || /edm ?train/i.test(p.name || '')) : null;
              const fallback = {
                totals: { totalUpcoming: 0, edmUpcoming: 0 },
                coverage: { vibeReadyPct: 0, vibeBestPct: 0 },
                rateLimit: { recentRateLimitedCount15m: prov?.count15 || 0, recentRateLimitedCount60m: prov?.count60 || 0, throttleRequest: null },
                allocationPlan: { policy: 'proportional-by-edm' }
              };
              const edm = fromSources || fallback;
              return (
                <section className="rounded-md p-4" style={{background:'#0c0d14', border:'1px solid rgba(0,255,255,0.15)'}}>
                  <h2 className="text-xl mb-2" style={{color:'#DADADA'}}>EDMtrain Controls</h2>
                  <div className="text-sm mb-2" style={{color:'#9CA3AF'}}>
                    Upcoming: {edm.totals?.totalUpcoming || 0} • EDM: {edm.totals?.edmUpcoming || 0} • Vibe ready: {edm.coverage?.vibeReadyPct || 0}% • Vibe best: {edm.coverage?.vibeBestPct || 0}% {fromSources ? '' : '• (no EDMtrain data yet)'}
                  </div>
                  <div className="text-xs mb-2" style={{color:'#8B93A6'}}>
                    Rate limits (15m/60m): {edm.rateLimit?.recentRateLimitedCount15m || 0}/{edm.rateLimit?.recentRateLimitedCount60m || 0}
                    {edm.rateLimit?.throttleRequest && (
                      <>
                        {' '}• pending throttle: factor {edm.rateLimit.throttleRequest.factor || '—'} • sleep {typeof edm.rateLimit.throttleRequest.desiredLoopSleepMs==='number' ? `${Math.round(edm.rateLimit.throttleRequest.desiredLoopSleepMs/1000)}s` : '—'} • by {edm.rateLimit.throttleRequest.requestedBy || '—'}
                      </>
                    )}
                  </div>
                  <div className="flex items-center gap-2 mb-2">
                    <button
                      disabled={edmBusy}
                      onClick={async ()=>{
                        try {
                          setEdmBusy(true); setEdmMsg('');
                          const r = await fetch('/api/admin/source-throttle', { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ source:'edmtrain', factor: 2, reason:'EDMtrain backoff x2' }) });
                          const j = await r.json();
                          if (!r.ok || !j.ok) throw new Error(j.error || 'Throttle failed');
                          setEdmMsg('EDMtrain throttle x2 requested');
                          await loadData();
                        } catch(e) { setEdmMsg(`Error: ${e.message}`); } finally { setEdmBusy(false); }
                      }}
                      className="px-2 py-1 rounded text-xs"
                      style={{background:'#0f1420', color:'#DADADA', border:'1px solid rgba(0,255,255,0.2)'}}
                    >Backoff x2</button>
                    <button
                      disabled={edmBusy}
                      onClick={async ()=>{
                        try {
                          setEdmBusy(true); setEdmMsg('');
                          const r = await fetch('/api/admin/source-throttle', { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ source:'edmtrain', factor: 4, reason:'EDMtrain backoff x4' }) });
                          const j = await r.json();
                          if (!r.ok || !j.ok) throw new Error(j.error || 'Throttle failed');
                          setEdmMsg('EDMtrain throttle x4 requested');
                          await loadData();
                        } catch(e) { setEdmMsg(`Error: ${e.message}`); } finally { setEdmBusy(false); }
                      }}
                      className="px-2 py-1 rounded text-xs"
                      style={{background:'#0f1420', color:'#DADADA', border:'1px solid rgba(0,255,255,0.2)'}}
                    >Backoff x4</button>
                    <button
                      disabled={edmBusy}
                      onClick={async ()=>{
                        try {
                          setEdmBusy(true); setEdmMsg('');
                          const r = await fetch('/api/admin/source-throttle', { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ source:'edmtrain', factor: 1, desiredLoopSleepMs: 0, reason:'EDMtrain resume normal' }) });
                          const j = await r.json();
                          if (!r.ok || !j.ok) throw new Error(j.error || 'Resume failed');
                          setEdmMsg('EDMtrain resume requested');
                          await loadData();
                        } catch(e) { setEdmMsg(`Error: ${e.message}`); } finally { setEdmBusy(false); }
                      }}
                      className="px-2 py-1 rounded text-xs"
                      style={{background:'#0f1420', color:'#DADADA', border:'1px solid rgba(0,255,255,0.2)'}}
                    >Resume</button>
                  </div>
                  <div className="flex items-center gap-2">
                    <label className="text-xs" style={{color:'#9CA3AF'}}>Allocation policy:</label>
                    <select
                      disabled={edmBusy}
                      onChange={async (e)=>{
                        const policy = e.target.value;
                        try {
                          setEdmBusy(true); setEdmMsg('');
                          const r = await fetch('/api/admin/source-allocation', { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ source:'edmtrain', policy }) });
                          const j = await r.json();
                          if (!r.ok || !j.ok) throw new Error(j.error || 'Allocation update failed');
                          setEdmMsg(`EDMtrain allocation set: ${policy}`);
                          await loadData();
                        } catch(e) { setEdmMsg(`Error: ${e.message}`); } finally { setEdmBusy(false); }
                      }}
                      defaultValue={edm.allocationPlan?.policy || 'proportional-by-edm'}
                      className="px-2 py-1 rounded text-xs"
                      style={{background:'#101522', color:'#E6E6E6', border:'1px solid rgba(0,255,255,0.2)'}}
                    >
                      <option value="proportional-by-edm">proportional-by-edm</option>
                      <option value="proportional-by-total">proportional-by-total</option>
                    </select>
                    {edmMsg && <div className="text-xs" style={{color:'#7a8aa0'}}>{edmMsg}</div>}
                  </div>
                </section>
              );
            })()}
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
                        {c.errorMessage && <div className="text-xs" style={{color:'#d39292'}}>error: {c.errorMessage}</div>}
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
                          onClick={async ()=>{ try { await fetch('/api/admin/requeue-city', { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ city: c.city, priority: 95 }) }); location.reload(); } catch(e){} }}
                          className="px-2 py-1 rounded text-xs"
                          style={{background:'#0f1420', color:'#DADADA', border:'1px solid rgba(0,255,255,0.2)'}}
                        >Re-enqueue</button>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </section>
          )}
          <section className="rounded-md p-4" style={{background:'#0c0d14', border:'1px solid rgba(0,255,255,0.15)'}}>
            <h2 className="text-xl mb-2" style={{color:'#DADADA'}}>Admin Actions</h2>
            <div className="flex items-center gap-2">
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
              {actionMsg && <div className="text-xs" style={{color:'#9CA3AF'}}>{actionMsg}</div>}
            </div>
          </section>
          <section className="rounded-md p-4" style={{background:'#0c0d14', border:'1px solid rgba(0,255,255,0.15)'}}>
            <h2 className="text-xl mb-3" style={{color:'#DADADA'}}>Collections KPIs</h2>
            <div className="text-sm mb-2" style={{color:'#9CA3AF'}}>
              Total upcoming: {data.totals.totalUpcoming} • Added (24h): {data.totals.added24h} • Sources: {data.totals.sources}
            </div>
            <div className="grid grid-cols-1 gap-3">
              {data.sources.map(src => (
                <div key={src.source} className="rounded-md p-3" style={{background:'#0b1220', border:'1px solid rgba(0,255,255,0.15)'}}>
                  <div className="flex items-center justify-between mb-2">
                    <div className="text-base font-semibold" style={{color:'#DADADA'}}>{src.source}</div>
                    <div className="text-xs" style={{color:'#9CA3AF'}}>upcoming {src.totalUpcoming} • +{src.added24h} (24h)</div>
                  </div>
                  <div className="grid grid-cols-6 gap-3">
                    <div>
                      <div className="text-xs mb-1" style={{color:'#9CA3AF'}}>normalizedGenres</div>
                      <Bar pct={src.coverage.normalizedGenresPct} color="#00FFFF" />
                      <div className="text-xs mt-1" style={{color:'#8B93A6'}}>{src.withNormalizedGenres}/{src.totalUpcoming} ({src.coverage.normalizedGenresPct}%)</div>
                    </div>
                    <div>
                      <div className="text-xs mb-1" style={{color:'#9CA3AF'}}>audioProfile</div>
                      <Bar pct={src.coverage.audioProfilePct} color="#9bd3ff" />
                      <div className="text-xs mt-1" style={{color:'#8B93A6'}}>{src.withAudioProfile}/{src.totalUpcoming} ({src.coverage.audioProfilePct}%)</div>
                    </div>
                    <div>
                      <div className="text-xs mb-1" style={{color:'#9CA3AF'}}>artists</div>
                      <Bar pct={src.coverage.artistsPct} color="#7affb3" />
                      <div className="text-xs mt-1" style={{color:'#8B93A6'}}>{src.withArtists}/{src.totalUpcoming} ({src.coverage.artistsPct}%)</div>
                    </div>
                    <div>
                      <div className="text-xs mb-1" style={{color:'#9CA3AF'}}>EDM share</div>
                      <Bar pct={src.edmSharePct} color="#ff00cc" />
                      <div className="text-xs mt-1" style={{color:'#8B93A6'}}>{src.edmSharePct}% of upcoming{typeof src.edmShareWithinNGPct === 'number' ? ` • ${src.edmShareWithinNGPct}% within NG` : ''}</div>
                    </div>
                    <div>
                      <div className="text-xs mb-1" style={{color:'#9CA3AF'}}>Vibe ready</div>
                      <Bar pct={src.coverage.vibeReadyPct} color="#fcbf49" />
                      <div className="text-xs mt-1" style={{color:'#8B93A6'}}>{src.withVibeReady}/{src.totalUpcoming} ({src.coverage.vibeReadyPct}%)</div>
                    </div>
                    <div>
                      <div className="text-xs mb-1" style={{color:'#9CA3AF'}}>Vibe best</div>
                      <Bar pct={src.coverage.vibeBestPct} color="#ffd166" />
                      <div className="text-xs mt-1" style={{color:'#8B93A6'}}>{src.withVibeBest}/{src.totalUpcoming} ({src.coverage.vibeBestPct}%)</div>
                    </div>
                  </div>
                  {Array.isArray(src.trend7d) && src.trend7d.length > 0 && (
                    <div className="mt-3">
                      <div className="text-xs mb-1" style={{color:'#9CA3AF'}}>7-day adds</div>
                      <div className="flex items-end gap-1" style={{height:40}}>
                        {src.trend7d.map((d, i) => {
                          const max = Math.max(...src.trend7d.map(x=>x.count)) || 1;
                          const h = Math.round((d.count / max) * 40);
                          return <div key={i} title={`${d.day}: ${d.count}`} style={{width:10, height:h, background:'#00FFFF', opacity:0.6}} />;
                        })}
                      </div>
                    </div>
                  )}
                  {Array.isArray(src.trend30d) && src.trend30d.length > 0 && (
                    <div className="mt-2">
                      <div className="text-xs mb-1" style={{color:'#9CA3AF'}}>30-day adds</div>
                      <div className="flex items-end gap-0.5" style={{height:36}}>
                        {src.trend30d.map((d, i) => {
                          const max = Math.max(...src.trend30d.map(x=>x.count)) || 1;
                          const h = Math.round((d.count / max) * 36);
                          return <div key={i} title={`${d.day}: ${d.count}`} style={{width:6, height:h, background:'#9bd3ff', opacity:0.5}} />;
                        })}
                      </div>
                    </div>
                  )}
                  <div className="mt-2 text-xs" style={{color:'#7a8aa0'}}>
                    Last event date: {src.lastEventDate ? new Date(src.lastEventDate).toLocaleString() : '—'} • Last updated: {src.lastUpdatedAt ? new Date(src.lastUpdatedAt).toLocaleString() : '—'} ({formatAgo(src.lastUpdatedAt)})
                  </div>
                </div>
              ))}
            </div>
          </section>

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
                          {Array.isArray(r.breakdown) && r.breakdown.slice(0,5).map((b,j)=>(
                            <div key={j}>{b.label}: {b.value}</div>
                          ))}
                          {r.classification && (
                            <details className="mt-2">
                              <summary className="cursor-pointer" style={{color:'#00d1ff'}}>Diagnostics</summary>
                              <div className="mt-1" style={{color:'#9CA3AF'}}>
                                artistsCount: {typeof r.artistsCount==='number'? r.artistsCount : '—'} • genresCount: {typeof r.genresCount==='number'? r.genresCount : '—'}<br/>
                                hasEDMGenre: {String(r.classification?.hasEDMGenre)} • hasNonEDMGenre: {String(r.classification?.hasNonEDMGenre)} • musicHint: {String(r.classification?.hasMusicHint)}<br/>
                                reasons: {(Array.isArray(r.classification?.reasons) && r.classification.reasons.length) ? r.classification.reasons.join(', ') : '—'}
                              </div>
                            </details>
                          )}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
          </section>

          <section className="rounded-md p-4" style={{background:'#0c0d14', border:'1px solid rgba(0,255,255,0.15)'}}>
            <h2 className="text-xl mb-3" style={{color:'#DADADA'}}>Music API Config</h2>
            <div className="text-sm" style={{color:'#9CA3AF'}}>
              Spotify: {data.musicApis.spotify.configured ? 'Configured' : 'Not configured'} • Apple Music: {data.musicApis.appleMusic.configured ? 'Configured' : 'Not configured'} • Essentia: {data.musicApis.essentia?.configured ? 'Configured' : 'Not configured'}
            </div>
          </section>

          <section className="rounded-md p-4" style={{background:'#0c0d14', border:'1px solid rgba(0,255,255,0.15)'}}>
            <h2 className="text-xl mb-3" style={{color:'#DADADA'}}>Profiles</h2>
            <div className="text-sm mb-2" style={{color:'#9CA3AF'}}>
              userProfiles: {data.profiles.userProfilesCount} • sound profiles: {data.profiles.soundProfilesTotal} • with baseline: {data.profiles.soundProfilesWithBaseline} ({data.profiles.soundBaselineCoveragePct}%)
            </div>
            {data.profiles && data.profiles.tasteProgressCounts && (
              <div className="text-sm" style={{color:'#8B93A6'}}>
                tasteCollectionProgress: {Object.entries(data.profiles.tasteProgressCounts).map(([k,v]) => `${k}: ${v}`).join(' • ')} • profile rebuild requests (24h): {data.profiles.profileRequests24h}
              </div>
            )}
          </section>

          <section className="rounded-md p-4" style={{background:'#0c0d14', border:'1px solid rgba(0,255,255,0.15)'}}>
            <h2 className="text-xl mb-1" style={{color:'#DADADA'}}>Artist Coverage</h2>
            <div className="text-sm" style={{color:'#9CA3AF'}}>
              Distinct upcoming artists: {data.artistCoverage.totalDistinct} • In artistGenres: {data.artistCoverage.coveredDistinct} • Missing: {data.artistCoverage.missingDistinct} • Coverage: {data.artistCoverage.coveragePct}%
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
