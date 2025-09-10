import { useState } from 'react';

export default function UserEventSuggestForm({ onSuccess }) {
  const [form, setForm] = useState({ title: '', date: '', venueName: '', city: '', flyerUrl: '', ticketUrl: '', notes: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [ok, setOk] = useState(false);

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true); setError(null); setOk(false);
    try {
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
        <input className="input input-bordered w-full" placeholder="Venue name" value={form.venueName} onChange={e=>setForm({...form, venueName:e.target.value})} required />
        <input className="input input-bordered w-full" placeholder="City" value={form.city} onChange={e=>setForm({...form, city:e.target.value})} />
        <input className="input input-bordered w-full" placeholder="Flyer URL (optional)" value={form.flyerUrl} onChange={e=>setForm({...form, flyerUrl:e.target.value})} />
        <input className="input input-bordered w-full" placeholder="Ticket URL (optional)" value={form.ticketUrl} onChange={e=>setForm({...form, ticketUrl:e.target.value})} />
      </div>
      <textarea className="textarea textarea-bordered w-full" rows={3} placeholder="Notes (optional)" value={form.notes} onChange={e=>setForm({...form, notes:e.target.value})} />
      <button className={`btn btn-primary ${busy ? 'loading' : ''}`} disabled={busy}>Submit event</button>
      {error && <div className="text-red-500 text-sm">{error}</div>}
      {ok && <div className="text-green-600 text-sm">Thanks! We’ll review and publish it shortly.</div>}
    </form>
  );
}
