import React, { useEffect, useState } from 'react';
import { useSession } from 'next-auth/react';

export default function AdminMonitor(){
  const { status } = useSession();
  const [usage,setUsage]=useState(null); const [logs,setLogs]=useState(null); const [loading,setLoading]=useState(false);
  const fetchUsage= async()=>{ try{ const r=await fetch('/api/admin/edmtrain-usage'); if(r.ok){ setUsage(await r.json()); } } catch{} };
  const fetchLogs= async()=>{ try{ setLoading(true); const r=await fetch('/api/admin/edmtrain-logs?limit=120'); if(r.ok){ const j=await r.json(); if(j.ok) setLogs(j); } } finally { setLoading(false);} };
  useEffect(()=>{ if(status==='authenticated') fetchUsage(); },[status]);
  if(status!=='authenticated') return null;
  return <div style={{padding:'1.5rem', fontFamily:'system-ui, sans-serif'}}>
    <h1 style={{fontSize:'1.4rem', fontWeight:700}}>Admin Monitor</h1>
    <div style={{display:'flex', gap:'1rem', flexWrap:'wrap', marginTop:'1rem'}}>
      <button onClick={fetchUsage} style={btn}>Refresh Usage</button>
      <button onClick={fetchLogs} disabled={loading} style={btn}>{loading? 'Loading Logs…':'Fetch Logs'}</button>
    </div>
    {usage && <pre style={pre}>Usage\n{JSON.stringify(usage,null,2)}</pre>}
    {logs && <div style={{marginTop:'1rem'}}><h3 style={{margin:'0 0 .5rem'}}>Recent Logs</h3><div style={{maxHeight:300, overflow:'auto', fontSize:11, background:'#111', padding:8, borderRadius:8}}>{(logs.logs||[]).map(l=> <div key={l.ts+'-'+l.action}>{new Date(l.ts).toISOString()} {l.action} {l.source||''} {l.reason||''} {l.error? ('ERR='+l.error): ''}</div>)}</div></div>}
  </div>;
}

const btn={background:'#222', color:'#fff', padding:'6px 14px', borderRadius:20, border:'1px solid #444', cursor:'pointer', fontSize:12};
const pre={background:'#0c0c15', color:'#cfd3dc', fontSize:11, padding:12, borderRadius:12, maxWidth:800, overflow:'auto', marginTop:'1rem'};
