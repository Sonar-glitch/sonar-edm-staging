// pages/api/events/submit.js
// Accepts user-submitted event suggestions for review (plausible deniability flow)
import { getServerSession } from 'next-auth/next';
import { authOptions } from '../auth/[...nextauth]';
import { connectToDatabase as sharedConnect } from '../../../lib/mongodb';
import { validateEventLink } from '../../../lib/eventLinkValidator';

const DB_NAME = process.env.MONGODB_DB || 'sonar';

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  try {
    const session = await getServerSession(req, res, authOptions);
    if (!session?.user?.email) return res.status(401).json({ error: 'Unauthorized' });
    const { title, date, venueName, city, flyerUrl, ticketUrl, notes, artists = [], genres = [], links = {} } = req.body || {};
    if (!title || !date || !venueName) return res.status(400).json({ error: 'Missing required fields' });
    if (!ticketUrl) return res.status(400).json({ error: 'Ticket/Event link required for verification' });

    // Validate provided event/ticket link; must pass before storing
    const v = await validateEventLink(ticketUrl);
    if (!v.isValid) {
      return res.status(400).json({ error: 'Invalid event link', details: v });
    }

    const { client } = await sharedConnect();
    const db = client.db(DB_NAME);
    const doc = {
      title: String(title).trim(),
      startUtc: new Date(date),
      venue: { name: String(venueName).trim(), city: city ? String(city).trim() : undefined },
      flyerUrl: flyerUrl || undefined,
      tickets: { ticketUrl, verified: true, verification: v },
      artists: Array.isArray(artists) ? artists.slice(0,20) : [],
      genres: Array.isArray(genres) ? genres.slice(0,20) : [],
      links: {
        spotify: links.spotify || null,
        soundcloud: links.soundcloud || null,
        other: links.other || null
      },
      source: 'user',
      status: 'pending_review',
      submittedBy: { email: session.user.email, name: session.user.name },
      notes: notes || '',
      createdAt: new Date()
    };
    const r = await db.collection('user_event_submissions').insertOne(doc);
    return res.status(200).json({ success: true, id: r.insertedId });
  } catch (e) {
    return res.status(500).json({ error: 'INTERNAL', message: e.message });
  }
}
