import { useEffect, useState } from 'react';
import BackLink from '../../components/BackLink';

export default function MySubmissionsAnon() {
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    (async () => {
      try {
        const r = await fetch('/api/events/my-submissions-anon');
        const d = await r.json();
        setItems(d.items || []);
      } catch {
        setItems([]);
      } finally { setLoading(false); }
    })();
  }, []);

  return (
    <div className="max-w-3xl mx-auto p-4">
      <BackLink />
      <h1 className="text-xl font-semibold mb-3">My submissions (this device)</h1>
      {loading && <div className="text-sm opacity-70">Loading…</div>}
      {!loading && items.length === 0 && <div className="text-sm opacity-70">No recent submissions found.</div>}
      <div className="space-y-2 mt-2">
        {items.map(it => (
          <div key={it._id} className="rounded-md p-3" style={{background:'#0c0d14', border:'1px solid rgba(0,255,255,0.15)'}}>
            <div className="text-sm" style={{color:'#DADADA'}}>{it.title || '(untitled)'}</div>
            <div className="text-xs" style={{color:'#9CA3AF'}}>{new Date(it.startUtc).toLocaleString()} — {it.venue?.name}{it.venue?.city ? `, ${it.venue.city}` : ''}</div>
            {it.tickets?.ticketUrl && <div className="text-xs"><a className="link" href={it.tickets.ticketUrl} target="_blank" rel="noreferrer">Ticket</a></div>}
            <div className="text-xs" style={{color:'#9CA3AF'}}>Status: {it.status}</div>
          </div>
        ))}
      </div>
    </div>
  );
}
