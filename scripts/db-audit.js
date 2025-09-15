#!/usr/bin/env node
/*
  DB Audit: Compares key collections across two DBs (same cluster)
  Usage (PowerShell):
    heroku run -a sonar-edm-staging node scripts/db-audit.js --db1=sonar --db2=test
*/
const { MongoClient } = require('mongodb');

const uri = process.env.MONGODB_URI;
if (!uri) {
  console.error('Missing MONGODB_URI');
  process.exit(1);
}

function parseArgs() {
  const args = process.argv.slice(2);
  const out = {};
  for (const a of args) {
    const m = a.match(/^--([^=]+)=(.*)$/);
    if (m) out[m[1]] = m[2];
  }
  return out;
}

const argv = parseArgs();
const DB1 = argv.db1 || process.env.DB1 || 'sonar';
const DB2 = argv.db2 || process.env.DB2 || 'test';

const DEFAULT_COLLECTIONS = (
  argv.cols ? argv.cols.split(',') : [
    // Events + pipeline
    'events_unified', 'events_ticketmaster', 'worker_status', 'cityRequests', 'city_fetch_history',
    // Admin + QA
    'submissions', 'venues', 'artists', 'normalized_genres',
    // User domain (best-effort names; ok if missing)
    'users', 'userProfiles', 'taste_profiles', 'sound_profiles'
  ]
);

const TIMESTAMP_FIELDS = ['updatedAt', 'lastUpdated', 'timestamp', 'createdAt'];

async function latestTimestamp(db, colName) {
  const col = db.collection(colName);
  for (const f of TIMESTAMP_FIELDS) {
    const doc = await col.find({ [f]: { $exists: true } }).sort({ [f]: -1 }).project({ [f]: 1 }).limit(1).next();
    if (doc && doc[f]) return { field: f, value: doc[f] };
  }
  return null;
}

async function auditDb(client, dbName, collections) {
  const db = client.db(dbName);
  const result = {};
  for (const c of collections) {
    try {
      const col = db.collection(c);
      const count = await col.estimatedDocumentCount().catch(() => col.countDocuments());
      const latest = await latestTimestamp(db, c);
      result[c] = {
        count,
        latest: latest ? { field: latest.field, iso: new Date(latest.value).toISOString() } : null
      };
    } catch (e) {
      result[c] = { error: e.message };
    }
  }
  return result;
}

function compare(a, b) {
  const keys = Array.from(new Set([...Object.keys(a), ...Object.keys(b)])).sort();
  const out = {};
  for (const k of keys) {
    const A = a[k] || {};
    const B = b[k] || {};
    out[k] = {
      db1: A,
      db2: B,
      deltas: (A.count != null && B.count != null) ? { count: (A.count - B.count) } : null,
      notes: (!A.count && B.count) ? 'missing in db1' : (!B.count && A.count) ? 'missing in db2' : undefined
    };
  }
  return out;
}

(async () => {
  const client = new MongoClient(uri, { ignoreUndefined: true });
  await client.connect();
  try {
    const [r1, r2] = await Promise.all([
      auditDb(client, DB1, DEFAULT_COLLECTIONS),
      auditDb(client, DB2, DEFAULT_COLLECTIONS)
    ]);
    const cmp = compare(r1, r2);
    const payload = {
      ok: true,
      cluster: (function getHost(u){ try { return u.replace(/:\/\/[^@]*@/, '://').split('://')[1].split('/')[0]; } catch { return null; } })(uri),
      db1: { name: DB1, stats: r1 },
      db2: { name: DB2, stats: r2 },
      compare: cmp,
      generatedAt: new Date().toISOString()
    };
    console.log(JSON.stringify(payload, null, 2));
  } catch (e) {
    console.error(JSON.stringify({ ok: false, error: e.message }));
    process.exit(1);
  } finally {
    await client.close();
  }
})();
