import { useEffect, useState } from 'react';
import { getServerSession } from 'next-auth/next';
import { authOptions } from '../api/auth/[...nextauth]';
import { isAdmin } from '../../lib/admin';

export async function getServerSideProps(ctx) {
	const session = await getServerSession(ctx.req, ctx.res, authOptions);
	if (!session) return { redirect: { destination: '/api/auth/signin', permanent: false } };
	const ok = await isAdmin(session);
	if (!ok) return { notFound: true };
	return { props: {} };
}

function Tile({ title, value, sub }) {
	return (
		<div style={{ padding: 16, border: '1px solid #eee', borderRadius: 8 }}>
			<div style={{ fontSize: 12, color: '#666' }}>{title}</div>
			<div style={{ fontSize: 24, fontWeight: 600 }}>{value}</div>
			{sub && <div style={{ fontSize: 12, color: '#888', marginTop: 4 }}>{sub}</div>}
		</div>
	);
}

export default function PipelineDashboard() {
	const [health, setHealth] = useState(null);
	const [worker, setWorker] = useState(null);
	const [cities, setCities] = useState([]);
	const [loading, setLoading] = useState(true);
	const [error, setError] = useState(null);
	const [showCityDetail, setShowCityDetail] = useState(false);
	const [busy, setBusy] = useState(false);

	async function postJSON(url, body) {
		const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body||{}) });
		if (!r.ok) throw new Error(await r.text());
		return r.json();
	}

	async function handleResolve(city, action) {
		try {
			setBusy(true);
			await postJSON('/api/admin/resolve-city', { city, action });
			return await refresh();
		} finally {
			setBusy(false);
		}
	}

	async function handleAutoResolve() {
		try {
			setBusy(true);
			await postJSON('/api/admin/auto-resolve-queue', {});
			return await refresh();
		} finally {
			setBusy(false);
		}
	}

	async function refresh() {
		const [h, w, c] = await Promise.all([
			fetch('/api/admin/pipeline-health').then(r=>r.json()),
			fetch('/api/admin/worker-status').then(r=>r.json()),
			fetch('/api/admin/city-progress').then(r=>r.json())
		]);
		setHealth(h); setWorker(w); setCities(c?.cities || []);
	}

	useEffect(() => {
		let mounted = true;
		async function load() {
			try {
				await refresh();
				if (!mounted) return;
			} catch (e) {
				if (mounted) setError(e?.message || 'Load failed');
			} finally {
				if (mounted) setLoading(false);
			}
		}
		load();
		const id = setInterval(load, 30000);
		return () => { mounted = false; clearInterval(id); };
	}, []);

	if (loading) return <div style={{ padding: 24 }}>Loading pipeline…</div>;
	if (error) return <div style={{ padding: 24, color: 'crimson' }}>Error: {error}</div>;

	const totals = health?.totals || {}; 
	const queue = health?.queue || {}; 
	const toronto = health?.toronto || {};

	return (
		<div style={{ padding: 24, display: 'grid', gap: 16 }}>
			<h1 style={{ fontSize: 20, fontWeight: 600 }}>Ingestion Pipeline</h1>

			<div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 12 }}>
				<Tile title="Upcoming events" value={totals.upcomingEvents ?? 0} sub={`Populated cities: ${totals.populatedCities ?? 0}`} />
				<Tile title="Queue: pending" value={queue.pending ?? 0} sub={`processing: ${queue.processing ?? 0} • errors: ${queue.error ?? 0}`} />
				<Tile title="Worker" value={worker?.freshness || 'unknown'} sub={`${worker?.readiness?.ticketmaster ? 'ticketmaster ready' : 'no TM key'} • records: ${worker?.stats?.total ?? 0}`} />
				<Tile title="Toronto" value={`${toronto.events ?? 0} events`} sub={`${toronto.status || 'unknown'} • ${toronto.reason || ''} • ${toronto.hoursSinceRequest != null ? toronto.hoursSinceRequest + 'h' : ''}`} />
			</div>

			{/* Controls row restored + Auto-resolve */}
			<div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
				<button onClick={handleAutoResolve} disabled={busy} style={{ padding: '8px 12px' }}>
					{busy ? 'Resolving…' : 'Auto-Resolve Queue'}
				</button>
				<button onClick={() => setShowCityDetail(v => !v)} style={{ padding: '8px 12px' }}>
					{showCityDetail ? 'Hide City Details' : 'Show City Details'}
				</button>
			</div>

			<section>
				<h2 style={{ fontSize: 16, fontWeight: 600, margin: '16px 0 8px' }}>Top Cities</h2>
				<div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 8 }}>
					{cities.slice(0, 12).map(c => (
						<div key={c.city} style={{ border: '1px solid #eee', borderRadius: 8, padding: 12 }}>
							<div style={{ display:'flex', justifyContent:'space-between', alignItems:'center' }}>
								<div style={{ fontWeight: 600 }}>{c.city}</div>
								<div style={{ display:'flex', gap: 6 }}>
									<button onClick={() => handleResolve(c.city, 'requeue')} disabled={busy} style={{ padding: '4px 8px' }}>Requeue</button>
									{c.errorMessage && <button onClick={() => handleResolve(c.city, 'clear-error')} disabled={busy} style={{ padding: '4px 8px' }}>Clear Error</button>}

								</div>
							</div>
							<div style={{ fontSize: 12, color: '#555' }}>{c.upcomingEvents} upcoming</div>
							<div style={{ fontSize: 12, color: '#777' }}>{c.queueStatus} {c.hoursSinceRequest != null ? `• ${c.hoursSinceRequest}h` : ''}</div>
							{c.errorMessage && <div style={{ fontSize: 12, color: 'crimson' }}>error: {c.errorMessage}</div>}
						</div>
					))}
				</div>
			</section>

			<section>
				<h2 style={{ fontSize: 16, fontWeight: 600, margin: '16px 0 8px' }}>Oldest Pending (10)</h2>
				<div style={{ marginBottom: 8, fontSize: 12, color: '#666' }}>Summary only; expand for detailed city-wise actions.</div>
				{showCityDetail && (
					<div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: 8 }}>
						{health?.pending?.map((p, idx) => (
							<div key={`${p.city}-${idx}`} style={{ border: '1px solid #eee', borderRadius: 8, padding: 12 }}>
								<div style={{ display:'flex', justifyContent:'space-between', alignItems:'center' }}>
									<div style={{ fontWeight: 600 }}>{p.city}, {p.country}</div>
									<div style={{ display:'flex', gap: 6 }}>
										<button onClick={() => handleResolve(p.city, 'requeue')} disabled={busy} style={{ padding: '4px 8px' }}>Requeue</button>
										{(p.errorMessage || p.errorType) && (
											<button onClick={() => handleResolve(p.city, 'clear-error')} disabled={busy} style={{ padding: '4px 8px' }}>Clear Error</button>
										)}
									</div>
								</div>
								<div style={{ fontSize: 12, color: '#555' }}>reason: {p.reason} • {p.hoursSinceRequest}h</div>
								<div style={{ fontSize: 12, color: '#777' }}>priority: {p.priority} • status: {p.status} {p.provider ? `• ${p.provider}` : ''} {p.rateLimited ? '• rate limited' : ''}</div>
								{p.errorMessage && <div style={{ fontSize: 12, color: 'crimson' }}>error: {p.errorMessage}</div>}
							</div>
						))}
					</div>
				)}
			</section>
		</div>
	);
}

