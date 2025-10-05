// scripts/mongo_index_audit.js
// Audits indexes for redundancy & suggests / executes drops of covered single-field indexes.
// Run: node scripts/mongo_index_audit.js --uri <mongo_uri> [--apply]
// Strategy:
//  1. Load indexes per collection
//  2. For each single-field index (a), if there exists a compound index (a, b, ..) with same direction on a as prefix -> mark redundant
//  3. Optionally drop redundant indexes when --apply specified
//  4. Print summary counts and before/after
// Safe guards: never drop _id_, system collections, or unique indexes.

const { MongoClient } = require('mongodb');

async function main(){
  const uriArgIdx = process.argv.indexOf('--uri');
  if (uriArgIdx === -1) { console.error('Missing --uri <connection_string>'); process.exit(1); }
  const uri = process.argv[uriArgIdx+1];
  const apply = process.argv.includes('--apply');
  const client = new MongoClient(uri, { maxPoolSize:4 });
  await client.connect();
  const dbName = uri.split('/').pop().split('?')[0];
  const adminDb = client.db(dbName);
  const collections = await adminDb.collections();
  const report = [];
  for (const coll of collections){
    const name = coll.collectionName;
    if (name.startsWith('system.')) continue;
    const indexes = await coll.indexes();
    const single = indexes.filter(i => Object.keys(i.key).length === 1 && i.name !== '_id_');
    const compound = indexes.filter(i => Object.keys(i.key).length > 1);
    const redundant = [];
    for (const s of single){
      const [field, dir] = Object.entries(s.key)[0];
      let covered = false;
      for (const c of compound){
        const entries = Object.entries(c.key);
        const [firstField, firstDir] = entries[0];
        if (firstField === field && firstDir === dir){
          // prefix match
          // If single is unique but compound not unique, keep single; also skip unique singles.
          if (s.unique){ covered=false; continue; }
          covered = true; break;
        }
      }
      if (covered){ redundant.push(s); }
    }
    let dropped = [];
    if (apply && redundant.length){
      for (const r of redundant){
        try { await coll.dropIndex(r.name); dropped.push(r.name); } catch(e){ console.warn('Drop failed', name, r.name, e.message); }
      }
    }
    if (redundant.length){
      report.push({ collection:name, single:single.length, compound:compound.length, redundant: redundant.map(r=>r.name), dropped });
    }
  }
  console.log('Index Audit Summary');
  for (const r of report){ console.log(JSON.stringify(r)); }
  console.log(`Collections with redundancy: ${report.length}`);
  if (!apply){ console.log('Re-run with --apply to drop redundant indexes'); }
  await client.close();
}

main().catch(e=>{ console.error('Audit failed', e); process.exit(1); });
