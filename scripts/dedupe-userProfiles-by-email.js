#!/usr/bin/env node
/* De-duplicate userProfiles by email in target DB (safe, dry-run by default).
   Strategy: keep the most complete/most recent profile; delete others.
   Heuristics for winner: tasteProfile.genres length desc, confidence.score desc, updatedAt desc. */
const { MongoClient } = require('mongodb');

(async () => {
  const uri = process.env.MONGODB_URI;
  const DB = process.env.DB || process.env.MONGODB_DB || 'sonar';
  const DRY_RUN = String(process.env.DRY_RUN || 'true').toLowerCase() === 'true';
  if (!uri) throw new Error('MONGODB_URI required');
  const client = new MongoClient(uri, { ignoreUndefined: true });
  await client.connect();
  const db = client.db(DB);
  const col = db.collection('userProfiles');
  const dups = await col.aggregate([
    { $group: { _id: '$email', count: { $sum: 1 }, ids: { $push: '$_id' } } },
    { $match: { _id: { $ne: null }, count: { $gt: 1 } } }
  ]).toArray();
  if (!dups.length) {
    console.log('No duplicates found.');
    await client.close();
    return;
  }
  console.log(`Found ${dups.length} duplicate email groups.`);

  const toDelete = [];
  for (const g of dups) {
    const docs = await col.find({ _id: { $in: g.ids } }).toArray();
    const scored = docs.map(d => ({
      _id: d._id,
      email: d.email,
      genresLen: Array.isArray(d?.tasteProfile?.genres) ? d.tasteProfile.genres.length : 0,
      conf: Number(d?.tasteProfile?.confidence?.score || 0),
      updatedAt: d.updatedAt ? new Date(d.updatedAt).getTime() : 0,
      onboardingCompletedAt: d.onboardingCompletedAt ? new Date(d.onboardingCompletedAt).getTime() : 0
    }));
    scored.sort((a,b) => (
      b.genresLen - a.genresLen ||
      b.conf - a.conf ||
      b.updatedAt - a.updatedAt ||
      b.onboardingCompletedAt - a.onboardingCompletedAt
    ));
    const winner = scored[0];
    const losers = scored.slice(1);
    console.log(`Email ${g._id}: keep ${winner._id}, delete ${losers.map(l=>l._id).join(', ') || 'none'}`);
    losers.forEach(l => toDelete.push(l._id));
  }

  if (!toDelete.length) {
    console.log('Nothing to delete.');
    await client.close();
    return;
  }

  if (DRY_RUN) {
    console.log(`DRY_RUN=true — would delete ${toDelete.length} docs.`);
  } else {
    const res = await col.deleteMany({ _id: { $in: toDelete } });
    console.log(`Deleted ${res.deletedCount} duplicate docs.`);
  }
  await client.close();
})();
