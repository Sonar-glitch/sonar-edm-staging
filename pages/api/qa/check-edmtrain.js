import { connectToDatabase } from '@/lib/mongodb';

// Compare DB EDMTrain events vs live EDMTrain API for a city/date window
export default async function handler(req, res) {
  try {
    const city = String(req.query.city || 'Toronto');
    const days = Math.max(1, Math.min(60, parseInt(String(req.query.days || '30'))));
    const since = new Date();
    const until = new Date(Date.now() + days * 24 * 60 * 60 * 1000);
    const { db } = await connectToDatabase();

    // Pull current EDMTrain events from DB
    const dbEvents = await db.collection('events_unified')
      .find({
        date: { $gte: since },
        $or: [
          { 'venue.city': city },
          { city }
        ],
        $or: [
          { source: /edmtrain/i },
          { provider: /edmtrain/i }
        ]
      })
      .project({ name: 1, date: 1, url: 1, source: 1, provider: 1 })
      .toArray();

    const hasKey = !!process.env.EDMTRAIN_API_KEY;
    let live = [];
    let liveError = null;
    if (hasKey) {
      try {
        // Minimal EDMTrain fetch; adjust endpoint if needed for region/city filter
        const url = `https://edmtrain.com/api/events?location=toronto&startDate=${since.toISOString().slice(0,10)}&endDate=${until.toISOString().slice(0,10)}&client=${process.env.EDMTRAIN_API_KEY}`;
        const r = await fetch(url);
        if (r.ok) {
          const j = await r.json();
          live = (j?.data || j?.events || []).map((e) => ({
            name: e?.title || e?.name || '',
            date: e?.date || e?.startDate || null,
            url: e?.link || e?.url || null
          }));
        } else {
          liveError = `HTTP ${r.status}`;
        }
      } catch (err) {
        liveError = err.message;
      }
    }

    // Compare by normalized title + date (day)
    const norm = (s) => String(s || '').trim().toLowerCase().replace(/\s+/g, ' ');
    const day = (d) => (d ? new Date(d).toISOString().slice(0,10) : null);

    const dbKeySet = new Set(dbEvents.map((e) => `${norm(e.name)}|${day(e.date)}`));
    const missing = live.filter((e) => !dbKeySet.has(`${norm(e.name)}|${day(e.date)}`));

    res.status(200).json({
      city,
      windowDays: days,
      dbCount: dbEvents.length,
      liveCount: live.length,
      missingCount: missing.length,
      sampleMissing: missing.slice(0, 15),
      liveFetch: hasKey ? (liveError ? { ok: false, error: liveError } : { ok: true }) : { ok: false, reason: 'no EDMTRAIN_API_KEY' },
      timestamp: new Date().toISOString()
    });
  } catch (err) {
    res.status(500).json({ error: 'edmtrain-check-failed', message: err.message });
  }
}
