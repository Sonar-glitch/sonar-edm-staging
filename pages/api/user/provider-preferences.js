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
      providerInclusion: doc?.providerInclusion || { spotify: true, appleMusic: true, soundcloud: true, youtube: false }
    });
  }

  if (req.method === 'POST') {
    try {
      const { provider, include } = req.body || {};
      if (!provider || typeof include !== 'boolean') return res.status(400).json({ error: 'Bad request' });
      await coll.updateOne(
        { $or:[ { userEmail: email }, { email } ] },
        { $set: { [`providerInclusion.${provider}`]: include, userEmail: email } },
        { upsert: true }
      );
      return res.status(200).json({ ok: true });
    } catch (e) {
      return res.status(500).json({ error: 'Internal server error', message: e.message });
    }
  }

  return res.status(405).json({ error: 'Method not allowed' });
}
