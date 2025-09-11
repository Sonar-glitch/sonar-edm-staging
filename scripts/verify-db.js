#!/usr/bin/env node
/* Quick verification for target DB state and duplicates */
const { MongoClient } = require('mongodb');

(async () => {
  const uri = process.env.MONGODB_URI;
  const DB = process.env.DB || process.env.MONGODB_DB || 'sonar';
  if (!uri) throw new Error('MONGODB_URI required');
  const client = new MongoClient(uri, { ignoreUndefined: true });
  await client.connect();
  const db = client.db(DB);
  const cols = ['userProfiles','user_sound_profiles','tasteCollectionProgress','profile_rebuild_requests'];
  console.log(`Verifying DB='${DB}' on cluster...`);
  for (const name of cols) {
    const exists = await db.listCollections({ name }).hasNext();
    if (!exists) { console.log(`- ${name}: MISSING`); continue; }
    const exact = await db.collection(name).countDocuments({});
    console.log(`- ${name}: ${exact} docs`);
  }
  // De-dupe check: userProfiles by email
  const dupAgg = await db.collection('userProfiles').aggregate([
    { $group: { _id: '$email', count: { $sum: 1 }, ids: { $push: '$_id' } } },
    { $match: { _id: { $ne: null }, count: { $gt: 1 } } },
    { $limit: 20 }
  ]).toArray().catch(()=>[]);
  if (dupAgg.length) {
    console.log(`\nDuplicates by email (showing up to 20):`);
    dupAgg.forEach(d => console.log(`- ${d._id}: ${d.count} docs -> ${d.ids.map(id=>id.toString()).join(', ')}`));
  } else {
    console.log('\nNo duplicates by email found in userProfiles.');
  }
  await client.close();
})();
