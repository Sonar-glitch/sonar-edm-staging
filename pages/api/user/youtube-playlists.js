import { getServerSession } from 'next-auth/next';
import { authOptions } from '../auth/[...nextauth]';
import { connectToDatabase } from '@/lib/mongodb';

export default async function handler(req, res) {
  const session = await getServerSession(req, res, authOptions).catch(()=>null);
  if (!session?.user?.email) return res.status(401).json({ error: 'Unauthorized' });
  const email = session.user.email.toLowerCase();
  const userId = (session.user.id || session.user.email || '').toString().trim();
  const { db } = await connectToDatabase();

  if (req.method === 'GET') {
    try {
      const live = (req.query?.live==='1' || req.query?.source==='live');
      // Attempt LIVE fetch from YouTube API if requested
      let playlists = [];
      let liveTried = false, liveOk = false, liveErr = null;
      if (live) {
        liveTried = true;
        try {
          const prof = await db.collection('userProfiles').findOne({ email }, { projection: { googleAuth:1 } });
          const refreshToken = prof?.googleAuth?.refreshToken;
          if (refreshToken) {
            // exchange refresh token for access token
            const body = new URLSearchParams({
              client_id: process.env.GOOGLE_CLIENT_ID,
              client_secret: process.env.GOOGLE_CLIENT_SECRET,
              refresh_token: refreshToken,
              grant_type: 'refresh_token'
            });
            const tokR = await fetch('https://oauth2.googleapis.com/token', { method:'POST', headers:{ 'Content-Type':'application/x-www-form-urlencoded' }, body });
            if (tokR.ok) {
              const tok = await tokR.json();
              const headers = { Authorization: `Bearer ${tok.access_token}` };
              // page through user's playlists
              let nextPl = undefined; const out = [];
              while (out.length < 200) { // hard cap
                const url = new URL('https://www.googleapis.com/youtube/v3/playlists');
                url.searchParams.set('mine','true');
                url.searchParams.set('part','snippet,contentDetails');
                url.searchParams.set('maxResults','50');
                if (nextPl) url.searchParams.set('pageToken', nextPl);
                const r = await fetch(url.toString(), { headers });
                if (!r.ok) break;
                const j = await r.json();
                out.push(...(Array.isArray(j?.items)? j.items: []));
                nextPl = j?.nextPageToken; if (!nextPl) break;
              }
              playlists = out.map(pl=> ({ id: pl?.id, title: pl?.snippet?.title, count: pl?.contentDetails?.itemCount||0 }));
              liveOk = true;
            } else {
              liveErr = 'token-exchange-failed';
            }
          } else {
            liveErr = 'no-refresh-token';
          }
        } catch (e) { liveErr = e.message||String(e); }
      }

  const lib = await db.collection('user_provider_library').findOne({ $or:[ { email }, { userId } ], provider:'youtube' }, { projection: { items:1, updatedAt:1 } });
      const items = Array.isArray(lib?.items) ? lib.items : [];
      // Primary (library): direct playlist entries captured by refresh worker
      if (!liveOk) {
        playlists = items.filter(it=> it && it.type==='playlist').map(pl=> ({ id: pl.playlistId, title: pl.title, count: pl.count||0 }));
      }
      // Fallback: derive from playlistTrack items if no explicit playlist metadata present
      if (!playlists.length) {
        const byId = new Map(); // pid -> {count,title}
        for (const it of items) {
          if (it && it.type === 'playlistTrack' && (it.__playlistId || it.playlistId)) {
            const pid = String(it.__playlistId || it.playlistId);
            const cur = byId.get(pid) || { count:0, title: null };
            cur.count += 1;
            // Prefer explicit playlistTitle if present on item
            const t = (it.playlistTitle || it.title || '').trim();
            if (!cur.title && t) cur.title = t;
            byId.set(pid, cur);
          }
        }
        playlists = Array.from(byId.entries()).map(([pid, v])=> ({ id: pid, title: v.title || `Playlist ${pid}`, count: v.count }));
      }
      const prefs = await db.collection('user_taste_profiles').findOne({ $or:[ { userEmail: email }, { email } ] }, { projection: { 'providerInclusion.youtubePlaylists':1 } });
      const selected = prefs?.providerInclusion?.youtubePlaylists || [];
      // Add a synthetic read-only row for Likes so the user can see counts in the picker
      try {
        const likesCount = items.filter(it=> it && it.type==='like').length;
        if (likesCount>0) {
          const hasLikesRow = playlists.some(p=> (p.id==='LL' || (p.title||'').toLowerCase().includes('like')));
          if(!hasLikesRow){ playlists.unshift({ id: '__LIKES__', title: 'Likes (always included)', count: likesCount, readonly: true, alwaysIncluded: true }); }
        }
      } catch {}
      try { console.info('[yt-playlists:get]', { email, liveRequested: !!live, liveOk, liveErr, itemsCount: items.length, playlistsCount: playlists.length, selectedCount: selected.length, updatedAt: lib?.updatedAt||null }); } catch {}
      return res.status(200).json({ playlists, selected, updatedAt: lib?.updatedAt||null, source: liveOk? 'live':'library' });
    } catch (e) {
      return res.status(500).json({ error:'Internal server error', message: e.message });
    }
  }

  if (req.method === 'POST') {
    try {
      const body = await (async()=> req.body || {})();
      // Accept both shapes: { youtubePlaylists: [...] } (preferred) or { playlists: [...] } (legacy UI)
      const youtubePlaylists = Array.isArray(body?.youtubePlaylists) ? body.youtubePlaylists : (Array.isArray(body?.playlists) ? body.playlists : null);
      if (!Array.isArray(youtubePlaylists)) return res.status(400).json({ error:'Bad request', hint:'Expected youtubePlaylists: string[]' });
      await db.collection('user_taste_profiles').updateOne(
        { $or:[ { userEmail: email }, { email } ] },
        { $set: { userEmail: email, 'providerInclusion.youtubePlaylists': youtubePlaylists.map(String) } },
        { upsert: true }
      );
      return res.status(200).json({ ok:true });
    } catch (e) {
      return res.status(500).json({ error:'Internal server error', message: e.message });
    }
  }

  return res.status(405).json({ error:'Method not allowed' });
}
