#!/usr/bin/env node
/*
  MongoDB DB-to-DB migration script (safe, resumable, dry-run by default)

  Copies selected collections from SOURCE_DB to TARGET_DB in the same cluster (MONGODB_URI).
  - Upserts by _id to be idempotent
  - Optional per-batch transactions with readConcern/writeConcern 'majority'
  - Optional preflight backup of target collections
  - Preserves indexes (optional; created AFTER data copy by default)
  - Batches reads/writes to avoid memory spikes

  Env vars:
  - MONGODB_URI   (required)
  - SOURCE_DB     (default: 'test')
  - TARGET_DB     (default: 'sonar')
  - COLLECTIONS   (comma-separated list; default below)
  - BATCH_SIZE    (default: 1000)
  - DRY_RUN            (default: 'true')
  - COPY_INDEXES       (default: 'true')
  - DROP_TARGET        (default: 'false')  // drop target collections before migrate (dangerous)
  - USE_TRANSACTIONS   (default: 'true')
  - TX_MAX_RETRIES     (default: '3')
  - BACKUP_TARGET_BEFORE (default: 'false')  // snapshot target -> <name>_backup_<ts>
  - VERIFY_COUNTS      (default: 'true')     // exact countDocuments after migration
  - SAMPLE_VERIFY      (default: '50')       // sample N docs from source and verify in target
  - MIGRATION_CONFIRM  (required 'YES' when DRY_RUN=false)

  Example:
    DRY_RUN=false COLLECTIONS=userProfiles,user_sound_profiles node scripts/migrate-db.js
*/

const { MongoClient } = require('mongodb');

const uri = process.env.MONGODB_URI;
if (!uri) {
  console.error('Missing MONGODB_URI');
  process.exit(1);
}

const SOURCE_DB = process.env.SOURCE_DB || 'test';
const TARGET_DB = process.env.TARGET_DB || 'sonar';
const BATCH_SIZE = parseInt(process.env.BATCH_SIZE || '1000', 10);
const DRY_RUN = String(process.env.DRY_RUN || 'true').toLowerCase() === 'true';
const COPY_INDEXES = String(process.env.COPY_INDEXES || 'true').toLowerCase() === 'true';
const DROP_TARGET = String(process.env.DROP_TARGET || 'false').toLowerCase() === 'true';
const USE_TRANSACTIONS = String(process.env.USE_TRANSACTIONS || 'true').toLowerCase() === 'true';
const TX_MAX_RETRIES = parseInt(process.env.TX_MAX_RETRIES || '3', 10);
const BACKUP_TARGET_BEFORE = String(process.env.BACKUP_TARGET_BEFORE || 'false').toLowerCase() === 'true';
const VERIFY_COUNTS = String(process.env.VERIFY_COUNTS || 'true').toLowerCase() === 'true';
const SAMPLE_VERIFY = Math.max(0, parseInt(process.env.SAMPLE_VERIFY || '50', 10));
const MIGRATION_CONFIRM = process.env.MIGRATION_CONFIRM;

// Default core collections to unify (no events by default)
const DEFAULT_COLLECTIONS = [
  'userProfiles',
  'user_sound_profiles',
  'userPreferences',
  'userInteractions',
  'tasteCollectionProgress',
  'profile_rebuild_requests'
];
const COLLECTIONS = (process.env.COLLECTIONS || DEFAULT_COLLECTIONS.join(',')).split(',').map(s => s.trim()).filter(Boolean);

function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

async function copyIndexes(srcCol, dstCol) {
  const srcIdxes = await srcCol.listIndexes().toArray();
  const filtered = srcIdxes.filter(ix => ix.name !== '_id_');
  if (!filtered.length) return { created: 0 };
  const specs = filtered.map(ix => ({ key: ix.key, name: ix.name, unique: !!ix.unique, sparse: !!ix.sparse, background: false }));
  try {
    await dstCol.createIndexes(specs);
    return { created: specs.length };
  } catch (e) {
    console.warn(`Index copy warning for ${dstCol.collectionName}:`, e.message);
    return { created: 0, error: e.message };
  }
}

function nowTs() {
  const d = new Date();
  const pad = (n)=> String(n).padStart(2,'0');
  return `${d.getUTCFullYear()}${pad(d.getUTCMonth()+1)}${pad(d.getUTCDate())}${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}`;
}

