import { connectToDatabase } from '../../../lib/mongodb';

export default async function handler(req, res) {
  try {
    const { app, format } = req.query;
    const { db } = await connectToDatabase();
    const query = {};
    if (app) query.app = app;
    const doc = await db.collection('kpi_snapshots')
      .find(query)
      .sort({ updatedAt: -1, date: -1 })
      .limit(1)
      .next();
    if (!doc) {
      return res.status(404).json({ success: false, error: 'NOT_FOUND', message: 'No KPI snapshot found' });
    }
    if (format === 'html' || req.headers['accept']?.includes('text/html')) {
      const s = doc.snapshot || {};
      const html = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>KPI Snapshot</title><style>body{font-family:system-ui,-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;padding:20px;line-height:1.4}.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:16px}.card{border:1px solid #e5e7eb;border-radius:10px;padding:16px}.muted{color:#6b7280;font-size:12px}h1{margin:0 0 12px 0;font-size:20px}h2{margin:0 0 8px 0;font-size:16px}.kpi{font-variant-numeric:tabular-nums}code,pre{background:#f8fafc;border:1px solid #e5e7eb;border-radius:6px;padding:10px;display:block;overflow:auto}</style></head><body><h1>KPI Snapshot ${doc.date? '('+doc.date+')':''}</h1><div class="muted">App: ${doc.app||'-'} • Updated: ${doc.updatedAt? new Date(doc.updatedAt).toISOString():'-'}</div><div class="grid" style="margin-top:16px"><div class="card"><h2>Upcoming Coverage</h2><div class="kpi">Total: ${s.upcoming?.totalUpcoming ?? '-'}</div><div class="kpi">With Lineup: ${s.upcoming?.withLineup ?? '-'}</div><div class="kpi">With Centroids: ${s.upcoming?.withCentroids ?? '-'}</div><div class="kpi">Centroids of All: ${s.upcoming?.centroidAvailabilityAllPct ?? 0}%</div><div class="kpi">Centroids of With-Lineup: ${s.upcoming?.centroidAvailabilityWithLineupPct ?? 0}%</div></div><div class="card"><h2>Audio Coverage</h2><div class="kpi">Artists (all): ${s.audio?.totalArtists ?? '-'}</div><div class="kpi">With Vector: ${s.audio?.withVec ?? '-'}</div><div class="kpi">Global %: ${s.audio?.pct ?? 0}%</div><div class="kpi">Lineup Unique: ${s.audio?.lineupUnique ?? '-'}</div><div class="kpi">Lineup With Vector: ${s.audio?.lineupWithVec ?? '-'}</div><div class="kpi">Lineup %: ${s.audio?.lineupPct ?? 0}%</div></div></div><h2 style="margin-top:20px">Raw JSON</h2><pre>${escapeHtml(JSON.stringify(s,null,2))}</pre></body></html>`;
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      return res.status(200).send(html);
    }
    return res.status(200).json({ success: true, latest: doc });
  } catch (e) {
    console.error('[API] kpis/latest error:', e);
    return res.status(500).json({ success: false, error: 'KPI_LATEST_FAILED', message: e.message });
  }
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}
