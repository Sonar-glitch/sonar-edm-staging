#!/usr/bin/env node
const { connectToDatabase } = require('../lib/mongodb');

async function main() {
  const namesArg = process.argv.slice(2).join(' ').trim();
  const names = namesArg ? namesArg.split(',').map(s=>s.trim()) : ['Mathame','SOTA','HOLY PRIEST'];
  const { db } = await connectToDatabase();
  const col = db.collection('artistGenres');
  for (const n of names) {
    const rx = new RegExp(n, 'i');
    const docs = await col.find({ $or: [ { name: rx }, { artist: rx }, { artistName: rx }, { originalName: rx } ] }).limit(5).toArray();
    console.log(`\n== ${n} -> ${docs.length} matches ==`);
    docs.forEach(d => {
      console.log({ id: String(d._id), name: d.name || d.artist || d.artistName || d.originalName, genres: d.normalizedGenres || d.genres || [], hasEssentia: !!d.essentiaAudioProfile });
    });
  }
  process.exit(0);
}

main().catch(err => { console.error('Failed:', err && err.message); process.exit(1); });
