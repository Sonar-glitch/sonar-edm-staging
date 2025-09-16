import { getServerSession } from 'next-auth/next';
import { authOptions } from '../auth/[...nextauth]';
import { isAdmin } from '../../../lib/admin';
import { connectToDatabase as sharedConnect } from '../../../lib/mongodb';

const DB_NAME = process.env.MONGODB_DB || 'sonar';

function normName(s) {
  try {
    return (s || '')
      .toString()
      .normalize('NFKD')
      .replace(/[^\p{Letter}\p{Number}]+/gu, ' ')
      .trim()
      .toLowerCase();
  } catch {
    return (s || '').toString().trim().toLowerCase();
  }
}

async function getSpotifyToken() {
  const clientId = process.env.SPOTIFY_CLIENT_ID;
  const clientSecret = process.env.SPOTIFY_CLIENT_SECRET;
  if (!clientId || !clientSecret) {
    return { ok: false, error: 'Missing SPOTIFY_CLIENT_ID/SECRET' };
  }
  try {
    const params = new URLSearchParams();
    params.set('grant_type', 'client_credentials');
    const basic = Buffer.from(`${clientId}:${clientSecret}`).toString('base64');
    const r = await fetch('https://accounts.spotify.com/api/token', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        'Authorization': `Basic ${basic}`
      },
      body: params.toString()
    });
    if (!r.ok) {
      const t = await r.text().catch(()=>'');
      return { ok: false, error: `Spotify token failed: ${r.status} ${t}` };
    }
    const j = await r.json();
    return { ok: true, token: j.access_token, expiresIn: j.expires_in };
  } catch (e) {
    return { ok: false, error: e.message };
  }
}

async function searchSpotifyArtist(token, name) {
  try {
    const q = encodeURIComponent(name);
    const r = await fetch(`https://api.spotify.com/v1/search?type=artist&limit=1&q=${q}`, {
      headers: { 'Authorization': `Bearer ${token}` }
    });
    if (!r.ok) return { ok: false, error: `Spotify search failed: ${r.status}` };
    const j = await r.json();
    const item = j?.artists?.items?.[0];
    if (!item) return { ok: true, found: false };
    return { ok: true, found: true, artist: item };
  } catch (e) {
    return { ok: false, error: e.message };
  }
}

export default async function handler(req, res) {
  try {
    // Admin auth (API key or session)
    const envKey = process.env.ADMIN_API_KEY && String(process.env.ADMIN_API_KEY);
    const hdrAuth = req.headers['authorization'];
    const hdrKey = req.headers['x-admin-api-key'] || req.headers['x-admin-apikey'] || req.headers['x-api-key'];
    const tokenHdr = hdrKey || (hdrAuth && hdrAuth.startsWith('Bearer ') ? hdrAuth.slice(7) : null);
    let authorized = false;
    if (envKey && tokenHdr && tokenHdr === envKey) {
      authorized = true;
    } else {
      const session = await getServerSession(req, res, authOptions);
      authorized = await isAdmin(session);
    }
    if (!authorized) return res.status(403).json({ ok: false, error: 'Forbidden' });

    if (req.method !== 'POST') return res.status(405).json({ ok: false, error: 'Use POST' });
    const body = req.body || {};
    let { names } = body;
    if (!names || (Array.isArray(names) && names.length === 0)) {
      return res.status(400).json({ ok: false, error: 'Provide names (string or array)' });
    }

    if (typeof names === 'string') {
      // support comma/line delimited input
      names = names
        .split(/[,\n]/)
        .map(s => s.trim())
        .filter(Boolean);
    }
    if (!Array.isArray(names)) names = [String(names)];

    const { client } = await sharedConnect();
    const db = client.db(DB_NAME);
    const agCol = db.collection('artistGenres');

    const tok = await getSpotifyToken();
    if (!tok.ok) return res.status(500).json({ ok: false, error: tok.error });

    const results = [];
    let enriched = 0, notFound = 0, seeded = 0;
    for (const name of names) {
      const key = normName(name);
      if (!key) continue;

      // Ensure placeholder exists
      const seedUpdate = {
        $setOnInsert: {
          nameNormalized: key,
          name: name,
          originalName: name,
          artistName: name,
          normalizedGenres: [],
          genres: [],
          needsSpotifyEnrichment: true,
          createdAt: new Date(),
          source: 'manual_seed'
        }
      };
      const seedRes = await agCol.updateOne({ nameNormalized: key }, seedUpdate, { upsert: true });
      if (seedRes.upsertedCount > 0) seeded++;

      // Search Spotify
      const sr = await searchSpotifyArtist(tok.token, name);
      if (!sr.ok) {
        results.push({ name, ok: false, error: sr.error });
        continue;
      }
      if (!sr.found) {
        await agCol.updateOne(
          { nameNormalized: key },
          { $set: { spotifyNotFound: true, needsSpotifyEnrichment: false, enrichedAt: new Date() } }
        );
        notFound++;
        results.push({ name, ok: true, found: false });
        continue;
      }

      const a = sr.artist;
      const genresRaw = Array.isArray(a.genres) ? a.genres : [];
      const genresNorm = genresRaw.map(g => String(g || '').trim().toLowerCase()).filter(Boolean);
      const update = {
        spotifyId: a.id,
        spotifyName: a.name,
        genres: genresRaw,
        normalizedGenres: genresNorm,
        popularity: a.popularity || 0,
        followers: (a.followers && a.followers.total) || 0,
        spotifyUrl: a.external_urls && a.external_urls.spotify,
        images: Array.isArray(a.images) ? a.images : [],
        enrichedAt: new Date(),
        needsSpotifyEnrichment: false
      };
      await agCol.updateOne({ nameNormalized: key }, { $set: update }, { upsert: true });
      enriched++;
      results.push({ name, ok: true, found: true, spotifyId: a.id, genres: genresNorm.slice(0, 5) });
    }

    return res.json({ ok: true, count: names.length, enriched, notFound, seeded, results });
  } catch (e) {
    return res.status(500).json({ ok: false, error: e.message });
  }
}
