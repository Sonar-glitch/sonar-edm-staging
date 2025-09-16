import { useEffect, useState } from 'react';

export default function AdminEnvBanner() {
  const [info, setInfo] = useState(null);
  const [error, setError] = useState(null);
  const [open, setOpen] = useState(false);
  const [torBusy, setTorBusy] = useState(false);
  const [torMsg, setTorMsg] = useState('');

  useEffect(() => {
    let mounted = true;
    async function load() {
      try {
        const res = await fetch('/api/auth/env-status');
        const json = await res.json();
        if (!mounted) return;
        setInfo(json);
      } catch (e) {
        if (!mounted) return;
        setError(e.message);
      }
    }
    load();
    const id = setInterval(load, 60_000);
    return () => { mounted = false; clearInterval(id); };
  }, []);

  if (!info && !error) return null;

  const db = info?.mongodbDb || 'unknown';
  const expected = info?.expectedDbName || 'n/a';
  const strict = info?.allowDbNamePrefix ?? null;
  const dbOk = db && (db === expected || (strict && String(db).startsWith(String(strict))));

  const spotifyOk = Boolean(info?.spotifyClientIdSet) && Boolean(info?.spotifyClientSecretSet);
  const nextAuthOk = Boolean(info?.nextauthUrlSet);

  const bg = dbOk ? '#0ea5e9' : '#ef4444';
  const color = '#fff';
  const chip = (label, good) => (
    <span style={{
      display: 'inline-block',
      padding: '1px 6px',
      marginLeft: 6,
      borderRadius: 10,
      fontSize: 10,
      background: good ? 'rgba(255,255,255,0.2)' : 'rgba(0,0,0,0.25)',
      border: `1px solid ${good ? 'rgba(255,255,255,0.45)' : 'rgba(0,0,0,0.35)'}`
    }}>{label}</span>
  );

  return (
    <div style={{ position: 'sticky', top: 0, zIndex: 1000 }}>
      <div style={{ background: bg, color, fontSize: 12, padding: '4px 8px' }}>
        <div style={{ display:'flex', alignItems:'center', justifyContent:'center', gap:8, flexWrap:'wrap' }}>
          <div>
            <strong>DB:</strong> {db}
            {expected ? ` · expected: ${expected}` : ''}
            {strict ? ` · prefix: ${strict}` : ''}
            {chip(dbOk ? 'db OK' : 'db mismatch', dbOk)}
          </div>
          <div>
            <strong>App:</strong> {info?.appName || 'n/a'} {info?.nodeEnv ? `· ${info.nodeEnv}` : ''}
          </div>
          <div>
            <strong>Spotify:</strong> {chip('clientId', !!info?.spotifyClientIdSet)} {chip('secret', !!info?.spotifyClientSecretSet)}
          </div>
          <div>
            <strong>NextAuth:</strong> {chip('baseUrl', !!info?.nextauthUrlSet)}
          </div>
          {/* Compact action: Toronto now */}
          <button
            title="Re-enqueue Toronto (Canada) with high priority. Note: if Toronto was fetched <6h ago, the worker may skip due to cooloff."
            onClick={async ()=>{
              try {
                setTorBusy(true); setTorMsg('');
                const r = await fetch('/api/admin/requeue-city', { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ city: 'Toronto', country: 'Canada', priority: 99 }) });
                const j = await r.json();
                if (!r.ok || j.ok === false) throw new Error(j.error || 'Failed');
                setTorMsg('Toronto queued');
              } catch (e) {
                setTorMsg(`Toronto queue error: ${e.message}`);
              } finally { setTorBusy(false); }
            }}
            disabled={torBusy}
            style={{ marginLeft:8, padding:'1px 8px', fontSize:10, border:'1px solid rgba(255,255,255,0.5)', borderRadius:10, background:'transparent', color:'#fff', whiteSpace:'nowrap' }}
          >
            {torBusy ? 'Toronto…' : 'Toronto now'}
          </button>
          <button onClick={()=>setOpen(v=>!v)} style={{ marginLeft:8, padding:'1px 6px', fontSize:10, border:'1px solid rgba(255,255,255,0.5)', borderRadius:10, background:'transparent', color:'#fff' }}>
            {open ? 'Less' : 'More'}
          </button>
          {error ? <span style={{ marginLeft:6 }}><strong>Error:</strong> {error}</span> : null}
          {torMsg ? <span style={{ marginLeft:6, fontSize:10, opacity:0.9 }}>{torMsg}</span> : null}
        </div>
        {open && (
          <div style={{ marginTop:4, textAlign:'center', fontSize:11, opacity:0.95 }}>
            <div>Callback URL: {info?.expectedCallbackUrl || 'n/a'}</div>
            <div>Timestamp: {info?.timestamp || 'n/a'}</div>
          </div>
        )}
      </div>
      {(!spotifyOk || !nextAuthOk || !dbOk) && (
        <div style={{ background:'#1f2937', color:'#fef3c7', fontSize: 11, padding:'4px 8px', textAlign:'center', borderTop:'1px solid rgba(255,255,255,0.15)' }}>
          {(!spotifyOk) && 'Spotify not fully configured.'} {(!nextAuthOk) && ' NEXTAUTH_URL missing.'} {(!dbOk) && ' DB mismatch with expected.'}
        </div>
      )}
    </div>
  );
}
