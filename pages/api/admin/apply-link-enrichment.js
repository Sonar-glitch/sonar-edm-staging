import { getServerSession } from 'next-auth/next';
import { authOptions } from '../auth/[...nextauth]';
import { isAdmin } from '../../../lib/admin';
import { connectToDatabase as sharedConnect } from '../../../lib/mongodb';
import { validateEventLink } from '../../../lib/eventLinkValidator';

const DB_NAME = process.env.MONGODB_DB || 'sonar';

function detectContributor(url='') {
  const h = (()=>{ try { return new URL(url).hostname.replace(/^www\./,'').toLowerCase(); } catch { return ''; } })();
  if (h.includes('edmtrain')) return 'edmtrain';
  if (h.includes('ticketmaster')) return 'ticketmaster';
  if (h.includes('ra.co') || h.includes('residentadvisor')) return 'resident-advisor';
  if (h.includes('eventbrite')) return 'eventbrite';
  if (h.includes('dice.fm')) return 'dice';
  return null;
}

// Simple baseline from genres (same mapping as recompute-event-audio)
const GENRE_AUDIO_BASELINES = [
  { re: /house|tech house|deep house/i, a: { energy: 0.65, danceability: 0.8, valence: 0.55 } },
  { re: /techno|hard techno/i, a: { energy: 0.85, danceability: 0.65, valence: 0.35 } },
  { re: /trance|psytrance/i, a: { energy: 0.8, danceability: 0.65, valence: 0.5 } },
  { re: /dubstep|bass|dnb|drum/i, a: { energy: 0.9, danceability: 0.6, valence: 0.3 } },
  { re: /progressive/i, a: { energy: 0.7, danceability: 0.7, valence: 0.6 } },
  { re: /electro/i, a: { energy: 0.8, danceability: 0.7, valence: 0.45 } },
  { re: /edm/i, a: { energy: 0.75, danceability: 0.75, valence: 0.55 } },
];
function baselineFromGenres(genres) {
  const gs = Array.isArray(genres) ? genres.map(g => String(g).toLowerCase()) : [];
  if (!gs.length) return null;
  const hits = GENRE_AUDIO_BASELINES.filter(m => gs.some(g => m.re.test(g)));
  if (!hits.length) return { energy: 0.7, danceability: 0.7, valence: 0.5 };
  const sum = hits.reduce((acc, m) => ({
    energy: acc.energy + m.a.energy,
    danceability: acc.danceability + m.a.danceability,
    valence: acc.valence + m.a.valence,
  }), { energy: 0, danceability: 0, valence: 0 });
  const n = hits.length;
  return { energy: +(sum.energy/n).toFixed(2), danceability: +(sum.danceability/n).toFixed(2), valence: +(sum.valence/n).toFixed(2) };
}

