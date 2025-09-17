import { getServerSession } from 'next-auth/next';
import { authOptions } from '../auth/[...nextauth]';
import { isAdmin } from '../../../lib/admin';
import { connectToDatabase as sharedConnect } from '../../../lib/mongodb';

const DB_NAME = process.env.MONGODB_DB || 'sonar';

function toKey(s) { return String(s || '').trim().toLowerCase(); }

export default async function handler(req, res) {
  try {
    const session = await getServerSession(req, res, authOptions);
    if (!(await isAdmin(session))) return res.status(403).json({ ok:false, error: 'Forbidden' });
    if (req.method !== 'POST') return res.status(405).json({ ok:false, error: 'Method not allowed' });

    const { client } = await sharedConnect();
    const db = client.db(DB_NAME);
    const col = db.collection('events_unified');
    const artistGenres = db.collection('artistGenres');

    const max = Math.max(1, Math.min(2000, Number(req.body?.limit || req.query?.limit || 1000)));
    const batchSize = Math.max(10, Math.min(200, Number(req.body?.batchSize || req.query?.batchSize || 100)));

    const query = {
      source: { $regex: /edmtrain/i },
      $or: [ { normalizedGenres: { $exists: false } }, { normalizedGenres: { $size: 0 } } ]
    };

    const total = await col.countDocuments(query).catch(()=>0);
    let processed = 0, updated = 0, scanned = 0;

    const cursor = col.find(query).limit(max).project({ _id:1, artists:1, genres:1, normalizedGenres:1, name:1 });
    while (await cursor.hasNext()) {
      const batch = [];
      for (let i=0; i<batchSize && await cursor.hasNext(); i++) batch.push(await cursor.next());
      if (!batch.length) break;
      scanned += batch.length;

      // Collect artist names for this batch
      const names = new Set();
      for (const e of batch) {
        const arr = Array.isArray(e?.artists) ? e.artists : [];
        for (const a of arr) {
          const n = typeof a === 'object' ? a?.name : a;
          if (n && typeof n === 'string') names.add(toKey(n));
        }
      }
      const nameArr = Array.from(names);
      if (!nameArr.length) continue;

      // Build OR conditions for case-insensitive exact matches
      const orConds = [];
      for (const n of nameArr) {
        orConds.push({ artistName: { $regex: new RegExp(`^${n}$`, 'i') } });
        orConds.push({ originalName: { $regex: new RegExp(`^${n}$`, 'i') } });
        orConds.push({ name: { $regex: new RegExp(`^${n}$`, 'i') } });
      }
      const cur = artistGenres.find({ $or: orConds }).project({ artistName:1, originalName:1, name:1, genres:1 });
      const byLower = new Map();
      const pushArtist = (doc) => {
        const gs = Array.isArray(doc?.genres) ? doc.genres : [];
        const keys = [doc?.artistName, doc?.originalName, doc?.name].map(toKey).filter(Boolean);
        for (const k of keys) {
          if (!byLower.has(k)) byLower.set(k, new Set());
          const set = byLower.get(k);
          for (const g of gs) { const s = toKey(g); if (s) set.add(s); }
        }
      };
      while (await cur.hasNext()) pushArtist(await cur.next());

      // Build bulk updates
      const bulk = col.initializeUnorderedBulkOp();
      let ops = 0;
      for (const e of batch) {
        processed++;
        const currentNG = Array.isArray(e?.normalizedGenres) ? e.normalizedGenres.map(toKey) : [];
        const currentG = Array.isArray(e?.genres) ? e.genres.map(toKey) : [];
        const found = new Set(currentNG.concat(currentG));
        const arr = Array.isArray(e?.artists) ? e.artists : [];
        for (const a of arr) {
          const n = typeof a === 'object' ? a?.name : a;
          const set = byLower.get(toKey(n));
          if (set) { for (const gg of set) found.add(gg); }
        }
        const merged = Array.from(found);
        if (merged.length > currentNG.length) {
          bulk.find({ _id: e._id }).updateOne({ $set: { normalizedGenres: merged, genres: Array.from(new Set(currentG.concat(merged))) } });
          ops++;
        }
      }
      if (ops) {
        const resBulk = await bulk.execute().catch(()=>null);
        if (resBulk && resBulk.nModified != null) updated += resBulk.nModified; else updated += ops; // approx
      }
    }

    return res.status(200).json({ ok:true, totalCandidates: total, scanned, processed, updated });
  } catch (e) {
    return res.status(500).json({ ok:false, error: e.message });
  }
}