async function backupTargetCollection(dstDb, name) {
  const exists = await dstDb.listCollections({ name }).hasNext();
  if (!exists) return { skipped: true, reason: 'TARGET_MISSING' };
  const backupName = `${name}_backup_${nowTs()}`;
  try {
    await dstDb.collection(name).aggregate([
      { $match: {} },
      { $out: backupName }
    ], { allowDiskUse: true }).toArray();
    const count = await dstDb.collection(backupName).estimatedDocumentCount();
    return { success: true, backupName, count };
  } catch (e) {
    return { skipped: true, reason: e.message };
  }
}

async function withRetryTxn(client, fn, { retries = TX_MAX_RETRIES } = {}) {
  let attempt = 0;
  while (true) {
    const session = client.startSession();
    try {
      return await session.withTransaction(async () => {
        return await fn(session);
      }, {
        readConcern: { level: 'majority' },
        writeConcern: { w: 'majority' }
      });
    } catch (e) {
      attempt++;
      const msg = e?.errorLabels || [];
      if (attempt <= retries && (msg.includes('TransientTransactionError') || msg.includes('UnknownTransactionCommitResult'))) {
        console.warn(`Transaction retry ${attempt}/${retries}:`, e.message);
        await sleep(50 * attempt);
        continue;
      }
      throw e;
    } finally {
      await session.endSession().catch(()=>{});
    }
  }
}

async function migrateCollection(client, srcDb, dstDb, name) {
  const src = srcDb.collection(name);
  const dst = dstDb.collection(name);

  const count = await src.estimatedDocumentCount();
  console.log(`\n[${name}] source count: ${count}`);

  if (DROP_TARGET && !DRY_RUN) {
    try {
      await dst.drop();
      console.log(`[${name}] dropped existing target collection`);
    } catch (e) {
      if (!/ns not found/i.test(e.message)) console.warn(`[${name}] drop warning:`, e.message);
    }
  }

  // Optional backup of target before altering
  if (BACKUP_TARGET_BEFORE && !DRY_RUN) {
    const res = await backupTargetCollection(dstDb, name);
    if (res.success) console.log(`[${name}] target backup created: ${res.backupName} (${res.count} docs)`);
    else console.log(`[${name}] backup skipped: ${res.reason}`);
  }

  if (DRY_RUN) {
    const tgtCount = await dst.estimatedDocumentCount().catch(() => 0);
    console.log(`[${name}] DRY RUN complete — target currently has ${tgtCount} docs`);
    return { name, count, migrated: 0 };
  }

  let migrated = 0;
  const cursor = src.find({}, { batchSize: BATCH_SIZE });
  let batch = [];
  while (await cursor.hasNext()) {
    const doc = await cursor.next();
    batch.push({ updateOne: { filter: { _id: doc._id }, update: { $set: doc }, upsert: true } });
    if (batch.length >= BATCH_SIZE) {
      try {
        if (USE_TRANSACTIONS) {
          await withRetryTxn(client, async (session) => {
            const res = await dst.bulkWrite(batch, { ordered: false, session, writeConcern: { w: 'majority' } });
            migrated += (res.upsertedCount || 0) + (res.modifiedCount || 0) + (res.matchedCount || 0);
          });
        } else {
          const res = await dst.bulkWrite(batch, { ordered: false, writeConcern: { w: 'majority' } });
          migrated += (res.upsertedCount || 0) + (res.modifiedCount || 0) + (res.matchedCount || 0);
        }
      } catch (e) {
        console.warn(`[${name}] bulkWrite warning:`, e.message);
      }
      batch = [];
      await sleep(5); // tiny backoff
    }
  }
  if (batch.length) {
    try {
      if (USE_TRANSACTIONS) {
        await withRetryTxn(client, async (session) => {
          const res = await dst.bulkWrite(batch, { ordered: false, session, writeConcern: { w: 'majority' } });
          migrated += (res.upsertedCount || 0) + (res.modifiedCount || 0) + (res.matchedCount || 0);
        });
      } else {
        const res = await dst.bulkWrite(batch, { ordered: false, writeConcern: { w: 'majority' } });
        migrated += (res.upsertedCount || 0) + (res.modifiedCount || 0) + (res.matchedCount || 0);
      }
    } catch (e) {
      console.warn(`[${name}] final bulkWrite warning:`, e.message);
    }
  }

  // Create indexes AFTER copy (safer for unique constraints)
  if (COPY_INDEXES) {
    const res = await copyIndexes(src, dst);
    console.log(`[${name}] copied indexes post-migration: ${res.created}`);
  }

  const tgtCount = await dst.estimatedDocumentCount().catch(() => 0);
  console.log(`[${name}] migrated. target count: ${tgtCount}`);
  return { name, count, migrated };
}

