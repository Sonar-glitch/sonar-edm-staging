#!/usr/bin/env node
/**
 * Seed/overwrite artistGenres for a given artist and optionally propagate to upcoming events.
 * Usage:
 *   node scripts/seed-artist-genres.js --artist="POPOF" --genres="acid techno,minimal techno,techno" --overwrite=1 --propagate=1
 * Env:
 *   MONGODB_URI, MONGODB_DB (default: sonar)
 */
const { MongoClient } = require('mongodb');

function getArg(name, defVal) {
  const m = process.argv.find(a => a.startsWith(`--${name}=`));
  if (!m) return defVal;
  const v = m.slice(name.length + 3);
  return v;
}
function toKey(s) { return String(s || '').trim().toLowerCase(); }

async function main() {
  const artist = getArg('artist', '').trim();
  const genresRaw = getArg('genres', '');
  const overwrite = ['1','true','yes','overwrite'].includes(toKey(getArg('overwrite', '0')));
  const propagate = ['1','true','yes'].includes(toKey(getArg('propagate', '1')));
  const upcomingOnly = !['0','false','no'].includes(toKey(getArg('upcomingOnly', '1')));

  if (!artist) {
    console.error('Missing --artist');
    process.exit(1);
  }
  const genres = Array.from(new Set(String(genresRaw).split(',').map(s => toKey(s)).filter(Boolean)));
  if (!genres.length) {
    console.error('Missing --genres (comma-separated)');
    process.exit(1);
  }

  const uri = process.env.MONGODB_URI;
  const dbName = process.env.MONGODB_DB || 'sonar';
  if (!uri) { console.error('Missing MONGODB_URI'); process.exit(1); }

  const client = new MongoClient(uri, { useNewUrlParser: true, useUnifiedTopology: true });
  try {
    await client.connect();
    const db = client.db(dbName);
    const artistGenresCol = db.collection('artistGenres');
    const eventsCol = db.collection('events_unified');

    const nameRegex = new RegExp(`^${artist.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i');
    const found = await artistGenresCol.findOne({ $or: [ { artistName: nameRegex }, { name: nameRegex }, { originalName: nameRegex } ] });
    let upserted = false, updated = false;
    if (found) {
      const existingGenres = Array.isArray(found.genres) ? found.genres.map(toKey) : [];
      const existingNG = Array.isArray(found.normalizedGenres) ? found.normalizedGenres.map(toKey) : [];
      const merged = overwrite ? genres : Array.from(new Set([...existingGenres, ...existingNG, ...genres]));
      await artistGenresCol.updateOne({ _id: found._id }, { $set: { genres: merged, normalizedGenres: merged, updatedAt: new Date(), source: found.source || 'manual' } });
      updated = true;
    } else {
      await artistGenresCol.insertOne({ artistName: artist, originalName: artist, name: artist, genres, normalizedGenres: genres, source: 'manual', createdAt: new Date(), updatedAt: new Date() });
      upserted = true;
    }

    let eventsScanned = 0, eventsUpdated = 0;
    if (propagate) {
      const now = new Date();
      const startOfTodayUtc = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
      const upcomingMatch = {
        $or: [
          { startUtc: { $gte: now } },
          { date: { $gte: startOfTodayUtc } },
          { startLocal: { $gte: now } }
        ]
      };
  const match = { $or: [ { artists: { $elemMatch: { name: nameRegex } } }, { artistList: nameRegex } ] };
      const query = upcomingOnly ? { $and: [ match, upcomingMatch ] } : match;
      const cursor = eventsCol.find(query).project({ normalizedGenres: 1 });
      const bulk = eventsCol.initializeUnorderedBulkOp();
      while (await cursor.hasNext()) {
        const ev = await cursor.next();
        eventsScanned++;
        const current = Array.isArray(ev?.normalizedGenres) ? ev.normalizedGenres.map(toKey) : [];
        const merged = Array.from(new Set([...current, ...genres]));
        if (merged.length > current.length) {
          bulk.find({ _id: ev._id }).updateOne({ $set: { normalizedGenres: merged } });
          eventsUpdated++;
        }
      }
      if (eventsUpdated) await bulk.execute().catch(()=>{});
    }

    console.log(JSON.stringify({ ok: true, artist, genres, upserted, updated, propagated: propagate, eventsScanned, eventsUpdated }, null, 2));
  } catch (e) {
    console.error('ERROR:', e && e.stack ? e.stack : (e?.message || e));
    process.exitCode = 1;
  } finally {
    try { await client.close(); } catch {}
  }
}

main();
