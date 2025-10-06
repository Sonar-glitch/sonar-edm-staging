// scripts/mongo_index_audit.js
// Purpose: Audit MongoDB collection indexes to identify redundant single-field indexes
// that are fully covered by a compound index sharing the same leading key + direction.
//
// Usage:
//   node scripts/mongo_index_audit.js --uri <mongo_uri> [--apply] [--include collA,collB] [--exclude tmpA,tmpB] \
//        [--json] [--maxDrop 10]
//
// Behavior:
//   1. Enumerates all non-system collections (optionally filtered by --include/--exclude).
//   2. Gathers index metadata & collection stats (for index size estimates).
//   3. Marks a single-field index as redundant if a compound index exists whose first key
//      matches the single index's field & direction. (Skips unique singles, and NEVER drops _id_.)
//   4. Skips risky / special index types: text, hashed, wildcard ($**), TTL (expireAfterSeconds),
//      partialFilterExpression, sparse (kept for safety), and any where dropping could change semantics.
//   5. Outputs a structured report; with --json emits machine-readable JSON.
//   6. With --apply actually drops redundant indexes (capped by --maxDrop if provided) and reports reclaimed size.
//
// Safeguards:
//   - Does not drop: _id_, unique, text, hashed, wildcard, TTL, partial, sparse.
//   - Optional max drop cap via --maxDrop.
//   - Dry by default (must pass --apply to drop).
//
// Notes:
//   Reclaimed size is approximate (sum of reported indexSizes before drop). Actual storage
//   release may lag due to WiredTiger reuse.

const { MongoClient } = require('mongodb');

function getArg(flag){
  const idx = process.argv.indexOf(flag);
  return idx === -1 ? undefined : process.argv[idx+1];
}

function hasFlag(flag){
  return process.argv.includes(flag);
}

async function main(){
  const uri = getArg('--uri');
  if (!uri){ console.error('Missing --uri <connection_string>'); process.exit(1); }
  const apply = hasFlag('--apply');
  const jsonOut = hasFlag('--json');
  const includeRaw = getArg('--include'); // comma list
  const excludeRaw = getArg('--exclude');
  const maxDropRaw = getArg('--maxDrop');
  const maxDrop = maxDropRaw ? parseInt(maxDropRaw,10) : undefined;
  if (maxDropRaw && (isNaN(maxDrop) || maxDrop < 0)) { console.error('--maxDrop must be a non-negative integer'); process.exit(1); }
  const includeSet = includeRaw ? new Set(includeRaw.split(',').map(s=>s.trim()).filter(Boolean)) : null;
  const excludeSet = excludeRaw ? new Set(excludeRaw.split(',').map(s=>s.trim()).filter(Boolean)) : new Set();

  const client = new MongoClient(uri, { maxPoolSize:4 });
  await client.connect();
  const dbName = uri.split('/').pop().split('?')[0];
  const adminDb = client.db(dbName);
  const collections = await adminDb.collections();
  const report = [];
  let totalPotentialBytes = 0;
  let totalDroppedBytes = 0;
  let totalRedundant = 0;
  let dropCounter = 0;

  for (const coll of collections){
    const name = coll.collectionName;
    if (name.startsWith('system.')) continue;
    if (includeSet && !includeSet.has(name)) continue;
    if (excludeSet.has(name)) continue;

    const stats = await coll.stats({ scale:1 }).catch(()=>null); // may fail for views
    const indexSizes = stats && stats.indexSizes ? stats.indexSizes : {};
    const indexes = await coll.indexes();

    const single = indexes.filter(i => Object.keys(i.key).length === 1 && i.name !== '_id_');
    const compound = indexes.filter(i => Object.keys(i.key).length > 1);
    const redundant = [];
    for (const s of single){
      const [field, dir] = Object.entries(s.key)[0];
      // Safety: skip special / semantic indexes
      if (s.unique) continue; // unique singles kept
      if (s.partialFilterExpression) continue;
      if (s.expireAfterSeconds) continue; // TTL
      if (s.sparse) continue; // semantics differ
      // Detect text/hashed/wildcard
      if (dir === 'text' || dir === 'hashed') continue;
      if (field.includes('$**')) continue;
      let covered = false;
      for (const c of compound){
        const entries = Object.entries(c.key);
        const [firstField, firstDir] = entries[0];
        if (firstField === field && firstDir === dir){
          // If compound is text/hashed/wildcard/partial/TTL/unique in a way that changes semantics, skip
          if (c.partialFilterExpression || c.expireAfterSeconds || c.sparse) { continue; }
          const hasSpecial = entries.some(([f, d]) => d === 'text' || d === 'hashed' || f.includes('$**'));
          if (hasSpecial) continue;
          covered = true; break;
        }
      }
      if (covered){
        const sizeBytes = indexSizes[s.name] || 0;
        totalPotentialBytes += sizeBytes;
        redundant.push({ name: s.name, field, direction: dir, sizeBytes });
      }
    }

    let dropped = [];
    let droppedBytes = 0;
    if (apply && redundant.length){
      for (const r of redundant){
        if (maxDrop !== undefined && dropCounter >= maxDrop) break;
        try {
          await coll.dropIndex(r.name);
          dropped.push(r.name);
          droppedBytes += r.sizeBytes || 0;
          totalDroppedBytes += r.sizeBytes || 0;
          dropCounter++;
        } catch(e){
          console.warn('Drop failed', name, r.name, e.message);
        }
      }
    }
    if (redundant.length){
      totalRedundant += redundant.length;
      report.push({
        collection: name,
        singleCount: single.length,
        compoundCount: compound.length,
        redundantCount: redundant.length,
        redundant: redundant.map(r=>({ name:r.name, field:r.field, direction:r.direction, sizeBytes:r.sizeBytes })),
        potentialReclaimBytes: redundant.reduce((a,b)=>a+(b.sizeBytes||0),0),
        dropped,
        droppedBytes
      });
    }
  }

  const summary = {
    db: dbName,
    collectionsWithRedundancy: report.length,
    totalRedundantIndexes: totalRedundant,
    potentialReclaimBytes: totalPotentialBytes,
    applied: apply,
    droppedIndexes: dropCounter,
    reclaimedBytes: totalDroppedBytes,
    maxDrop: maxDrop === undefined ? null : maxDrop,
    include: includeSet ? Array.from(includeSet) : null,
    exclude: excludeSet.size ? Array.from(excludeSet) : null,
    timestamp: new Date().toISOString()
  };

  if (jsonOut){
    console.log(JSON.stringify({ summary, report }, null, 2));
  } else {
    console.log('Index Audit Summary');
    report.forEach(r=>console.log(JSON.stringify(r)));
    console.log('---');
    console.log(JSON.stringify(summary));
    if (!apply){ console.log('Re-run with --apply to drop redundant indexes (respecting safeguards).'); }
  }
  await client.close();
}

main().catch(e=>{ console.error('Audit failed', e); process.exit(1); });
