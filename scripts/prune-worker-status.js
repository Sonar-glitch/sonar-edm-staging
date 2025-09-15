#!/usr/bin/env node
/*
  Prune duplicate worker_status documents in the target DB, keeping the most recent per worker.

  Env:
  - MONGODB_URI (required)
  - DB or MONGODB_DB (default: 'sonar')
*/

const { MongoClient } = require('mongodb');

(async () => {
  const uri = process.env.MONGODB_URI;
  if (!uri) {
    console.error('Missing MONGODB_URI');
    process.exit(1);
  }
  const DB = process.env.DB || process.env.MONGODB_DB || 'sonar';

  const client = new MongoClient(uri, { ignoreUndefined: true });
  try {
    await client.connect();
    const db = client.db(DB);
    const col = db.collection('worker_status');

    const workers = await col.distinct('worker');
    let totalRemoved = 0;
    for (const w of workers) {
      const docs = await col.find({ worker: w }).project({ _id: 1, updatedAt: 1 }).sort({ updatedAt: -1 }).toArray();
      if (docs.length > 1) {
        const keepId = docs[0]._id;
        const removeIds = docs.slice(1).map(d => d._id);
        const res = await col.deleteMany({ _id: { $in: removeIds } });
        totalRemoved += res.deletedCount || 0;
        console.log(`Pruned '${w}': kept ${keepId}, removed ${removeIds.length}`);
      }
    }
    if (!workers.length) console.log('No worker_status docs found.');
    console.log(`Done. Total removed: ${totalRemoved}`);
  } catch (e) {
    console.error('Prune failed:', e.message);
    process.exitCode = 1;
  } finally {
    await client.close().catch(() => {});
  }
})();
