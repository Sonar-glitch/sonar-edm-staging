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
  const { title, date, venueName, city, region, country, address, ticketUrl, artists = [], genres = [], links = {}, autoFilled = {}, sources = {}, originalLocal = {}, durationDays = 1, note = '', ticketLinkType } = req.body || {};
    if (!date || !venueName) return res.status(400).json({ error: 'Missing required fields' });
    if (!ticketUrl) return res.status(400).json({ error: 'Ticket/Event link required for verification' });

    // Validate provided event/ticket link; must pass before storing
    const v = await validateEventLink(ticketUrl);
    if (!v.isValid) {
      return res.status(400).json({ error: 'Invalid event link', details: v });
    }

  const { client } = await sharedConnect();
    const db = client.db(DB_NAME);
    // Build a stable event key for dedup across sources (date|venue|title)
  const day = new Date(date).toISOString().slice(0,10);
    const norm = (s) => String(s||'').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g,'').replace(/[^a-z0-9]+/g,' ').trim().replace(/\s+/g,' ');
  const derivedTitle = title || (v?.details?.title ? String(v.details.title) : '');
  const eventKey = `${day}|${norm(venueName)}|${norm(derivedTitle)}`;

    // Normalize artists/genres defensively
    const artistList = Array.isArray(artists) ? artists.map(a=>String(a).trim()).filter(Boolean).slice(0,20) : [];
    const genreList = Array.isArray(genres) ? genres.map(g=>String(g).trim().toLowerCase()).filter(Boolean).slice(0,20) : [];

    const submittedBy = session?.user?.email ?
      { email: session.user.email, name: session.user.name, authenticated: true } :
      { authenticated: false, ip: (req.headers['x-forwarded-for']||'').split(',')[0].trim() || req.socket?.remoteAddress || null, ua: req.headers['user-agent'] || null };
    // Try to read submissionKey cookie (for anonymous viewer page)
    const cookie = req.headers.cookie || '';
    const m = cookie.match(/(?:^|;\s*)submissionKey=([^;]+)/);
    let submissionKey = m ? decodeURIComponent(m[1]) : null;
    if (!submissionKey) {
      submissionKey = Math.random().toString(36).slice(2) + Date.now().toString(36);
      const cookieStr = `submissionKey=${encodeURIComponent(submissionKey)}; Path=/; Max-Age=${60*60*24*30}; HttpOnly; SameSite=Lax`;
      res.setHeader('Set-Cookie', cookieStr);
    }

    const doc = {
      eventKey,
      title: derivedTitle ? String(derivedTitle).trim() : undefined,
      startUtc: new Date(date),
      venue: { name: String(venueName).trim(), city: city ? String(city).trim() : undefined, region: region || undefined, country: country || undefined, address: address || undefined },
      tickets: { ticketUrl, verified: true, verification: v, linkType: ticketLinkType || sources?.linkType || 'more' },
      durationDays: Number.isFinite(durationDays) ? durationDays : 1,
      note: note || undefined,
      artists: artistList,
      genres: genreList,
      sources: Object.keys(sources||{}).length ? sources : undefined,
      autoFilled: {
        title: !!autoFilled.title,
        venueName: !!autoFilled.venueName,
        address: !!autoFilled.address,
        date: !!autoFilled.date,
        startTime: !!autoFilled.startTime,
        endTime: !!autoFilled.endTime,
        artists: !!autoFilled.artists,
        genres: !!autoFilled.genres
      },
      originalLocal: Object.keys(originalLocal||{}).length ? originalLocal : undefined,
      submissionKey: submissionKey || null,
      links: {
        spotify: links.spotify || null,
        soundcloud: links.soundcloud || null,
        other: links.other || null
      },
      source: 'user',
      status: 'pending_review',
      submittedBy,
      createdAt: new Date()
    };
  const r = await db.collection('user_event_submissions').insertOne(doc);
  return res.status(200).json({ success: true, id: r.insertedId, submissionKey });
  } catch (e) {
    return res.status(500).json({ error: 'INTERNAL', message: e.message });
  }
}
