#!/usr/bin/env node
// Seed artistGenres with placeholders for all artists found in events_unified and events
// Usage:
//   node scripts/seed-artist-genres-from-events.js [--since 2024-01-01] [--limit 8000] [--dry-run]

const { connectToDatabase } = require('../lib/mongodb');

function getArg(name, def) {
  const i = process.argv.findIndex(a => a === `--${name}`);
  if (i >= 0) {
    const v = process.argv[i+1];
    if (v && !v.startsWith('--')) return v;
    return true; // flag-only like --dry-run
  }
  return def;
}

function cleanArtistName(name) {
  if (!name || typeof name !== 'string') return '';
  return name
    .trim()
    .replace(/\s+/g, ' ')
    .replace(/[""'']/g, '"')
    .replace(/&amp;/g, '&')
    .replace(/\(.*?\)/g, '')
    .replace(/\s+$/g, '')
    .replace(/^the\s+/i, '')
    .trim();
}

async function main() {
  const sinceStr = getArg('since', null);
  const limit = parseInt(getArg('limit', '8000'), 10) || 8000;
  const dryRun = !!getArg('dry-run', false);

  const { db } = await connectToDatabase();
  const colUnified = db.collection('events_unified');
  const colEvents = db.collection('events');
  const colArtists = db.collection('artistGenres');

  const dateFilter = sinceStr ? new Date(sinceStr) : null;
  const baseDateFilter = dateFilter ? {
    $or: [
      { date: { $gte: dateFilter } },
      { startUtc: { $gte: dateFilter } },
      { startLocal: { $gte: dateFilter } }
    ]
  } : {};

  console.log('Seeding artistGenres from events...');
  console.log({ since: sinceStr || '(none)', limit, dryRun });

  const unified = await colUnified.find(baseDateFilter).project({ artists: 1, artistList: 1 }).limit(limit).toArray();
  const events = await colEvents.find(baseDateFilter).project({ artists: 1, artistList: 1 }).limit(limit).toArray();
  console.log(`Loaded ${unified.length} events_unified and ${events.length} events`);

  const unique = new Set();
  function addFrom(ev) {
    const listA = Array.isArray(ev.artistList) ? ev.artistList : [];
    listA.forEach(n => { const s = cleanArtistName(String(n||'')); if (s) unique.add(s); });
    const listB = Array.isArray(ev.artists) ? ev.artists : [];
    listB.forEach(a => {
      const n = typeof a === 'object' && a ? (a.name || a.artist || a.title || '') : String(a||'');
      const s = cleanArtistName(n);
      if (s) unique.add(s);
    });
  }
  unified.forEach(addFrom);
  events.forEach(addFrom);
  const names = Array.from(unique);
  console.log(`Found ${names.length} unique artist names`);

  const existing = await colArtists.find({
    $or: [
      { name: { $in: names } },
      { artist: { $in: names } },
      { artistName: { $in: names } },
      { originalName: { $in: names } }
    ]
  }).project({ name: 1, artist: 1, artistName: 1, originalName: 1 }).toArray();
  const existingSet = new Set(existing.map(d => (d.originalName || d.artistName || d.name || d.artist || '').toLowerCase()));

  const toInsert = names.filter(n => !existingSet.has(n.toLowerCase()));
  console.log(`New artists to insert: ${toInsert.length}`);

  if (dryRun) {
    console.log('Dry-run: sample of new artists:', toInsert.slice(0, 20));
    process.exit(0);
  }

  let inserted = 0, failed = 0;
  for (const n of toInsert) {
    try {
      const doc = {
        originalName: n,
        artistName: n,
        name: n,
        spotifyId: null,
        genres: [],
        normalizedGenres: [],
        popularity: 0,
        needsSpotifyEnrichment: true,
        needsEssentiaAnalysis: false,
        createdAt: new Date(),
        lastUpdated: new Date(),
        source: 'seed-from-events',
        version: '1.0'
      };
      await colArtists.insertOne(doc);
      inserted++;
      if (inserted % 100 === 0) console.log(`Inserted ${inserted}/${toInsert.length}...`);
    } catch (e) {
      failed++;
      if (failed <= 5) console.warn('Insert failed for', n, e && e.message);
    }
  }

  console.log(`Done. Inserted=${inserted}, Failed=${failed}`);
  process.exit(0);
}

main().catch(err => { console.error('Seed failed:', err && err.message); process.exit(1); });
