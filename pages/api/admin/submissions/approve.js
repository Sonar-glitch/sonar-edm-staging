import { getServerSession } from 'next-auth/next';
import { authOptions } from '../../auth/[...nextauth]';
import { isAdmin } from '../../../../lib/admin';
import { connectToDatabase as sharedConnect } from '../../../../lib/mongodb';
import { ObjectId } from 'mongodb';

const DB_NAME = process.env.MONGODB_DB || 'sonar';

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  const session = await getServerSession(req, res, authOptions);
  if (!(await isAdmin(session))) return res.status(403).json({ error: 'Forbidden' });
  const { id } = req.body || {};
  if (!id) return res.status(400).json({ error: 'Missing id' });
  try {
    const { client } = await sharedConnect();
    const db = client.db(DB_NAME);
    const sub = await db.collection('user_event_submissions').findOne({ _id: new ObjectId(id) });
    if (!sub) return res.status(404).json({ error: 'Not found' });
    // Build canonical-ish doc for events_unified (minimal fields)
    const day = new Date(sub.startUtc).toISOString().slice(0,10);
    const norm = (s) => String(s||'').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g,'').replace(/[^a-z0-9]+/g,' ').trim().replace(/\s+/g,' ');
    const eventKey = `${day}|${norm(sub.venue?.name)}|${norm(sub.title)}`;
    const doc = {
      eventKey,
      title: sub.title,
      startUtc: new Date(sub.startUtc),
      venue: sub.venue,
      flyerUrl: sub.flyerUrl,
      tickets: sub.tickets,
      source: 'user',
      sourceId: `user:${id}`,
      urls: [],
      artists: [],
      meta: { submittedBy: sub.submittedBy, approvedBy: session.user.email, approvedAt: new Date() }
    };
    await db.collection('events_unified').updateOne(
      { eventKey },
      { $set: doc },
      { upsert: true }
    );
    await db.collection('user_event_submissions').updateOne(
      { _id: new ObjectId(id) },
      { $set: { status: 'approved', reviewedAt: new Date(), reviewedBy: session.user.email } }
    );
    return res.status(200).json({ success: true });
  } catch (e) {
    return res.status(500).json({ error: 'INTERNAL', message: e.message });
  }
}
