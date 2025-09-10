import { useEffect, useState } from 'react';

export default function UserEventSuggestForm({ onSuccess }) {
  const [form, setForm] = useState({ title: '', date: '', venueName: '', city: '', flyerUrl: '', ticketUrl: '', notes: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [ok, setOk] = useState(false);
  const [linkStatus, setLinkStatus] = useState({ state: 'idle' });
  const [venueHints, setVenueHints] = useState([]);

  // Basic venue auto-hints (client-side) — could be replaced by a real venues API later
  useEffect(() => {
    const q = form.venueName.trim().toLowerCase();
    if (!q) { setVenueHints([]); return; }
    const presets = [
      'Coda Toronto', 'Coda Philly', 'Echostage', 'Stereo Montreal', 'Hï Ibiza', 'Berghain', 'Fabric London', 'Ministry of Sound', 'Exchange LA', 'Zouk Singapore'
    ];
    setVenueHints(presets.filter(v => v.toLowerCase().includes(q)).slice(0,5));
  }, [form.venueName]);

  const validateLink = async (url) => {
    if (!url) { setLinkStatus({ state: 'idle' }); return; }
    try {
      setLinkStatus({ state: 'checking' });
      const resp = await fetch('/api/events/validate-link', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ url }) });
      const data = await resp.json();
      if (resp.ok && data.isValid) setLinkStatus({ state: 'ok', details: data });
      else setLinkStatus({ state: 'bad', details: data });
    } catch (e) { setLinkStatus({ state: 'bad', details: { error: e.message } }); }
  };

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true); setError(null); setOk(false);
    try {
      if (form.ticketUrl && linkStatus.state !== 'ok') {
        // enforce valid event link before submit
        await validateLink(form.ticketUrl);
        if (linkStatus.state !== 'ok') throw new Error('Please provide a valid event/ticket link');
      }
      const resp = await fetch('/api/events/submit', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(form)
      });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data?.message || data?.error || 'Submit failed');
      setOk(true);
      setForm({ title: '', date: '', venueName: '', city: '', flyerUrl: '', ticketUrl: '', notes: '' });
      onSuccess && onSuccess(data);
    } catch (e) { setError(e.message); }
    finally { setBusy(false); }
  };

  return (
    <form onSubmit={submit} className="space-y-3">
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        <input className="input input-bordered w-full" placeholder="Event title" value={form.title} onChange={e=>setForm({...form, title:e.target.value})} required />
        <input className="input input-bordered w-full" type="datetime-local" value={form.date} onChange={e=>setForm({...form, date:e.target.value})} required />
        <div className="relative">
          <input className="input input-bordered w-full" placeholder="Venue name" value={form.venueName} onChange={e=>setForm({...form, venueName:e.target.value})} required />
          {venueHints.length > 0 && (
            <ul className="absolute z-10 mt-1 w-full bg-base-200 rounded-box shadow">
              {venueHints.map(v => (
                <li key={v}>
                  <button type="button" className="btn btn-ghost btn-sm w-full justify-start" onClick={()=>{ setForm({...form, venueName: v}); setVenueHints([]); }}>{v}</button>
                </li>
              ))}
            </ul>
          )}
        </div>
        <input className="input input-bordered w-full" placeholder="City" value={form.city} onChange={e=>setForm({...form, city:e.target.value})} />
        <input className="input input-bordered w-full" placeholder="Flyer URL (optional)" value={form.flyerUrl} onChange={e=>setForm({...form, flyerUrl:e.target.value})} />
        <div>
          <input className={`input input-bordered w-full ${linkStatus.state==='ok' ? 'input-success' : linkStatus.state==='bad' ? 'input-error' : ''}`} placeholder="Ticket URL (required for verification)" value={form.ticketUrl} onChange={e=>{ setForm({...form, ticketUrl:e.target.value}); }} onBlur={e=>validateLink(e.target.value)} />
          <div className="text-xs mt-1">
            {linkStatus.state==='checking' && <span className="text-info">Validating link…</span>}
            {linkStatus.state==='ok' && <span className="text-success">Looks good ✅</span>}
            {linkStatus.state==='bad' && <span className="text-error">We couldn’t verify this as an event link</span>}
          </div>
        </div>
      </div>
      <textarea className="textarea textarea-bordered w-full" rows={3} placeholder="Notes (optional)" value={form.notes} onChange={e=>setForm({...form, notes:e.target.value})} />
      <button className={`btn btn-primary ${busy ? 'loading' : ''}`} disabled={busy}>Submit event</button>
      {error && <div className="text-red-500 text-sm">{error}</div>}
      {ok && <div className="text-green-600 text-sm">Thanks! We’ll review and publish it shortly.</div>}
    </form>
  );
}
