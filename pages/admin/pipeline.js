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

// Hoisted for reuse across components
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

export default function PipelineHealth() {
  const [data, setData] = useState(null);
  const [worker, setWorker] = useState(null);
  const [err, setErr] = useState(null);
  const [workerErr, setWorkerErr] = useState(null);
  const [loading, setLoading] = useState(true);
  const [refreshedAt, setRefreshedAt] = useState(null);
  const [busy, setBusy] = useState(false);
  const [actionMsg, setActionMsg] = useState('');
  const [ngDryRun, setNgDryRun] = useState(true);
  const [ngLimit, setNgLimit] = useState(2000);
  const [ngResult, setNgResult] = useState(null);
  const [coverageDays, setCoverageDays] = useState(60);
  const [coverageResult, setCoverageResult] = useState(null);
  const [lookupUrl, setLookupUrl] = useState('');
  const [lookupTitle, setLookupTitle] = useState('');
  const [lookupCity, setLookupCity] = useState('Toronto');
  const [lookupResults, setLookupResults] = useState(null);
  const [lookupLoading, setLookupLoading] = useState(false);
  const [lookupErr, setLookupErr] = useState(null);
  // removed manual artist enrichment UI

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

  // formatAgo hoisted above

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
      const [r1, r2] = await Promise.all([
        fetch('/api/admin/pipeline-health', { signal }),
        fetch('/api/admin/worker-status', { signal })
      ]);
      const j1 = await r1.json();
      const j2 = await r2.json();
      setData(j1); setErr(null); setRefreshedAt(new Date());
      setWorker(j2); setWorkerErr(null);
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
          {/* Overall Status panel */}
          <section className="rounded-md p-4" style={{background:'#0c0d14', border:'1px solid rgba(0,255,255,0.15)'}}>
            <h2 className="text-xl mb-2" style={{color:'#DADADA'}}>Overall Status</h2>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-sm">
              <div className="rounded p-3" style={{background:'#0b1220', border:'1px solid rgba(0,255,255,0.15)'}}>
                <div className="text-xs mb-1" style={{color:'#9CA3AF'}}>Worker</div>
                {worker && worker.ok && worker.found ? (
                  <div style={{color:'#9CA3AF'}}>
                    <div className="flex items-center gap-2">
                      <span style={{display:'inline-block',width:10,height:10,borderRadius:6,background:freshnessColor(worker.freshness)}} />
                      <span>{worker.freshness} • {formatAgo(worker.updatedAt)}</span>
                    </div>
                    <div className="mt-1">Last city: {worker.lastCity || '—'} {worker.lastCityFinishedAt ? `• finished ${formatAgo(worker.lastCityFinishedAt)}` : ''}</div>
                    <div className="mt-1">Mode: {worker.mode || (worker.continuous ? 'continuous' : 'single')} • loop {typeof worker.lastLoopDurationMs==='number' ? `${Math.round(worker.lastLoopDurationMs/1000)}s` : '—'} • sleep {typeof worker.loopSleepMs==='number' ? `${Math.round(worker.loopSleepMs/1000)}s` : '—'}</div>
                    {(worker.crashed || worker.lastLoopError) && (
                      <div className="mt-1" style={{color:'#ef9a9a'}}>Error: {worker.crashMessage || worker.lastLoopError}</div>
                    )}
                  </div>
                ) : (
                  <div style={{color:'#f59e0b'}}>No heartbeat • worker dead/stopped</div>
                )}
              </div>
              <div className="rounded p-3" style={{background:'#0b1220', border:'1px solid rgba(0,255,255,0.15)'}}>
                <div className="text-xs mb-1" style={{color:'#9CA3AF'}}>Queue</div>
                <div style={{color:'#9CA3AF'}}>
                  <div>{Object.entries(data.queue.countsByStatus||{}).map(([k,v])=>`${k}:${v}`).join(' • ') || '—'}</div>
                  {Array.isArray(data.queueTop) && data.queueTop.length>0 && (
                    <div className="mt-1" style={{color:'#8B93A6'}}>
                      Top pending: {data.queueTop.slice(0,3).map(q=>`${q.city} (${q.priority||0}, ${q.retries||0}r, ${q.updatedAt?formatAgo(q.updatedAt):'—'})`).join(' • ')}
                    </div>
                  )}
                  {data.queueProcessing && (
                    <div className="mt-1" style={{color:'#8B93A6'}}>Processing: {data.queueProcessing.city}, {data.queueProcessing.country} • since {data.queueProcessing.attemptedAt ? formatAgo(data.queueProcessing.attemptedAt) : '—'}</div>
                  )}
                </div>
              </div>
              <div className="rounded p-3" style={{background:'#0b1220', border:'1px solid rgba(0,255,255,0.15)'}}>
                <div className="text-xs mb-1" style={{color:'#9CA3AF'}}>Toronto snapshot</div>
                <CityProgressInline city="Toronto" country="Canada" />
              </div>
            </div>
          </section>
          <section className="rounded-md p-4" style={{background:'#0c0d14', border:'1px solid rgba(0,255,255,0.15)'}}>
            <h2 className="text-xl mb-2" style={{color:'#DADADA'}}>Worker Status</h2>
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
          <section className="rounded-md p-4" style={{background:'#0c0d14', border:'1px solid rgba(0,255,255,0.15)'}}>
            <h2 className="text-xl mb-2" style={{color:'#DADADA'}}>Admin Actions</h2>
            <div className="flex flex-wrap items-start gap-3">
              <button
                title="Backfill audio profiles; KPIs: audioProfile%, Vibe ready/best%"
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
              {/* explanation moved to hover */}
              <button
                title="Seed missing lineup artists; KPIs: artists% (lineup), downstream NG%"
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
              {/* explanation moved to hover */}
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
              <div className="text-[10px]" style={{color:'#8B93A6'}}>Perf only</div>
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
              {/* explanation moved to hover to save space */}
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
              <div className="text-[10px]" style={{color:'#8B93A6'}}>KPIs: total upcoming, added (24h)</div>

              {/* NG Backfill with controls */}
              <div className="flex items-center gap-2">
                {/* Toronto progress chip */}
                <CityProgressChip defaultCity="Toronto" defaultCountry="Canada" />
                <button
                  title="Requeue all cities with backoff; KPIs: total upcoming, added (24h)"
                  disabled={busy}
                  onClick={async ()=>{
                    try {
                      setBusy(true); setActionMsg(''); setNgResult(null);
                      const payload = { limit: Number(ngLimit)||0, dryRun: Boolean(ngDryRun) };
                      const r = await fetch('/api/admin/backfill-normalized-genres', { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify(payload) });
                      const j = await r.json();
                      if (!r.ok || !j.ok) throw new Error(j.error || 'NG backfill failed');
                      // Support new structure, fallback to old
                      const msg = j.events ? `NG backfill ${j.dryRun ? '(dry)' : ''} • processed ${j.events.processed}, updated ${j.events.updated}, withMatch ${j.events.withMatch}, distinctGenres ${j.events.distinctGenresAdded}`
                                           : `NG backfill • processed ${j.processed}, updated ${j.updated}`;
                      setActionMsg(msg);
                      setNgResult(j);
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
                <label className="text-xs" style={{color:'#9CA3AF'}}>
                  limit
                  <input type="number" value={ngLimit} onChange={e=>setNgLimit(e.target.value)} className="ml-1 px-1 py-0.5 rounded" style={{width:80, background:'#0f1420', color:'#E6E6E6', border:'1px solid rgba(0,255,255,0.2)'}} />
                </label>
                <label className="text-xs ml-2" style={{color:'#9CA3AF'}}>
                  <input type="checkbox" checked={ngDryRun} onChange={e=>setNgDryRun(e.target.checked)} className="mr-1" /> dry-run
                </label>
              </div>
              {/* explanation moved to hover to save space */}

              {/* Manual artist enrichment removed */}

              {/* Artist-Genre Coverage Audit */}
              <div className="flex items-center gap-2">
                <button
                  disabled={busy}
                  onClick={async ()=>{
                    try {
                      setBusy(true); setActionMsg(''); setCoverageResult(null);
                      const params = new URLSearchParams({ days: String(coverageDays || 60) });
                      const r = await fetch(`/api/qa/artist-genre-coverage?${params.toString()}`);
                      const j = await r.json();
                      if (!r.ok || !j.ok) throw new Error(j.error || 'Coverage audit failed');
                      setCoverageResult(j);
                      setActionMsg(`Coverage • raw ${j.totals.coverageRawPct}%, norm ${j.totals.coverageNormalizedPct}% over ${j.totals.events} events`);
                    } catch (e) {
                      setActionMsg(`Error: ${e.message}`);
                    } finally { setBusy(false); }
                  }}
                  className="px-3 py-2 rounded-md text-sm"
                  style={{background:'#0f1420',color:'#DADADA',border:'1px solid rgba(0,255,255,0.25)'}}
                >
                  {busy ? 'Running…' : 'Artist-Genre Coverage Audit'}
                </button>
                <label className="text-xs" style={{color:'#9CA3AF'}}>
                  window (days)
                  <input type="number" value={coverageDays} onChange={e=>setCoverageDays(Number(e.target.value))} className="ml-1 px-1 py-0.5 rounded" style={{width:90, background:'#0f1420', color:'#E6E6E6', border:'1px solid rgba(0,255,255,0.2)'}} />
                </label>
              </div>
              {/* explanation moved to hover to save space */}
              <button
                disabled={busy}
                onClick={async ()=>{
                  try {
                    setBusy(true); setActionMsg('');
                    const r = await fetch('/api/admin/clear-cache', { method:'POST' });
                    const j = await r.json();
                    if (!r.ok || !j.ok) throw new Error(j.error || 'Clear cache failed');
                    setActionMsg('Cache cleared');
                  } catch (e) {
                    setActionMsg(`Error: ${e.message}`);
                  } finally {
                    setBusy(false);
                  }
                }}
                className="px-3 py-2 rounded-md text-sm"
                style={{background:'#0f1420',color:'#DADADA',border:'1px solid rgba(0,255,255,0.25)'}}
              >
                {busy ? 'Running…' : 'Clear Cache'}
              </button>
              <div className="w-full" />
              {actionMsg && <div className="text-xs mt-1" style={{color:'#9CA3AF'}}>{actionMsg}</div>}
              {ngResult && ngResult.events && (
                <div className="text-xs mt-1" style={{color:'#8B93A6'}}>
                  Backfill result: processed {ngResult.events.processed}, updated {ngResult.events.updated}, withMatch {ngResult.events.withMatch}, noMatch {ngResult.events.noMatch}, distinct genres {ngResult.events.distinctGenresAdded}
                </div>
              )}
              {coverageResult && coverageResult.totals && (
                <div className="text-xs mt-1" style={{color:'#8B93A6'}}>
                  Coverage: raw {coverageResult.totals.coverageRawPct}% • norm {coverageResult.totals.coverageNormalizedPct}% • events {coverageResult.totals.events} • unique artists {coverageResult.totals.uniqueArtistsRaw}
                </div>
              )}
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
            <div className="flex items-center justify-between mb-3">
              <h2 className="text-xl" style={{color:'#DADADA'}}>Ingestion Queue</h2>
              <div className="flex items-center gap-2">
                <button
                  title="Re-enqueue Toronto (Canada) with high priority (may skip if fetched <6h ago)."
                  onClick={async ()=>{
                    try {
                      setBusy(true); setActionMsg('');
                      const r = await fetch('/api/admin/requeue-city', { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ city: 'Toronto', country: 'Canada', priority: 99 }) });
                      const j = await r.json();
                      if (!r.ok || j.ok === false) throw new Error(j.error || 'Failed');
                      setActionMsg('Toronto queued');
                    } catch (e) { setActionMsg(`Toronto queue error: ${e.message}`); }
                    finally { setBusy(false); }
                  }}
                  className="px-2 py-1 rounded text-xs"
                  style={{background:'#0f1420', color:'#DADADA', border:'1px solid rgba(0,255,255,0.25)'}}
                >
                  Toronto now
                </button>
              </div>
            </div>
            <div className="text-sm mb-2" style={{color:'#9CA3AF'}}>
              {Object.entries(data.queue.countsByStatus || {}).map(([k,v]) => (
                <span key={k} className="mr-3">{k}: {v}</span>
              ))}
            </div>
            {Array.isArray(data.queue.recentErrors) && data.queue.recentErrors.length > 0 && (
              <div className="mt-2">
                <div className="text-sm mb-1" style={{color:'#d39292'}}>Recent errors</div>
                <div className="space-y-2">
                  {data.queue.recentErrors.map((e,i) => (
                    <div key={i} className="rounded p-2" style={{background:'#140c0c', border:'1px solid rgba(255,0,0,0.2)'}}>
                      <div className="flex items-center justify-between">
                        <div>
                          <div className="text-xs" style={{color:'#E6E6E6'}}>{e.city}, {e.country} • prio {e.priority}</div>
                          <div className="text-xs" style={{color:'#9CA3AF'}}>{e.errorMessage || 'Unknown error'}</div>
                          <div className="text-xs" style={{color:'#7a8aa0'}}>Updated: {e.updatedAt ? new Date(e.updatedAt).toLocaleString() : '—'}</div>
                        </div>
                        <button
                          onClick={async ()=>{
                            try {
                              await fetch('/api/admin/requeue-city', { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ city: e.city, country: e.country, priority: Math.max(50, (e.priority||90)) }) });
                              location.reload();
                            } catch (err) {}
                          }}
                          className="px-2 py-1 rounded text-xs"
                          style={{background:'#0f1420', color:'#DADADA', border:'1px solid rgba(0,255,255,0.2)'}}
                        >
                          Re-enqueue
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
            <div className="mt-6 pt-4 border-t" style={{borderColor:'rgba(0,255,255,0.15)'}}>
              <h3 className="text-lg mb-2" style={{color:'#DADADA'}}>URL / Title Checker</h3>
              <form onSubmit={runLookup} className="space-y-2">
                <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
                  <input value={lookupUrl} onChange={e=>setLookupUrl(e.target.value)} placeholder="Event URL" className="w-full px-2 py-1 rounded text-sm" style={{background:'#101522',color:'#E6E6E6',border:'1px solid rgba(0,255,255,0.2)'}} />
                  <input value={lookupTitle} onChange={e=>setLookupTitle(e.target.value)} placeholder="Title / Name" className="w-full px-2 py-1 rounded text-sm" style={{background:'#101522',color:'#E6E6E6',border:'1px solid rgba(0,255,255,0.2)'}} />
                  <input value={lookupCity} onChange={e=>setLookupCity(e.target.value)} placeholder="City (default Toronto)" className="w-full px-2 py-1 rounded text-sm" style={{background:'#101522',color:'#E6E6E6',border:'1px solid rgba(0,255,255,0.2)'}} />
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="submit"
                    title="Check if this event exists and matches artists/venue/date"
                    disabled={lookupLoading}
                    className="px-3 py-1 rounded text-sm"
                    style={{background:'#0f1420',color:'#DADADA',border:'1px solid rgba(0,255,255,0.25)'}}
                  >{lookupLoading ? 'Searching…' : 'Lookup'}</button>
                  {lookupErr && <div className="text-xs" style={{color:'#d39292'}}>{lookupErr}</div>}
                  {lookupResults && <div className="text-xs" style={{color:'#7a8aa0'}}>{lookupResults.count} result(s)</div>}
                </div>
              </form>
              {/* Show parsed link summary if present */}
              {lookupResults && lookupResults.parsed && (
                <div className="mt-3 p-2 rounded" style={{background:'#0f1420',border:'1px solid rgba(0,255,255,0.2)'}}>
                  <div className="text-xs mb-1" style={{color:'#9CA3AF'}}>Link parse</div>
                  <div className="text-xs" style={{color:'#8B93A6'}}>
                    {lookupResults.parsed.title ? (<div>Title: {lookupResults.parsed.title}</div>) : null}
                    {Array.isArray(lookupResults.parsed.artistNames) && lookupResults.parsed.artistNames.length ? (
                      <div>Artists: {lookupResults.parsed.artistNames.join(', ')}</div>
                    ) : null}
                    {(lookupResults.parsed.city || lookupResults.parsed.venueName) ? (
                      <div>Venue/City: {lookupResults.parsed.venueName || '—'} {lookupResults.parsed.city ? `• ${lookupResults.parsed.city}` : ''}</div>
                    ) : null}
                    {lookupResults.parsed.date ? (<div>Date: {new Date(lookupResults.parsed.date).toLocaleString()}</div>) : null}
                  </div>
                </div>
              )}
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
                          {(r.artistMatch || r.venueDateMatch) && (
                            <div className="mt-1 flex gap-2 text-[10px]">
                              {r.artistMatch && <span style={{background:'rgba(34,197,94,0.1)',border:'1px solid rgba(34,197,94,0.4)',color:'#86efac',padding:'1px 6px',borderRadius:8}}>Artist matched</span>}
                              {r.venueDateMatch && <span style={{background:'rgba(59,130,246,0.1)',border:'1px solid rgba(59,130,246,0.4)',color:'#93c5fd',padding:'1px 6px',borderRadius:8}}>Venue+date matched</span>}
                            </div>
                          )}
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
                                {Array.isArray(r.matchedArtists) && r.matchedArtists.length ? (<>
                                  <br/>matchedArtists: {r.matchedArtists.join(', ')}
                                </>) : null}
                              </div>
                            </details>
                          )}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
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

function CityProgressChip({ defaultCity, defaultCountry }) {
  const [s, setS] = useState(null);
  const [err, setErr] = useState(null);
  const city = defaultCity; const country = defaultCountry;
  useEffect(()=>{
    let live = true;
    async function load(){
      try {
        const p = new URLSearchParams({ city, country });
        const r = await fetch(`/api/admin/city-progress?${p.toString()}`);
        const j = await r.json(); if (!live) return;
        if (!r.ok || j.ok === false) throw new Error(j.error || 'Failed');
        setS(j); setErr(null);
      } catch(e){ if (!live) return; setErr(e.message); }
    }
    load(); const id = setInterval(load, 60_000); return ()=>{ live=false; clearInterval(id); };
  }, [city, country]);
  if (err) return <span title={`City progress error: ${err}`} className="text-xs" style={{color:'#d39292'}}>Toronto: error</span>;
  if (!s) return <span className="text-xs" style={{color:'#9CA3AF'}}>Toronto: …</span>;
  const st = s.queue?.status || 'unknown';
  const color = st==='completed'? '#86efac' : st==='processing' ? '#93c5fd' : st==='pending' ? '#fbbf24' : st==='error' ? '#f87171' : '#9CA3AF';
  const tt = `status: ${st} • retries: ${s.queue?.retries||0} • updated: ${s.queue?.updatedAt ? new Date(s.queue.updatedAt).toLocaleString() : '—'}\nupcoming: ${s.events?.upcoming||0} • +24h: ${s.events?.added24h||0}`;
  return (
    <span title={tt} className="px-2 py-1 rounded text-xs" style={{border:'1px solid rgba(0,255,255,0.25)', color:'#DADADA', background:'#0f1420'}}>
      Toronto: <span style={{color}}>{st}</span> • {s.events?.upcoming||0} upcoming
    </span>
  );
}

function CityProgressInline({ city, country }) {
  const [s, setS] = useState(null);
  const [err, setErr] = useState(null);
  useEffect(()=>{
    let live = true;
    async function load(){
      try {
        const p = new URLSearchParams({ city, country });
        const r = await fetch(`/api/admin/city-progress?${p.toString()}`);
        const j = await r.json(); if (!live) return;
        if (!r.ok || j.ok === false) throw new Error(j.error || 'Failed');
        setS(j); setErr(null);
      } catch(e){ if (!live) return; setErr(e.message); }
    }
    load(); const id = setInterval(load, 60_000); return ()=>{ live=false; clearInterval(id); };
  }, [city, country]);
  if (err) return <div className="text-xs" style={{color:'#d39292'}}>Error: {err}</div>;
  if (!s) return <div className="text-xs" style={{color:'#9CA3AF'}}>Loading…</div>;
  const st = s.queue?.status || 'unknown';
  const color = st==='completed'? '#86efac' : st==='processing' ? '#93c5fd' : st==='pending' ? '#fbbf24' : st==='error' ? '#f87171' : '#9CA3AF';
  return (
    <div className="text-xs" style={{color:'#9CA3AF'}}>
      <div>
        <span>{city}</span>: <span style={{color}}>{st}</span>
      </div>
      <div>Upcoming: {s.events?.upcoming||0} • +24h: {s.events?.added24h||0}</div>
      <div>Last upd: {s.events?.lastUpdatedAt ? `${new Date(s.events.lastUpdatedAt).toLocaleTimeString()} (${formatAgo(s.events.lastUpdatedAt)})` : '—'}</div>
    </div>
  );
}
