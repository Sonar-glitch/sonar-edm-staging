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

    // artistGenres: support name lookups (Performance Advisor warning)
    const artistGenres = db.collection('artistGenres');
    const artistIndexes = await artistGenres.listIndexes().toArray().catch(() => []);
    const hasNameIndex = artistIndexes.some(ix => {
      const key = ix?.key || {};
      return Object.prototype.hasOwnProperty.call(key, 'name');
    });

    if (!hasNameIndex) {
      console.log('Creating index on artistGenres.name to fix high scanned/returned ratio...');
      await artistGenres.createIndex({ name: 1 }, { name: 'name_1', background: true });
      console.log('Index created: artistGenres.name_1');
    } else {
      console.log('artistGenres.name index already exists; skipping.');
    }

    const hasOriginalNameIndex = artistIndexes.some(ix => {
      const key = ix?.key || {};
      return Object.prototype.hasOwnProperty.call(key, 'originalName');
    });

    if (!hasOriginalNameIndex) {
      console.log('Creating index on artistGenres.originalName per Atlas recommendation...');
      await artistGenres.createIndex({ originalName: 1 }, { name: 'originalName_1', background: true });
      console.log('Index created: artistGenres.originalName_1');
    } else {
      console.log('artistGenres.originalName index already exists; skipping.');
    }

    const hasArtistNameIndex = artistIndexes.some(ix => {
      const key = ix?.key || {};
      return Object.prototype.hasOwnProperty.call(key, 'artistName');
    });

    if (!hasArtistNameIndex) {
      console.log('Creating index on artistGenres.artistName per Atlas recommendation...');
      await artistGenres.createIndex({ artistName: 1 }, { name: 'artistName_1', background: true });
      console.log('Index created: artistGenres.artistName_1');
    } else {
      console.log('artistGenres.artistName index already exists; skipping.');
    }

    // Drop redundant indexes surfaced by Atlas in events_unified across DBs
    const redundantIndexMap = {
      test: ['location_2dsphere', 'ocrProcessed_1', 'date_1', 'source_1'],
      sonar: ['ocrProcessed_1', 'source_1']
    };

    for (const [dbName, idxList] of Object.entries(redundantIndexMap)) {
      const targetDb = client.db(dbName);
      const targetCol = targetDb.collection('events_unified');
      const existing = await targetCol.listIndexes().toArray().catch(() => []);

      for (const idxName of idxList) {
        if (existing.some(ix => ix?.name === idxName)) {
          console.log(`Dropping redundant index ${dbName}.events_unified.${idxName}...`);
          await targetCol.dropIndex(idxName).then(() => {
            console.log(`Dropped index: ${dbName}.events_unified.${idxName}`);
          }).catch(err => {
            console.warn(`Failed to drop index ${dbName}.events_unified.${idxName}:`, err.message);
          });
        } else {
          console.log(`Index ${dbName}.events_unified.${idxName} already absent; skipping.`);
        }
      }
    }

    console.log('Done.');
  } catch (e) {
    console.error('Index creation failed:', e.message);
    process.exitCode = 1;
  } finally {
    await client.close().catch(() => {});
  }
})();
