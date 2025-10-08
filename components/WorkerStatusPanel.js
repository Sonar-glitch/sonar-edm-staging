import React, { useEffect, useState } from 'react';

export default function WorkerStatusPanel(){
  const [data,setData]=useState(null);
  const [conn,setConn]=useState(null);
  const [loading,setLoading]=useState(true);
  const [error,setError]=useState(null);
  const refresh=async()=>{
    try {
      setLoading(true);
      const [ws,pc]=await Promise.all([
        fetch('/api/admin/worker-status').then(r=>r.json()),
        fetch('/api/admin/provider-connectivity').then(r=>r.json())
      ]);
      setData(ws); setConn(pc); setError(null);
    } catch(e){ setError(e.message); }
    finally{ setLoading(false); }
  };
  useEffect(()=>{ refresh(); const id=setInterval(refresh,15000); return ()=>clearInterval(id); },[]);
  if(loading && !data) return <div>Loading worker status...</div>;
  if(error) return <div style={{color:'red'}}>Worker status error: {error}</div>;
  if(!data) return <div>No worker data.</div>;
  const workers=data.workers||[];
  return <div className="worker-status-panel">
    <h3>Ingestion Workers</h3>
    <div style={{display:'flex',gap:'1rem',flexWrap:'wrap'}}>
      {workers.map(w=>{
        const age=(Date.now()-new Date(w.lastSeen).getTime())/1000;
        const stale=age>120;
        return <div key={w.id} style={{border:'1px solid #ccc',padding:'0.75rem',width:300,background:stale?'#fff5f5':'#f8f9fb'}}>
          <strong>{w.id}</strong> {stale && <span style={{color:'red'}}>STALE</span>}<br/>
          <small>lastSeen: {w.lastSeen}</small><br/>
          <small>loopDuration: {w.lastLoopDurationMs} ms</small><br/>
          <small>sinceStart: {Math.round(w.uptimeMinutes)} min</small><br/>
          <small>cycles: {w.totalLoops}</small><br/>
          <small>saved: {w.upsertsSaved} upd: {w.upsertsUpdated} dupKeys: {w.duplicateKeyErrors}</small><br/>
          {w.runtime && w.runtime.mismatch && <div style={{color:'orange'}}>Runtime mismatch (env:{String(w.runtime.envEnabled)} db:{String(w.runtime.runtimeEnabled)})</div>}
        </div>;
      })}
    </div>
    <h4 style={{marginTop:'1rem'}}>Provider Connectivity</h4>
    {conn && <div style={{display:'flex',gap:'1rem'}}>
      {Object.entries(conn.providers||{}).map(([k,v])=> <div key={k} style={{border:'1px solid #ddd',padding:'0.5rem'}}>
        <strong>{k}</strong><br/>
        {v.ok? <span style={{color:'green'}}>OK</span>:<span style={{color:'red'}}>DOWN</span>}<br/>
        {v.latencyMs!=null && <small>{v.latencyMs} ms</small>}<br/>
        {v.status && <small>HTTP {v.status}</small>}
      </div>)}
    </div>}
    <button style={{marginTop:'1rem'}} onClick={refresh}>Refresh Now</button>
  </div>;
}
