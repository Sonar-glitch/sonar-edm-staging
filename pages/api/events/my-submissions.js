import { getServerSession } from 'next-auth/next';
import { authOptions } from '../auth/[...nextauth]';
import { connectToDatabase as sharedConnect } from '../../../lib/mongodb';

const DB_NAME = process.env.MONGODB_DB || 'sonar';

export default async function handler(req, res) {
  try {
    const session = await getServerSession(req, res, authOptions);
    if (!session?.user?.email) return res.status(401).json({ error: 'Unauthorized' });
    const { client } = await sharedConnect();
    const db = client.db(DB_NAME);
    const email = String(session.user.email).toLowerCase();
    const docs = await db.collection('user_event_submissions')
      .find({ 'submittedBy.email': email })
      .project({ title: 1, startUtc: 1, status: 1, 'tickets.ticketUrl': 1 })
      .sort({ createdAt: -1 })
      .toArray();
    return res.status(200).json({ count: docs.length, items: docs });
  } catch (e) {
    return res.status(500).json({ error: 'INTERNAL', message: e.message });
  }
}
