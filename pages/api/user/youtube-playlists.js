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
  const lib = await db.collection('user_provider_library').findOne({ $or:[ { email }, { userId } ], provider:'youtube' }, { projection: { items:1, updatedAt:1 } });
      const items = Array.isArray(lib?.items) ? lib.items : [];
      // Primary: direct playlist entries captured by refresh worker
      let playlists = items.filter(it=> it && it.type==='playlist').map(pl=> ({ id: pl.playlistId, title: pl.title, count: pl.count||0 }));
      // Fallback: derive from playlistTrack items if no explicit playlist metadata present
      if (!playlists.length) {
        const counts = new Map(); // playlistId -> count
        for (const it of items) {
          if (it && it.type === 'playlistTrack' && (it.__playlistId || it.playlistId)) {
            const pid = String(it.__playlistId || it.playlistId);
            counts.set(pid, (counts.get(pid) || 0) + 1);
          }
        }
        playlists = Array.from(counts.entries()).map(([pid, cnt])=> ({ id: pid, title: `Playlist ${pid}`, count: cnt }));
      }
      const prefs = await db.collection('user_taste_profiles').findOne({ $or:[ { userEmail: email }, { email } ] }, { projection: { 'providerInclusion.youtubePlaylists':1 } });
      const selected = prefs?.providerInclusion?.youtubePlaylists || [];
      try { console.info('[yt-playlists:get]', { email, itemsCount: items.length, playlistsCount: playlists.length, selectedCount: selected.length, updatedAt: lib?.updatedAt||null }); } catch {}
      return res.status(200).json({ playlists, selected, updatedAt: lib?.updatedAt||null });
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
