#!/usr/bin/env node
/*
  Create safe indexes in the target DB.
  - events_unified: ensure unique index on eventKey, excluding null/missing via partial filter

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
    console.log(`Connected. DB='${DB}'`);

    // events_unified: create a unique index on eventKey, but only for non-null string keys
    const col = db.collection('events_unified');
    const indexes = await col.listIndexes().toArray().catch(() => []);
    const existingNames = new Set(indexes.map(ix => ix.name));

    // New index name to avoid conflicts with any old "eventKey_unique"
    const name = 'eventKey_unique_nonnull';
    if (!existingNames.has(name)) {
      console.log('Creating partial unique index on events_unified.eventKey (non-null strings only)...');
      await col.createIndex(
        { eventKey: 1 },
        {
          name,
          unique: true,
          partialFilterExpression: { eventKey: { $exists: true, $type: 'string' } },
          background: false
        }
      );
      console.log('Index created:', name);
    } else {
      console.log('Index already exists:', name);
    }

    // worker_status: ensure one doc per worker
    try {
      const ws = db.collection('worker_status');
      const wsIndexes = await ws.listIndexes().toArray().catch(() => []);
      const wsExisting = new Set(wsIndexes.map(ix => ix.name));
      const wsName = 'worker_unique_name';
      if (!wsExisting.has(wsName)) {
        console.log('Creating unique index on worker_status.worker...');
        await ws.createIndex(
          { worker: 1 },
          {
            name: wsName,
            unique: true,
            partialFilterExpression: { worker: { $exists: true, $type: 'string' } },
            background: false
          }
        );
        console.log('Index created:', wsName);
      } else {
        console.log('Index already exists:', wsName);
      }
    } catch (e) {
      console.warn('worker_status index creation skipped/warn:', e.message);
    }

    console.log('Done.');
  } catch (e) {
    console.error('Index creation failed:', e.message);
    process.exitCode = 1;
  } finally {
    await client.close().catch(() => {});
  }
})();
