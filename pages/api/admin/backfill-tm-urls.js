import { getServerSession } from 'next-auth/next';
import { authOptions } from '../auth/[...nextauth]';
import { isAdmin } from '../../../lib/admin';
import { connectToDatabase as sharedConnect } from '../../../lib/mongodb';

const DB_NAME = process.env.MONGODB_DB || 'sonar';

export default async function handler(req, res) {
  try {
    const session = await getServerSession(req, res, authOptions);
    if (!(await isAdmin(session))) return res.status(403).json({ ok:false, error:'Forbidden' });
    if (!['GET','POST'].includes(req.method)) return res.status(405).json({ ok:false, error:'Method not allowed' });

    const limit = Math.max(1, Math.min(10000, Number(req.query.limit || req.body?.limit || 2000)));
    const upcomingOnly = String(req.query.upcomingOnly ?? req.body?.upcomingOnly ?? 'true').toLowerCase() !== 'false';

    const { client } = await sharedConnect();
    const db = client.db(DB_NAME);
    const col = db.collection('events_unified');

    const now = new Date();
    const startOfTodayUtc = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
    const upcomingExpr = {
      $or: [
        { startUtc: { $gte: now } },
        { date: { $gte: startOfTodayUtc } },
        { startLocal: { $gte: now } }
      ]
    };

    const match = { source: /ticket\s*master|^tm$/i };
    const and = [ match ];
    if (upcomingOnly) and.push(upcomingExpr);
    // Only docs where urls missing/empty or contributors missing ticketmaster
    and.push({ $or: [ { urls: { $exists: false } }, { urls: { $size: 0 } }, { contributors: { $exists: false } }, { contributors: { $size: 0 } } ] });

    const cursor = col.find({ $and: and }).project({ _id:1, url:1, urls:1, contributors:1 }).limit(limit);
    const bulk = col.initializeUnorderedBulkOp();
    let scanned = 0, updated = 0;
    while (await cursor.hasNext()) {
      const d = await cursor.next();
      scanned++;
      const addUrls = [];
      if (d?.url) addUrls.push(String(d.url));
      const hasUrls = Array.isArray(d?.urls) && d.urls.length > 0;
      const hasContrib = Array.isArray(d?.contributors) && d.contributors.length > 0;
      const update = {};
      if (!hasUrls && addUrls.length) {
        update.$addToSet = { ...(update.$addToSet||{}), urls: { $each: addUrls } };
      }
      if (!hasContrib) {
        update.$addToSet = { ...(update.$addToSet||{}), contributors: { $each: ['ticketmaster'] } };
      }
      if (update.$addToSet) {
        bulk.find({ _id: d._id }).updateOne(update);
        updated++;
      }
    }
    if (updated) await bulk.execute().catch(()=>null);
    return res.status(200).json({ ok:true, scanned, candidates: scanned, updated });
  } catch (e) {
    return res.status(500).json({ ok:false, error: e.message });
  }
}
