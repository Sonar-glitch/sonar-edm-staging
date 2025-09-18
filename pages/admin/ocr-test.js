import { getServerSession } from 'next-auth/next';
import { authOptions } from '../api/auth/[...nextauth]';
import { isAdmin } from '../../lib/admin';
import { useState } from 'react';
import AdminTabs from '../../components/AdminTabs';

export async function getServerSideProps(ctx) {
  const session = await getServerSession(ctx.req, ctx.res, authOptions);
  if (!session) return { redirect: { destination: '/api/auth/signin', permanent: false } };
  const ok = await isAdmin(session);
  if (!ok) return { notFound: true };
  return { props: {} };
}

export default function OcrTestPage() {
  const [imageUrl, setImageUrl] = useState('');
  const [title, setTitle] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);
  const [error, setError] = useState(null);

  const run = async (e) => {
    e.preventDefault(); setBusy(true); setError(null); setResult(null);
    try {
      const r = await fetch('/api/ocr/test', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ imageUrl, title }) });
      const d = await r.json();
      if (!r.ok) throw new Error(d?.error || 'Failed');
      setResult(d);
    } catch (e) { setError(e.message); }
    finally { setBusy(false); }
  };

  return (
    <div className="max-w-3xl mx-auto p-4">
      <AdminTabs />
      <h1 className="text-2xl font-semibold mb-4">OCR test (per-use)</h1>
      <form onSubmit={run} className="space-y-3">
        <input className="input input-bordered w-full" placeholder="Poster image URL" value={imageUrl} onChange={e=>setImageUrl(e.target.value)} />
        <input className="input input-bordered w-full" placeholder="Optional: Event title" value={title} onChange={e=>setTitle(e.target.value)} />
        <button className={`btn btn-primary ${busy ? 'loading' : ''}`} disabled={busy}>Run OCR</button>
      </form>
      {error && <div className="text-red-500 mt-3">{error}</div>}
      {result && (
        <div className="mt-4 space-y-2">
          <div className="text-sm text-gray-400">OCR used: {String(result.ocrUsed)}</div>
          <div className="text-sm text-gray-400">Extracted text length: {result.textLen}</div>
          <div className="card bg-base-100 shadow">
            <div className="card-body">
              <h2 className="card-title">Artists</h2>
              {result.artists?.length ? (
                <ul className="list-disc ml-6">
                  {result.artists.map((a,i)=>(<li key={i}>{a.name} <span className="text-xs text-gray-400">({a.provenance}, {a.confidence})</span></li>))}
                </ul>
              ) : (<div className="text-sm">No artists inferred.</div>)}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
