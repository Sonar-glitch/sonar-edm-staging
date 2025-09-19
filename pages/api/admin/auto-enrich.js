import { getServerSession } from 'next-auth/next';
import { authOptions } from '../auth/[...nextauth]';
import { isAdmin } from '../../../lib/admin';
import { connectToDatabase as sharedConnect } from '../../../lib/mongodb';

const DB_NAME = process.env.MONGODB_DB || 'sonar';

function upcomingMatchExpr(now) {
  const startOfTodayUtc = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  return {
    $or: [
      { startUtc: { $gte: now } },
      { date: { $gte: startOfTodayUtc } },
      { startLocal: { $gte: now } }
    ]
  };
}

export default async function handler(req, res) {
  try {
    // Auth: allow admin session OR admin key header/query
    let authed = false;
    try {
      const session = await getServerSession(req, res, authOptions);
      authed = await isAdmin(session);
    } catch {}
    if (!authed) {
      const key = req.headers['x-admin-key'] || req.query?.key || req.headers['x-api-key'];
      const envKey = process.env.ADMIN_API_KEY || process.env.ADMIN_DASHBOARD_API_KEY || process.env.NEXT_PUBLIC_ADMIN_API_KEY;
      if (envKey && key && String(key) === String(envKey)) authed = true;
    }
    if (!authed) return res.status(403).json({ ok: false, error: 'Forbidden' });

    const { client } = await sharedConnect();
    const db = client.db(DB_NAME);
    const eventsCol = db.collection('events_unified');
    const controlCol = db.collection('pipeline_control');

    const now = new Date();
    const cfg = await controlCol.findOne({ _id: 'autoEnrichKeeper' });
    const enabled = cfg?.enabled !== false; // default enabled
    const minIntervalSec = Number(cfg?.minIntervalSec || 180); // 3 minutes
    const lastRun = cfg?.lastRun ? new Date(cfg.lastRun) : null;
    if (!enabled) return res.status(200).json({ ok: true, enabled: false, skipped: true, reason: 'disabled' });
    if (lastRun && (Date.now() - lastRun.getTime()) < (minIntervalSec * 1000)) {
      return res.status(200).json({ ok: true, enabled: true, skipped: true, reason: 'cooldown', lastRun });
    }

    // Quick gap scan per source
    const agg = await eventsCol.aggregate([
      { $match: upcomingMatchExpr(now) },
      { $project: {
        source: { $ifNull: ['$source','unknown'] },
        hasNG: { $gt: [ { $size: { $ifNull: ['$normalizedGenres', []] } }, 0 ] },
        hasAP: {
          $or: [
            { $gt: [ { $size: { $objectToArray: { $ifNull: ['$musicApiData.audioProfile', {}] } } }, 0 ] },
            { $gt: [ { $size: { $objectToArray: { $ifNull: ['$soundProfile', {}] } } }, 0 ] }
          ]
        },
        artistCount: { $size: { $ifNull: ['$artists', []] } },
      }},
      { $group: {
        _id: '$source',
        total: { $sum: 1 },
        withNG: { $sum: { $cond: ['$hasNG', 1, 0] } },
        withAP: { $sum: { $cond: ['$hasAP', 1, 0] } },
        withArtists: { $sum: { $cond: [ { $gt: ['$artistCount', 0] }, 1, 0 ] } },
      }}
    ]).toArray();

    const perSource = (agg || []).map(r => ({
      source: String(r._id || 'unknown').toLowerCase(),
      missingNG: Math.max(0, (r.total||0) - (r.withNG||0)),
      missingAP: Math.max(0, (r.total||0) - (r.withAP||0)),
      noArtists: Math.max(0, (r.total||0) - (r.withArtists||0)),
      total: r.total||0,
    }));

    // Build plan: light budgets so we don’t overwhelm providers
  const plan = { genres: [], audio: [], artists: [] };
    for (const s of perSource) {
      if (s.missingNG > 0 && s.noArtists < s.total) {
        if (s.source.includes('edmtrain')) plan.genres.push({ type: 'edmtrain', limit: Math.min(1000, s.missingNG) });
        else plan.genres.push({ type: 'global', limit: Math.min(1000, s.missingNG) });
      }
      if (s.missingAP > 0) plan.audio.push({ limit: Math.min(400, s.missingAP) });
      if (s.noArtists > 0) plan.artists.push({ limit: Math.min(300, s.noArtists) });
    }

    // Invoke existing admin backfill endpoints using the current admin cookie
    const proto = req.headers['x-forwarded-proto'] || 'https';
    const host = req.headers['x-forwarded-host'] || req.headers.host;
    const base = `${proto}://${host}`;
    const cookie = req.headers.cookie || '';

  const results = { genres: [], audio: [], artists: [] };
    // Execute genre backfills (dedupe by type)
    const types = Array.from(new Set(plan.genres.map(g => g.type)));

    // 1) Spotify-first: backfill artist links (Spotify IDs) to improve downstream matching
    try {
      const r = await fetch(`${base}/api/admin/backfill-artist-links`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', cookie },
        body: JSON.stringify({ limit: 1500, upcomingOnly: true, overwrite: false, fillMissingArtists: true })
      });
      const j = await r.json();
      results.artists.push({ task: 'backfill-artist-links', ok: !!j?.ok, ...j });
    } catch (e) {
      results.artists.push({ task: 'backfill-artist-links', ok: false, error: e.message });
    }

    // 2) EveryNoise enrichment for artistGenres to increase NG yield
    try {
      const r = await fetch(`${base}/api/admin/backfill-artist-genres-everynoise`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', cookie },
        body: JSON.stringify({ limit: 500, dryRun: false, upcomingOnly: true })
      });
      const j = await r.json();
      results.genres.push({ type: 'everynoise-artist-genres', ok: !!j?.ok, ...j });
    } catch (e) {
      results.genres.push({ type: 'everynoise-artist-genres', ok: false, error: e.message });
    }
    for (const t of types) {
      try {
        if (t === 'edmtrain') {
          const r = await fetch(`${base}/api/admin/backfill-edmtrain-genres`, {
            method: 'POST', headers: { 'Content-Type': 'application/json', cookie },
            body: JSON.stringify({ limit: 1000, batchSize: 100, dryRun: false, upcomingOnly: true })
          });
          const j = await r.json();
          results.genres.push({ type: t, ok: !!j?.ok, ...j });
        } else {
          const r = await fetch(`${base}/api/admin/backfill-normalized-genres`, {
            method: 'POST', headers: { 'Content-Type': 'application/json', cookie },
            body: JSON.stringify({ limit: 1000, dryRun: false, upcomingOnly: true })
          });
          const j = await r.json();
          results.genres.push({ type: t, ok: !!j?.ok, ...j });
        }
      } catch (e) {
        results.genres.push({ type: t, ok: false, error: e.message });
      }
    }

    // Execute audio backfill once per run (global)
    if (plan.audio.length) {
      try {
        const r = await fetch(`${base}/api/admin/backfill-sound-profiles`, {
          method: 'POST', headers: { 'Content-Type': 'application/json', cookie },
          body: JSON.stringify({ limit: 400, dryRun: false })
        });
        const j = await r.json();
        results.audio.push({ ok: !!j?.ok, ...j });
      } catch (e) {
        results.audio.push({ ok: false, error: e.message });
      }
    }

    // Enrich missing artists (name-only → IDs/genres seed)
    if (plan.artists.length) {
      try {
        const r = await fetch(`${base}/api/admin/enrich-missing-artists`, {
          method: 'POST', headers: { 'Content-Type': 'application/json', cookie },
          body: JSON.stringify({ limit: 300 })
        });
        const j = await r.json();
        results.artists.push({ ok: !!j?.ok, ...j });
      } catch (e) {
        results.artists.push({ ok: false, error: e.message });
      }
    }

    // Spotify links already handled first

    const summary = {
      perSource,
  invoked: { genres: types, audio: plan.audio.length > 0, artists: plan.artists.length > 0 },
      results,
      at: new Date().toISOString(),
    };
    await controlCol.updateOne(
      { _id: 'autoEnrichKeeper' },
      { $set: { enabled: true, lastRun: new Date(), lastSummary: summary } },
      { upsert: true }
    );

    return res.status(200).json({ ok: true, enabled: true, summary });
  } catch (e) {
    return res.status(500).json({ ok: false, error: e.message });
  }
}
