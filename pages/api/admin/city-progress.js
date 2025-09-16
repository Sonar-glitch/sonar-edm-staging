import { getServerSession } from 'next-auth/next';
import { authOptions } from '../auth/[...nextauth]';
import { isAdmin } from '../../../lib/admin';
import { connectToDatabase } from '../../../lib/mongodb';

const DB_NAME = process.env.MONGODB_DB || 'sonar';

const upcomingMatchExpr = (now) => ({
  $or: [ { startUtc: { $gte: now } }, { date: { $gte: now } }, { startLocal: { $gte: now } } ]
});

export default async function handler(req, res) {
  try {
    const session = await getServerSession(req, res, authOptions);
    if (!(await isAdmin(session))) return res.status(403).json({ error: 'Forbidden' });

    const { city = 'Toronto', country = 'Canada' } = req.query;
    const { client } = await connectToDatabase();
    const db = client.db(DB_NAME);
    const cityReqCol = db.collection('cityRequests');
    const eventsCol = db.collection('events_unified');

    const now = new Date();

    // Latest queue entry for this city
    const queueDoc = await cityReqCol.find({ city, country }).sort({ updatedAt: -1, attemptedAt: -1 }).limit(1).toArray();
    const q = queueDoc[0] || null;

    // Event summary for this city (upcoming only)
    const upcomingMatch = {
      $and: [ upcomingMatchExpr(now), { $or: [ { city }, { 'venue.city': city } ] } ]
    };
    const [counts, adds24hAgg, lastUpAgg] = await Promise.all([
      eventsCol.countDocuments(upcomingMatch),
      eventsCol.aggregate([
        { $match: upcomingMatch },
        { $addFields: { coalescedTs: { $ifNull: [ '$createdAt', { $ifNull: [ '$updatedAt', { $ifNull: [ '$meta.lastUpsert', null ] } ] } ] } } },
        { $match: { coalescedTs: { $gte: new Date(Date.now() - 24*60*60*1000) } } },
        { $group: { _id: null, added24h: { $sum: 1 } } }
      ]).toArray(),
      eventsCol.aggregate([
        { $match: upcomingMatch },
        { $addFields: { coalescedTs: { $ifNull: [ '$updatedAt', { $ifNull: [ '$meta.lastUpsert', { $ifNull: [ '$createdAt', null ] } ] } ] } } },
        { $group: { _id: null, lastUpdatedAt: { $max: '$coalescedTs' }, lastEventDate: { $max: { $ifNull: ['$startUtc', { $ifNull: ['$date', null] }] } } } }
      ]).toArray()
    ]);

    const added24h = (adds24hAgg[0]?.added24h) || 0;
    const lastAgg = lastUpAgg[0] || {};

    return res.status(200).json({
      ok: true,
      city,
      country,
      queue: q ? {
        status: q.status || 'unknown',
        retries: q.retries || 0,
        priority: q.priority || 0,
        updatedAt: q.updatedAt || null,
        attemptedAt: q.attemptedAt || null,
        errorMessage: q.errorMessage || null
      } : null,
      events: {
        upcoming: counts,
        added24h,
        lastUpdatedAt: lastAgg.lastUpdatedAt || null,
        lastEventDate: lastAgg.lastEventDate || null
      }
    });
  } catch (err) {
    console.error('city-progress error:', err);
    return res.status(500).json({ ok: false, error: 'Internal error', details: err?.message || String(err) });
  }
}