export default async function handler(req, res) {
  try {
    const session = await getServerSession(req, res, authOptions);
    if (!(await isAdmin(session))) return res.status(403).json({ ok:false, error:'Forbidden' });
    if (!['POST','GET'].includes(req.method)) return res.status(405).json({ ok:false, error:'Method not allowed' });

    const q = req.method === 'GET' ? (req.query || {}) : (req.body || {});
    const url = String(q.url || '').trim();
    const overwrite = String(q.overwrite || 'false').toLowerCase() === 'true';
    if (!url) return res.status(400).json({ ok:false, error:'url required' });

    // Gather details from validator (genres, artists, canonical url)
    const v = await validateEventLink(url);
    if (!v?.isValid) return res.status(400).json({ ok:false, error:'url_not_valid_event', detail: v?.reason || null });
    const d = v.details || {};
    let genres = Array.isArray(d.genres) ? d.genres.map(g => String(g).toLowerCase()) : [];
    // Try to enrich genres from our artist index if none present
    if (!genres.length) {
      const names = Array.isArray(d.artistNames) ? d.artistNames : (Array.isArray(d.artists) ? d.artists.map(a => (typeof a === 'string' ? a : a?.name)).filter(Boolean) : []);
      const unique = Array.from(new Set(names.map(n => String(n).trim()).filter(Boolean)));
      const genreSet = new Set();
      const baseUrl = `${(req.headers['x-forwarded-proto']||'https')}://${req.headers.host}`;
      const getJSON = async (path) => {
        try { const r = await fetch(new URL(path, baseUrl).toString()); if (!r.ok) return null; return await r.json(); } catch { return null; }
      };
      for (const name of unique.slice(0, 6)) {
        const g = await getJSON(`/api/search/genres?q=${encodeURIComponent(name)}&mode=from-artist`);
        const items = Array.isArray(g?.items) ? g.items : [];
        items.slice(0, 6).forEach(x => genreSet.add(String(x).toLowerCase()))
      }
      if (genreSet.size) genres = Array.from(genreSet);
    }
    const canonical = d.canonicalUrl || url;
    const contributor = detectContributor(url);

    const { client } = await sharedConnect();
    const db = client.db(DB_NAME);
    const col = db.collection('events_unified');

    // Find by exact url or urls match (also try canonical)
    let doc = await col.findOne({ $or: [ { url }, { urls: url }, { url: canonical }, { urls: canonical } ] }, { projection: { _id:1, eventKey:1, name:1, venue:1, date:1, normalizedGenres:1, 'musicApiData.audioProfile':1 } });
    // Fallback: eventKey correlation if URL not present yet
    if (!doc && d?.eventKey) {
      doc = await col.findOne({ eventKey: d.eventKey }, { projection: { _id:1, eventKey:1, name:1, venue:1, date:1, normalizedGenres:1, 'musicApiData.audioProfile':1 } });
    }
    // Fallback: same-day + city + normalized name
    if (!doc && d?.dayKey && d?.normalized?.title) {
      const dayStart = new Date(d.dayKey + 'T00:00:00Z');
      const dayEnd = new Date(new Date(dayStart).getTime() + 24*60*60*1000);
      const candidates = await col.find({ date: { $gte: dayStart, $lt: dayEnd } }).project({ _id:1, name:1, venue:1, date:1, normalizedGenres:1, 'musicApiData.audioProfile':1 }).toArray();
      const norm = (s)=> String(s||'').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g,'').replace(/[^a-z0-9]+/g,' ').trim().replace(/\s+/g,' ');
      const hit = candidates.find(c => norm(c?.name) === d.normalized.title);
      if (hit) doc = hit;
    }
    if (!doc) return res.status(404).json({ ok:false, error:'event_not_found_for_url' });

    const $addToSet = { urls: { $each: Array.from(new Set([url, canonical].filter(Boolean))) } };
    if (contributor) $addToSet.contributors = { $each: [contributor] };

    const $set = { updatedAt: new Date() };
    let appliedGenres = null, appliedAudio = null;
    if (genres.length && (overwrite || !Array.isArray(doc.normalizedGenres) || doc.normalizedGenres.length === 0)) {
      $set.normalizedGenres = Array.from(new Set(genres));
      $set['meta.genreProvenance'] = 'apply_link_enrichment';
      appliedGenres = $set.normalizedGenres;
    }
    const ap = baselineFromGenres(appliedGenres || doc.normalizedGenres || []);
    if (ap && (overwrite || !doc?.musicApiData?.audioProfile)) {
      $set['musicApiData.audioProfile'] = ap;
      $set['musicApiData.audioProfileProvenance'] = 'baseline_from_genres';
      appliedAudio = ap;
    }

    const update = { $set, $addToSet };
    const r = await col.updateOne({ _id: doc._id }, update);
    return res.status(200).json({ ok:true, updated: r.modifiedCount > 0, applied: { contributor, genres: appliedGenres, audio: appliedAudio } });
  } catch (e) {
    return res.status(500).json({ ok:false, error: e.message });
  }
}
