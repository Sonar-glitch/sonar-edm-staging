import { getServerSession } from 'next-auth/next';
import { authOptions } from '../auth/[...nextauth]';
import { isAdmin } from '../../../lib/admin';
import { connectToDatabase } from '../../../lib/mongodb';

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

function norm(s) {
  return String(s||'').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g,' ').trim();
}

export default async function handler(req, res) {
  try {
    const session = await getServerSession(req, res, authOptions);
    if (!(await isAdmin(session))) return res.status(403).json({ ok:false, error:'Forbidden' });
    if (req.method !== 'GET') return res.status(405).json({ ok:false, error:'Method not allowed' });

    const apiKey = process.env.EDMTRAIN_API_KEY;
    if (!apiKey) return res.status(400).json({ ok:false, error:'EDMTRAIN_API_KEY not set' });

    const q = String(req.query.q || '').trim().toLowerCase();
    const { db } = await connectToDatabase();
    const control = db.collection('pipeline_control');
    const cacheId = 'edmtrain:locations';
    const maxAgeMs = Number(process.env.EDMTRAIN_LOCATIONS_CACHE_MS || (24 * 60 * 60 * 1000));
    const now = Date.now();
    let cached = await control.findOne({ _id: cacheId }).catch(()=>null);
    let data;
    if (cached && cached.data && cached.fetchedAt && (now - new Date(cached.fetchedAt).getTime() < maxAgeMs)) {
      data = cached.data;
    } else {
      data = await fetchJson(edmLocationsBase, { client: apiKey }, { apiKey });
      try {
        await control.updateOne(
          { _id: cacheId },
          { $set: { data, fetchedAt: new Date() } },
          { upsert: true }
        );
      } catch {}
    }
    const locs = Array.isArray(data?.locations) ? data.locations : (Array.isArray(data) ? data : (Array.isArray(data?.data) ? data.data : []));
    let rows = locs.map(li => ({
      id: li?.id || li?.locationId || li?.value,
      city: li?.city || li?.name || li?.title,
      country: li?.country || li?.countryCode,
      region: li?.region || li?.state || li?.province,
    })).filter(r => r.id != null);
    if (q) {
      rows = rows.filter(r => {
        const s = `${norm(r.city)} ${norm(r.country)} ${norm(r.region)} ${r.id}`;
        return s.includes(norm(q));
      });
    }
    return res.status(200).json({ ok:true, count: rows.length, locations: rows.slice(0, 200) });
  } catch (e) {
    return res.status(500).json({ ok:false, error: e.message });
  }
}
