import React, { useState } from 'react';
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

export default function QATicketmaster() {
  const [url, setUrl] = useState('');
  const [data, setData] = useState(null);
  const [err, setErr] = useState('');
  const [loading, setLoading] = useState(false);

  async function check() {
    setLoading(true); setErr(''); setData(null);
    try {
      const r = await fetch(`/api/qa/check-ticketmaster?url=${encodeURIComponent(url)}`);
      const j = await r.json();
      if (!r.ok || !j.ok) throw new Error(j.error || 'Lookup failed');
      setData(j);
    } catch (e) {
      setErr(e.message);
    } finally { setLoading(false); }
  }

  return (
    <div className="max-w-3xl mx-auto p-4">
      <div className="mb-4 flex items-center gap-3">
        <BackLink />
        <h1 className="text-2xl font-semibold">QA: Ticketmaster URL Checker</h1>
      </div>
      <div className="rounded p-4 mb-4" style={{background:'#0c0d14', border:'1px solid rgba(0,255,255,0.15)'}}>
        <div className="flex gap-2 items-center">
          <input value={url} onChange={e=>setUrl(e.target.value)} placeholder="Paste Ticketmaster event URL" className="flex-1 px-3 py-2 rounded" style={{background:'#0f1420', color:'#E6E6E6', border:'1px solid rgba(0,255,255,0.2)'}} />
          <button onClick={check} disabled={loading || !url} className="px-3 py-2 rounded" style={{background:'#0f1420', color:'#DADADA', border:'1px solid rgba(0,255,255,0.25)'}}>{loading ? 'Checking…' : 'Check'}</button>
        </div>
        {err && <div className="text-sm mt-2" style={{color:'#d39292'}}>{err}</div>}
      </div>
      {data && (
        <div className="rounded p-4" style={{background:'#0c0d14', border:'1px solid rgba(0,255,255,0.15)'}}>
          <div className="mb-2" style={{color:'#DADADA'}}>
            <div className="text-lg">{data.name}</div>
            <div className="text-xs" style={{color:'#9CA3AF'}}>{new Date(data.date).toLocaleString()} • {data.venue} • {data.city}</div>
          </div>
          <div className="grid grid-cols-2 gap-3 text-sm">
            <div><span style={{color:'#9CA3AF'}}>TM ID:</span> {data.tmId || '—'}</div>
            <div><span style={{color:'#9CA3AF'}}>Unified ID:</span> {data.unifiedId}</div>
            <div><span style={{color:'#9CA3AF'}}>EDM:</span> {String(data.edm)}</div>
            <div><span style={{color:'#9CA3AF'}}>Sold Out:</span> {String(data.isSoldOut)}</div>
            <div><span style={{color:'#9CA3AF'}}>Score:</span> {data.score}</div>
            <div><span style={{color:'#9CA3AF'}}>Classification:</span> {data.classification}</div>
          </div>
          <div className="mt-3">
            <div className="text-xs mb-1" style={{color:'#9CA3AF'}}>Artists</div>
            <div className="text-xs" style={{color:'#8B93A6'}}>{Array.isArray(data.artists) && data.artists.length ? data.artists.map(a => (typeof a === 'object' ? a.name : a)).join(' • ') : '—'}</div>
          </div>
          <div className="mt-3 grid grid-cols-2 gap-3">
            <div>
              <div className="text-xs mb-1" style={{color:'#9CA3AF'}}>normalizedGenres</div>
              <div className="text-xs" style={{color:'#8B93A6'}}>{(data.normalizedGenres||[]).join(' • ') || '—'}</div>
            </div>
            <div>
              <div className="text-xs mb-1" style={{color:'#9CA3AF'}}>rawGenres</div>
              <div className="text-xs" style={{color:'#8B93A6'}}>{(data.rawGenres||[]).join(' • ') || '—'}</div>
            </div>
          </div>
          <div className="mt-3">
            <div className="text-xs mb-1" style={{color:'#9CA3AF'}}>audioProfile</div>
            <pre className="text-xs p-2 rounded" style={{background:'#0f1420', color:'#BBD0E8', border:'1px solid rgba(0,255,255,0.1)'}}>{JSON.stringify(data.audioProfile || {}, null, 2)}</pre>
          </div>
          <div className="mt-3">
            <div className="text-xs mb-1" style={{color:'#9CA3AF'}}>Score breakdown</div>
            <pre className="text-xs p-2 rounded" style={{background:'#0f1420', color:'#BBD0E8', border:'1px solid rgba(0,255,255,0.1)'}}>{JSON.stringify(data.breakdown || [], null, 2)}</pre>
          </div>
        </div>
      )}
    </div>
  );
}
