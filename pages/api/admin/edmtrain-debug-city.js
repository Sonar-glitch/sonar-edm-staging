import { getServerSession } from 'next-auth/next';
import { authOptions } from '../auth/[...nextauth]';
import { isAdmin } from '../../../lib/admin';
import { connectToDatabase as sharedConnect } from '../../../lib/mongodb';

const DB_NAME = process.env.MONGODB_DB || 'sonar';

function stripDiacritics(s) {
  try { return String(s || '').normalize('NFKD').replace(/[\u0300-\u036f]/g, ''); } catch { return String(s || ''); }
}
function normStr(s) {
  return stripDiacritics(String(s || ''))
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}
function computeEventKey({ name, date, venue }) {
  try {
    const day = new Date(date).toISOString().slice(0, 10);
    return `${day}|${normStr(venue?.name)}|${normStr(name)}`;
  } catch { return null; }
}

const edmEventsBase = process.env.EDMTRAIN_API_EVENTS || 'https://edmtrain.com/api/events';
const edmLocationsBase = process.env.EDMTRAIN_API_LOCATIONS || 'https://edmtrain.com/api/locations';

async function fetchJson(url, paramsA, paramsB) {
  const toQuery = (obj) => Object.entries(obj || {})
    .filter(([,v]) => v != null && v !== '')
    .map(([k,v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
    .join('&');
  const u1 = `${url}?${toQuery(paramsA||{})}`;
  const r1 = await fetch(u1);
  if (r1.ok) return await r1.json();
  if (paramsB) {
    const u2 = `${url}?${toQuery(paramsB)}`;
    const r2 = await fetch(u2);
    if (r2.ok) return await r2.json();
  }
  const txt = await r1.text().catch(()=> '');
  throw new Error(`Fetch failed ${r1.status}: ${txt}`);
}

function toUnified(e) {
  const dateStr = e?.date || e?.startDate || e?.start_time || null;
  const date = dateStr ? new Date(dateStr) : null;
  const artists = Array.isArray(e?.artists) ? e.artists.map(a => (typeof a === 'string' ? { name: a } : { name: a?.name || a?.artist || '' })) : [];
  const genres = Array.isArray(e?.genres) ? e.genres : [];
  const normalizedGenres = genres.map(g => String(g).toLowerCase());
  const location = (() => {
    const lat = Number(e?.venue?.latitude || e?.lat);
    const lon = Number(e?.venue?.longitude || e?.lon || e?.lng);
    if (Number.isFinite(lat) && Number.isFinite(lon)) return { type: 'Point', coordinates: [lon, lat] };
    return null;
  })();
  const mapped = {
    source: 'edmtrain',
    sourceId: String(e?.id || e?._id || e?.eventId || ''),
    name: e?.name || e?.title || 'Unnamed Event',
    url: e?.link || e?.url || '',
    images: e?.images || [],
    date,
    startTime: e?.start_time || null,
    endTime: e?.end_time || null,
    venue: {
      name: e?.venue?.name || e?.venue_name || '',
      address: e?.venue?.address || e?.address || '',
      city: e?.venue?.city || e?.city || '',
      state: e?.venue?.state || e?.state || '',
      country: e?.venue?.country || e?.country || '',
      postalCode: e?.venue?.postal_code || e?.postalCode || ''
    },
    location,
    genres,
    normalizedGenres,
    artists,
    description: e?.description || '',
    contributors: ['edmtrain'],
  };
  mapped.eventKey = computeEventKey(mapped);
  return mapped;
}

function normalizeCountry(s) {
  const v = (s || '').toString().trim().toLowerCase();
  if (!v) return v;
  if (['united states','usa','us'].includes(v)) return 'us';
  if (['canada','ca'].includes(v)) return 'ca';
  return v;
}

export default async function handler(req, res) {
  try {
    const session = await getServerSession(req, res, authOptions);
    if (!(await isAdmin(session))) return res.status(403).json({ ok:false, error: 'Forbidden' });

    const city = (req.query.city || req.body?.city || '').toString();
    const country = (req.query.country || req.body?.country || 'CA').toString();
    const q = (req.query.q || req.body?.q || '').toString().toLowerCase();
    const upsert = String(req.query.upsert ?? req.body?.upsert ?? 'false').toLowerCase() === 'true';
    if (!city) return res.status(400).json({ ok:false, error:'city required' });

    const apiKey = process.env.EDMTRAIN_API_KEY;
    if (!apiKey) return res.status(400).json({ ok:false, error:'EDMTRAIN_API_KEY not set' });

    // Resolve locationId
    let locData = await fetchJson(edmLocationsBase, { client: apiKey }, { apiKey });
    const locs = Array.isArray(locData?.locations) ? locData.locations : (Array.isArray(locData) ? locData : (Array.isArray(locData?.data) ? locData.data : []));
    const nc = normStr(city);
    const nco = normalizeCountry(country);
    let best = null;
    for (const li of locs) {
      const c = normStr(li.city || li.name || li.title || '');
      const co = normalizeCountry(li.country || li.countryCode || li.region || '');
      if (c === nc && (!nco || co === nco)) { best = li; break; }
      if (!best && c === nc) best = li;
    }
    if (!best) {
      for (const li of locs) {
        const c = normStr(li.city || li.name || li.title || '');
        if (c.includes(nc)) { best = li; break; }
      }
    }
    const locationId = best?.id || best?.locationId || best?.value || null;
    if (!locationId) return res.status(404).json({ ok:false, error:`No EDMtrain locationId for ${city}, ${country}`, sample: locs.slice(0,10) });

    // Fetch events (rate-limited, cached wrapper)
    let listRaw = [];
    let edmMeta = {};
    try {
      const edmtrain = require('../../../utils/edmtrainClient');
      const { data, source, attempts, stale, reason } = await edmtrain.fetchEvents({ locationIds: locationId, days: 30 });
      const payload = data;
      listRaw = Array.isArray(payload?.events) ? payload.events : (Array.isArray(payload) ? payload : (Array.isArray(payload?.data) ? payload.data : []));
      edmMeta = { source, attempts, stale: !!stale, reason: reason || null };
    } catch (e) {
      return res.status(502).json({ ok:false, error: e.message, locationId, meta: { edmtrain: edmMeta } });
    }
    const mapped = listRaw.map(toUnified);

    const { client } = await sharedConnect();
    const db = client.db(DB_NAME);
    const col = db.collection('events_unified');

    // Check existence and optional upsert
    const results = [];
    for (const m of mapped) {
      let exists = m.eventKey ? await col.findOne({ eventKey: m.eventKey }, { projection: { _id:1, eventKey:1, source:1, name:1, venue:1, date:1, url:1, urls:1 } }) : null;
      let upserted = false, updated = false;
      if (upsert && m.eventKey) {
        // First: correlate by link (exact URL present on url or urls)
        if (!exists && m.url) {
          const byUrl = await col.findOne({ $or: [ { url: m.url }, { urls: m.url } ] }, { projection: { _id:1, eventKey:1 } });
          if (byUrl && byUrl.eventKey) {
            m.eventKey = byUrl.eventKey;
            exists = byUrl;
          }
        }
        // Then: if still not found, correlate by same day+city and normalized name equality
        if (!exists && m.date && m.venue?.city) {
          const dayStart = new Date(m.date); dayStart.setUTCHours(0,0,0,0);
          const dayEnd = new Date(dayStart.getTime() + 24*60*60*1000);
          const cand = await col.find({
            date: { $gte: dayStart, $lt: dayEnd },
            'venue.city': m.venue.city
          }).project({ eventKey:1, name:1, venue:1, date:1 }).toArray();
          const nn = normStr(m.name);
          const hit = cand.find(c => normStr(c?.name) === nn);
          if (hit && hit.eventKey) {
            m.eventKey = hit.eventKey;
            exists = hit;
          }
        }
        const now = new Date();
        const urls = [m.url].filter(Boolean);
        const update = {
          $setOnInsert: { id: m.eventKey, createdAt: now },
          $set: {
            eventKey: m.eventKey, name: m.name, date: m.date ? new Date(m.date) : null,
            venue: m.venue, location: m.location || null,
            url: m.url || (exists?.url || null),
            artists: Array.isArray(m.artists) ? m.artists : [],
            artistList: Array.isArray(m.artists) ? m.artists.map(a=>a && a.name).filter(Boolean) : [],
            genres: Array.isArray(m.genres) ? m.genres.map(g=>String(g).toLowerCase()) : [],
            normalizedGenres: Array.isArray(m.normalizedGenres) ? m.normalizedGenres.map(g=>String(g).toLowerCase()) : [],
            source: exists?.source || 'edmtrain',
            sourceId: m.sourceId || exists?.sourceId || null,
            updatedAt: now,
          },
          $addToSet: {
            urls: { $each: urls },
            contributors: { $each: ['edmtrain'] }
          }
        };
        const r = await col.updateOne({ eventKey: m.eventKey }, update, { upsert: true });
        upserted = r.upsertedCount > 0;
        updated = r.matchedCount > 0 && r.modifiedCount > 0;
      }
      const nameLc = (m.name || '').toLowerCase();
      const matchesQ = q ? (nameLc.includes(q) || (m.venue?.name || '').toLowerCase().includes(q)) : null;
      results.push({ key: m.eventKey, name: m.name, date: m.date, city: m.venue?.city, url: m.url, exists: !!exists, upserted, updated, matchesQ });
    }

    const matched = q ? results.filter(r => r.matchesQ) : results;
  return res.status(200).json({ ok:true, city, country, locationId, count: results.length, matchedCount: matched.length, matched: matched.slice(0,10), sample: results.slice(0,10), meta:{ edmtrain: edmMeta } });
  } catch (e) {
    return res.status(500).json({ ok:false, error: e.message });
  }
}
