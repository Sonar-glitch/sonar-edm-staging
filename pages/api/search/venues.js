import { connectToDatabase as sharedConnect } from '../../../lib/mongodb';

const DB_NAME = process.env.MONGODB_DB || 'sonar';

export default async function handler(req, res) {
  try {
    const { q = '', city = '', limit = '10' } = req.query || {};
    const query = String(q).trim();
    const cityNorm = String(city || '').trim();

    const { db } = await sharedConnect();
    const col = db.collection('events_unified');

    const matchStage = {
      $and: [
        query ? { 'venue.name': { $regex: new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i') } } : {},
        cityNorm ? { $or: [ { 'venue.city': cityNorm }, { city: cityNorm } ] } : {}
      ].filter(Boolean)
    };

    const items = await col.aggregate([
      { $match: Object.keys(matchStage).length ? matchStage : {} },
      { $group: {
          _id: { name: '$venue.name', city: { $ifNull: ['$venue.city', '$city'] } },
          count: { $sum: 1 },
          sample: { $first: '$$ROOT' }
      }},
      { $sort: { count: -1 } },
      { $limit: Math.min(parseInt(limit) || 10, 25) },
      { $project: {
          _id: 0,
          name: '$_id.name',
          city: '$_id.city',
          address: { $ifNull: ['$sample.venue.address', '$sample.venue.location'] },
          geo: { $ifNull: ['$sample.venue.geo', '$sample.location.geo'] },
          count: 1
      }}
    ]).toArray();

    res.status(200).json({ items });
  } catch (e) {
    console.error('venues search error:', e.message);
    res.status(500).json({ error: 'search_failed' });
  }
}
