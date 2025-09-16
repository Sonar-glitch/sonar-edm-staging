#!/usr/bin/env node
/*
 Targeted backfill by artist names:
 - For upcoming events in a city whose name/title/artists contain a provided name
 - Derive `normalizedGenres` from artistGenres only
 - Set `musicApiData.audioProfile` from artist essentia average features if available

 Usage (PowerShell):
   $env:MONGODB_URI="mongodb+srv://..."; $env:MONGODB_DB="sonar"
   node scripts/targeted-backfill-by-artist.js --city Toronto --names "Mathame,SOTA,HOLY PRIEST" --no-dry-run
*/

const { connectToDatabase } = require('../lib/mongodb');

function parseArgs() {
  const args = process.argv.slice(2);
  const out = { city: 'Toronto', since: null, names: [], dryRun: true, limit: 300 };
  for (let i=0;i<args.length;i++) {
    const a = args[i];
    if (a === '--city' && args[i+1]) out.city = String(args[++i]);
    else if (a === '--since' && args[i+1]) out.since = new Date(args[++i]);
    else if (a === '--names' && args[i+1]) out.names = String(args[++i]).split(',').map(s=>s.trim()).filter(Boolean);
    else if (a === '--no-dry-run') out.dryRun = false;
    else if (a === '--limit' && args[i+1]) out.limit = parseInt(args[++i],10) || out.limit;
  }
  if (!out.since || isNaN(out.since)) out.since = new Date();
  if (!Array.isArray(out.names) || out.names.length === 0) throw new Error('Provide --names comma-separated');
  return out;
}

async function getArtistInfo(db, name) {
  const ag = db.collection('artistGenres');
  const doc = await ag.findOne({ $or: [ { name }, { artist: name }, { artistName: name } ] }, { projection: { normalizedGenres: 1, genres: 1, essentiaAudioProfile: 1 } });
  if (!doc) return null;
  const genres = (Array.isArray(doc.normalizedGenres) && doc.normalizedGenres.length) ? doc.normalizedGenres
               : (Array.isArray(doc.genres) ? doc.genres : []);
  const avg = doc.essentiaAudioProfile?.averageFeatures || null;
  let audioProfile = null;
  if (avg) {
    const num = k => { const v = Number(avg[k]); return Number.isFinite(v) ? +v.toFixed(3) : null; };
    audioProfile = {
      energy: num('energy'),
      danceability: num('danceability'),
      valence: num('valence'),
      acousticness: num('acousticness')
    };
    Object.keys(audioProfile).forEach(k => { if (audioProfile[k] == null) delete audioProfile[k]; });
    if (Object.keys(audioProfile).length === 0) audioProfile = null;
  }
  return { genres: Array.from(new Set(genres.map(g => String(g).toLowerCase()))), audioProfile };
}

async function run() {
  const opts = parseArgs();
  const { db } = await connectToDatabase();
  const col = db.collection('events_unified');
  const cityFilter = { $or: [ { 'venue.city': opts.city }, { city: opts.city } ] };
  const upcoming = { $or: [ { date: { $gte: opts.since } }, { startUtc: { $gte: opts.since } }, { startLocal: { $gte: opts.since } } ] };

  let totalUpdated = 0, totalCandidates = 0;

  for (const name of opts.names) {
    const artist = await getArtistInfo(db, name);
    if (!artist) { console.warn(`No artistGenres found for "${name}"`); continue; }
    const rx = new RegExp(name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
    const ors = [ { name: rx }, { title: rx }, { artists: rx }, { 'artists.name': rx } ];
    const q = { $and: [ upcoming, cityFilter, { $or: ors } ] };
    const docs = await col.find(q, { projection: { normalizedGenres: 1, musicApiData: 1, name: 1, title: 1, date: 1, startUtc: 1, startLocal: 1, venue: 1 } }).limit(opts.limit).toArray();
    console.log(`Candidates for ${name}: ${docs.length}`);
    totalCandidates += docs.length;
    for (const d of docs) {
      const hasNorm = Array.isArray(d.normalizedGenres) && d.normalizedGenres.length > 0;
      const hasAudio = !!(d.musicApiData && d.musicApiData.audioProfile);
      const update = {};
      if (!hasNorm && artist.genres && artist.genres.length) update.normalizedGenres = artist.genres;
      if (!hasAudio && artist.audioProfile) update.musicApiData = { ...(d.musicApiData || {}), audioProfile: artist.audioProfile };
      if (Object.keys(update).length === 0) continue;
      if (opts.dryRun) {
        console.log(`[DRY_RUN] ${name} -> would update ${String(d._id)} (${d.name || d.title})`, update);
      } else {
        await col.updateOne({ _id: d._id }, { $set: update });
        totalUpdated += 1;
      }
    }
  }

  console.log(JSON.stringify({ ok: true, totalCandidates, totalUpdated, dryRun: opts.dryRun }, null, 2));
  process.exit(0);
}

run().catch(err => { console.error('Targeted backfill failed:', err && err.message); process.exit(1); });