async function verifyCollection(srcDb, dstDb, name) {
  const src = srcDb.collection(name);
  const dst = dstDb.collection(name);
  const counts = { srcEst: 0, dstEst: 0, srcExact: null, dstExact: null };
  counts.srcEst = await src.estimatedDocumentCount().catch(() => 0);
  counts.dstEst = await dst.estimatedDocumentCount().catch(() => 0);
  if (VERIFY_COUNTS) {
    counts.srcExact = await src.countDocuments({}).catch(() => null);
    counts.dstExact = await dst.countDocuments({}).catch(() => null);
  }
  let sampleOk = null;
  if (SAMPLE_VERIFY > 0 && counts.srcEst > 0) {
    try {
      const sampleSize = Math.min(SAMPLE_VERIFY, Math.max(1, Math.floor(counts.srcEst * 0.05)));
      const sample = await src.aggregate([{ $sample: { size: sampleSize } }, { $project: { _id: 1 } }]).toArray();
      let missing = 0;
      for (const s of sample) {
        const found = await dst.findOne({ _id: s._id }, { projection: { _id: 1 } });
        if (!found) missing++;
      }
      sampleOk = { checked: sample.length, missing };
    } catch (e) {
      sampleOk = { error: e.message };
    }
  }
  return { name, counts, sampleOk };
}

(async () => {
  console.log(`Starting DB migration: ${SOURCE_DB} -> ${TARGET_DB}`);
  console.log(`Collections: ${COLLECTIONS.join(', ')}`);
  console.log(`Options: DRY_RUN=${DRY_RUN} BATCH_SIZE=${BATCH_SIZE} COPY_INDEXES=${COPY_INDEXES} DROP_TARGET=${DROP_TARGET} USE_TRANSACTIONS=${USE_TRANSACTIONS} TX_MAX_RETRIES=${TX_MAX_RETRIES} BACKUP_TARGET_BEFORE=${BACKUP_TARGET_BEFORE} VERIFY_COUNTS=${VERIFY_COUNTS} SAMPLE_VERIFY=${SAMPLE_VERIFY}`);

  if (SOURCE_DB === TARGET_DB) {
    console.error('SOURCE_DB and TARGET_DB are the same. Aborting.');
    process.exit(1);
  }
  if (!DRY_RUN && MIGRATION_CONFIRM !== 'YES') {
    console.error("Refusing to run with DRY_RUN=false without MIGRATION_CONFIRM='YES'.");
    process.exit(1);
  }

  const client = new MongoClient(uri, { ignoreUndefined: true, retryWrites: true, w: 'majority' });
  try {
    await client.connect();
    const srcDb = client.db(SOURCE_DB);
    const dstDb = client.db(TARGET_DB);

    const results = [];
    for (const col of COLLECTIONS) {
      // verify existence lightly
      const exists = await srcDb.listCollections({ name: col }).hasNext();
      if (!exists) {
        console.warn(`Skipping '${col}' — not found in source DB`);
        continue;
      }
      const res = await migrateCollection(client, srcDb, dstDb, col);
      results.push(res);
    }

    console.log('\nSummary:');
    results.forEach(r => console.log(` - ${r.name}: source=${r.count}, migrated=${r.migrated}${DRY_RUN ? ' (dry-run)' : ''}`));
    if (!DRY_RUN) {
      console.log('\nVerification:');
      for (const col of results.map(r => r.name)) {
        const v = await verifyCollection(srcDb, dstDb, col);
        console.log(` - ${v.name}: srcEst=${v.counts.srcEst}, dstEst=${v.counts.dstEst}${VERIFY_COUNTS ? `, srcExact=${v.counts.srcExact}, dstExact=${v.counts.dstExact}` : ''}${v.sampleOk ? `, sample=${JSON.stringify(v.sampleOk)}` : ''}`);
      }
    }
    console.log('\nDone.');
  } catch (e) {
    console.error('Migration failed:', e);
    process.exitCode = 1;
  } finally {
    await client.close().catch(() => {});
  }
})();
