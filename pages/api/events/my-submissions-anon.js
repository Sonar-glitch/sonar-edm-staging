import { connectToDatabase as sharedConnect } from '../../../lib/mongodb';

const DB_NAME = process.env.MONGODB_DB || 'sonar';

export default async function handler(req, res) {
  try {
    const { client } = await sharedConnect();
    const db = client.db(DB_NAME);

    const cookies = req.headers.cookie || '';
    const m = cookies.match(/(?:^|;\s*)submissionKey=([^;]+)/);
    const submissionKey = m ? decodeURIComponent(m[1]) : null;

    const ip = (req.headers['x-forwarded-for']||'').split(',')[0].trim() || req.socket?.remoteAddress || null;
    const ua = req.headers['user-agent'] || null;

    const since = new Date(Date.now() - 1000*60*60*24*30); // last 30 days
    const or = [];
    if (submissionKey) or.push({ submissionKey });
    if (ip || ua) or.push({ 'submittedBy.ip': ip, 'submittedBy.ua': ua, createdAt: { $gte: since } });
    if (or.length === 0) return res.status(200).json({ count: 0, items: [] });

    const docs = await db.collection('user_event_submissions')
      .find({ $or: or })
      .project({ title: 1, startUtc: 1, status: 1, 'tickets.ticketUrl': 1, venue: 1 })
      .sort({ createdAt: -1 })
      .limit(50)
      .toArray();
    return res.status(200).json({ count: docs.length, items: docs });
  } catch (e) {
    return res.status(500).json({ error: 'INTERNAL', message: e.message });
  }
}
