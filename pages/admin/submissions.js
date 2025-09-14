import React, { useState } from 'react';
import { getServerSession } from 'next-auth/next';
import { authOptions } from '../api/auth/[...nextauth]';
import { isAdmin } from '../../lib/admin';
import { connectToDatabase as sharedConnect } from '../../lib/mongodb';
import BackLink from '../../components/BackLink';

const DB_NAME = process.env.MONGODB_DB || 'sonar';

export async function getServerSideProps(ctx) {
  const session = await getServerSession(ctx.req, ctx.res, authOptions);
  if (!session) return { redirect: { destination: '/api/auth/signin', permanent: false } };
  const ok = await isAdmin(session);
  if (!ok) return { notFound: true };
  const { client } = await sharedConnect();
  const db = client.db(DB_NAME);
  const pending = await db.collection('user_event_submissions')
    .find({ status: 'pending_review' })
    .sort({ createdAt: -1 })
    .limit(100)
    .toArray();
  return { props: { pending: JSON.parse(JSON.stringify(pending)) } };
}

export default function SubmissionsAdmin({ pending }) {
  const [selected, setSelected] = useState(()=>new Set());
  const toggle = (id) => setSelected(prev => { const n = new Set(prev); n.has(id) ? n.delete(id) : n.add(id); return n; });
  const selectAll = () => setSelected(new Set(pending.map(p=>p._id)));
  const clearAll = () => setSelected(new Set());
  const approve = async (id) => {
    await fetch('/api/admin/submissions/approve', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id }) });
  };
  const reject = async (id) => {
    await fetch('/api/admin/submissions/reject', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id }) });
  };
  const approveBatch = async () => { for (const id of selected) await approve(id); location.reload(); };
  const rejectBatch = async () => { for (const id of selected) await reject(id); location.reload(); };

  return (
    <div className="max-w-6xl mx-auto p-4">
      <div className="mb-4">
        <div className="flex items-center gap-3 mb-3">
          <BackLink />
          <h1 className="text-2xl font-semibold">TIKO admin control</h1>
        </div>
        <div className="flex gap-2">
          <a href="/admin/pipeline" className="px-3 py-2 rounded-md text-sm" style={{background:'#0f1420',color:'#DADADA',border:'1px solid rgba(0,255,255,0.2)'}}>Pipeline Health</a>
          <a href="/admin/submissions" className="px-3 py-2 rounded-md text-sm" style={{background:'linear-gradient(90deg, rgba(0,207,255,0.25), rgba(255,0,204,0.25))',color:'#E6E6E6',border:'1px solid rgba(0,255,255,0.25)'}}>Event Approvals</a>
        </div>
      </div>
      <div className="flex gap-2 mb-4">
        <button onClick={selectAll} className="px-3 py-2 rounded-md text-sm" style={{background:'#0f1420',color:'#DADADA',border:'1px solid rgba(0,255,255,0.2)'}}>Select all</button>
        <button onClick={clearAll} className="px-3 py-2 rounded-md text-sm" style={{background:'#1a1f2e',color:'#DADADA',border:'1px solid rgba(255,255,255,0.12)'}}>Clear</button>
        <button onClick={approveBatch} disabled={selected.size===0} className="px-3 py-2 rounded-md text-sm" style={{background:selected.size===0?'#17334a':'linear-gradient(90deg, rgba(0,207,255,0.25), rgba(255,0,204,0.25))',color:'#E6E6E6',border:'1px solid rgba(0,255,255,0.25)'}}>Approve selected</button>
        <button onClick={rejectBatch} disabled={selected.size===0} className="px-3 py-2 rounded-md text-sm" style={{background:selected.size===0?'#2b2226':'#7a1128',color:'#fff',border:'1px solid rgba(255,0,0,0.25)'}}>Reject selected</button>
      </div>
      {pending.length === 0 && <div className="alert alert-info">No pending items.</div>}
      <div className="grid grid-cols-1 gap-3">
        {pending.map(item => (
          <div key={item._id} className="rounded-md p-3" style={{background:'#0c0d14', border:'1px solid rgba(0,255,255,0.15)'}}>
            <div className="flex items-start gap-3">
              <input type="checkbox" checked={selected.has(item._id)} onChange={()=>toggle(item._id)} className="mt-1" />
              <div className="flex-1">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-3">
                    <div className="text-sm" style={{color:'#9CA3AF'}}>{new Date(item.startUtc).toLocaleString()}</div>
                    <div className="text-sm" style={{color:'#DADADA'}}>{item.venue?.name}{item.venue?.city ? `, ${item.venue.city}` : ''}</div>
                  </div>
                  <div className="flex gap-2">
                    <button onClick={() => approve(item._id)} className="px-2 py-1 rounded text-xs" style={{background:'linear-gradient(90deg, rgba(0,207,255,0.25), rgba(255,0,204,0.25))',color:'#E6E6E6',border:'1px solid rgba(0,255,255,0.25)'}}>Approve</button>
                    <button onClick={() => reject(item._id)} className="px-2 py-1 rounded text-xs" style={{background:'#7a1128',color:'#fff',border:'1px solid rgba(255,0,0,0.25)'}}>Reject</button>
                  </div>
                </div>
                {item.title && <div className="text-base font-semibold" style={{color:'#DADADA'}}>{item.title}</div>}
                {item.venue?.address && <div className="text-xs" style={{color:'#8B93A6'}}>{item.venue.address}</div>}
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  {Array.isArray(item.artists) && item.artists.map(a => (
                    <span key={a} className="px-2 py-1 rounded-full text-xs" style={{background:'#111827', color:'#9bd3ff', border:'1px solid rgba(0,207,255,0.25)'}}>{a}</span>
                  ))}
                  {Array.isArray(item.genres) && item.genres.map(g => (
                    <span key={g} className="px-2 py-1 rounded-full text-xs" style={{background:'#0b1220', color:'#00FFFF', border:'1px solid rgba(0,255,255,0.2)'}}>{g}</span>
                  ))}
                </div>
                <div className="mt-2 flex flex-wrap items-center gap-3 text-xs">
                  {item.tickets?.ticketUrl && <a className="link" href={item.tickets.ticketUrl} target="_blank" rel="noreferrer">Ticket</a>}
                  {item.links?.spotify && <a className="link" href={item.links.spotify} target="_blank" rel="noreferrer">Spotify</a>}
                  {item.links?.soundcloud && <a className="link" href={item.links.soundcloud} target="_blank" rel="noreferrer">SoundCloud</a>}
                  {item.links?.other && <a className="link" href={item.links.other} target="_blank" rel="noreferrer">Other</a>}
                </div>
                {item.autoFilled && (
                  <div className="mt-2 flex flex-wrap items-center gap-2 text-xs" style={{color:'#9CA3AF'}}>
                    {/* Show a checkbox only for fields that were auto-filled */}
                    {item.autoFilled.title && <label className="flex items-center gap-1"><input type="checkbox" checked readOnly /> Title</label>}
                    {item.autoFilled.venueName && <label className="flex items-center gap-1"><input type="checkbox" checked readOnly /> Venue</label>}
                    {item.autoFilled.address && <label className="flex items-center gap-1"><input type="checkbox" checked readOnly /> Address</label>}
                    {item.autoFilled.date && <label className="flex items-center gap-1"><input type="checkbox" checked readOnly /> Date</label>}
                    {item.autoFilled.startTime && <label className="flex items-center gap-1"><input type="checkbox" checked readOnly /> Start</label>}
                    {item.autoFilled.endTime && <label className="flex items-center gap-1"><input type="checkbox" checked readOnly /> End</label>}
                    {item.autoFilled.artists && <label className="flex items-center gap-1"><input type="checkbox" checked readOnly /> Artists</label>}
                    {item.autoFilled.genres && <label className="flex items-center gap-1"><input type="checkbox" checked readOnly /> Genres</label>}
                  </div>
                )}
                <div className="mt-2 text-xs" style={{color:'#8B93A6'}}>Submitted by: {item.submittedBy?.email || 'anonymous'}</div>
              </div>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
