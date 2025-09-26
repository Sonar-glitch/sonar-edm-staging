// Admin endpoint: backfill normalized city fields for events_unified
// POST /api/admin/backfill-citynorm?sinceDays=120

import { getServerSession } from 'next-auth/next';
import { authOptions } from '../auth/[...nextauth]';
import { isAdmin } from '../../../lib/admin';
import { connectToDatabase } from '../../../lib/mongodb';

function toNorm(s) {
  return String(s||'')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g,'')
    .replace(/[^a-z0-9]+/g,' ')
    .trim()
    .replace(/\s+/g,' ');
}

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ ok:false, error:'Method not allowed' });
  }
  const session = await getServerSession(req, res, authOptions);
  if (!(await isAdmin(session))) return res.status(403).json({ ok:false, error:'Forbidden' });

  try {
    const { db } = await connectToDatabase();
    const coll = db.collection('events_unified');
    const sinceDays = parseInt(String(req.query.sinceDays || '180'), 10);
    const since = new Date(Date.now() - Math.max(1, sinceDays) * 24 * 60 * 60 * 1000);
    const now = new Date();
    const filter = {
      $and: [
        // Focus on upcoming or recently updated docs
        { $or: [ { date: { $gte: now } }, { startUtc: { $gte: now } }, { startLocal: { $gte: now } }, { updatedAt: { $gte: since } } ] },
        // Missing normalized fields
        { $or: [ { 'venue.cityNorm': { $exists: false } }, { cityNorm: { $exists: false } } ] }
      ]
    };
    const cursor = coll.find(filter).project({ _id:1, city:1, 'venue.city':1 });
    let updated = 0, scanned = 0;
    const bulk = [];
    while (await cursor.hasNext()) {
      const doc = await cursor.next();
      scanned++;
      const vcity = doc?.venue?.city || '';
      const tcity = doc?.city || '';
      const norm = toNorm(vcity || tcity);
      if (!norm) continue;
      const set = {};
      set['venue.cityNorm'] = norm;
      set['cityNorm'] = norm;
      bulk.push({ updateOne: { filter: { _id: doc._id }, update: { $set: set } } });
      if (bulk.length >= 500) {
        const r = await coll.bulkWrite(bulk, { ordered: false });
        updated += r?.modifiedCount || 0;
        bulk.length = 0;
      }
    }
    if (bulk.length) {
      const r = await coll.bulkWrite(bulk, { ordered: false });
      updated += r?.modifiedCount || 0;
    }
    return res.status(200).json({ ok:true, scanned, updated });
  } catch (e) {
    return res.status(500).json({ ok:false, error: e?.message || 'Unknown error' });
  }
}
