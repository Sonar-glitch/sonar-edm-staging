// pages/api/user/provider-preferences.js
import { getServerSession } from 'next-auth/next';
import { authOptions } from '../auth/[...nextauth]';
import { connectToDatabase } from '@/lib/mongodb';

export default async function handler(req, res) {
  const session = await getServerSession(req, res, authOptions).catch(()=>null);
  if (!session?.user?.email) return res.status(401).json({ error: 'Unauthorized' });
  const email = session.user.email.toLowerCase();

  const { db } = await connectToDatabase();
  const coll = db.collection('user_taste_profiles');

  if (req.method === 'GET') {
    const doc = await coll.findOne({ $or:[ { userEmail: email }, { email } ] }, { projection: { providerInclusion:1 } });
    return res.status(200).json({
      providerInclusion: doc?.providerInclusion || { spotify: true, appleMusic: true, soundcloud: true, youtube: false, youtubePlaylists: [] }
    });
  }

  if (req.method === 'POST') {
    try {
      const body = req.body || {};
      const { provider, include, youtubePlaylists } = body;
      const query = { $or:[ { userEmail: email }, { email } ] };
      const update = { $set: { userEmail: email } };
      const hasProviderUpdate = (typeof provider === 'string') && (typeof include === 'boolean');
      if (hasProviderUpdate) {
        update.$set[`providerInclusion.${provider}`] = include;
      }
      const hasPlaylistUpdate = Array.isArray(youtubePlaylists);
      if (hasPlaylistUpdate) {
        update.$set['providerInclusion.youtubePlaylists'] = youtubePlaylists.map(String);
      }
      if (!hasProviderUpdate && !hasPlaylistUpdate) {
        return res.status(400).json({ error: 'Bad request', hint: 'Provide provider+include or youtubePlaylists' });
      }
      try { console.info('[provider-preferences:post]', { email, provider, include, playlistsCount: Array.isArray(youtubePlaylists)? youtubePlaylists.length: undefined }); } catch {}
      await coll.updateOne(query, update, { upsert: true });
      const doc = await coll.findOne(query, { projection: { providerInclusion:1 } });
      return res.status(200).json({ ok: true, providerInclusion: doc?.providerInclusion||{} });
    } catch (e) {
      return res.status(500).json({ error: 'Internal server error', message: e.message });
    }
  }

  return res.status(405).json({ error: 'Method not allowed' });
}
