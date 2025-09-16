#!/usr/bin/env node
/*
 Quick QA for target artists after genre/audio backfill.
 - Uses only `normalizedGenres` as truth
 - Classifies EDM signals with specific subgenre keywords

 Usage (PowerShell):
   $env:MONGODB_URI="mongodb+srv://..."; $env:MONGODB_DB="sonar"
   node scripts/qa-compare-artists.js --city Toronto --limit 10 --names "Mathame,SOTA,HOLY PRIEST"
*/

const { connectToDatabase } = require('../lib/mongodb');

function parseArgs() {
  const args = process.argv.slice(2);
  const out = { city: 'Toronto', limit: 10, names: ['Mathame','SOTA','HOLY PRIEST'] };
  for (let i=0;i<args.length;i++) {
    const a = args[i];
    if (a === '--city' && args[i+1]) out.city = String(args[++i]);
    else if (a === '--limit' && args[i+1]) out.limit = parseInt(args[++i],10) || out.limit;
    else if (a === '--names' && args[i+1]) out.names = String(args[++i]).split(',').map(s=>s.trim()).filter(Boolean);
  }
  return out;
}

function classifyFromGenres(genres = []) {
  const g = (Array.isArray(genres) ? genres : []).map(x => String(x).toLowerCase());
  const edmKeywords = ['house','techno','trance','dubstep','drum & bass','dnb','bass','rave','electro','progressive','progressive house','hardstyle','psytrance','tech house','deep house'];
  const edmGeneric = ['edm','electronic','dance'];
  const nonEdmKeywords = ['rock','indie','pop','r&b','hip hop','hip-hop','country','jazz','classical','folk','blues','metal','reggae','world','bollywood','indian','pakistani','desi','sufi','qawwali','bhangra','punjabi','hindi','urdu','latin','alternative','singer-songwriter','punk','emo','grunge','soul','funk','gospel'];
  const hasEDMGenreSpecific = g.some(x => edmKeywords.some(k => x.includes(k)));
  const hasEDMGenreGeneric = g.some(x => edmGeneric.some(k => x.includes(k)));
  const hasNonEDMGenre = g.some(x => nonEdmKeywords.some(k => x.includes(k)));
  const hasEDMGenre = hasEDMGenreSpecific || (hasEDMGenreGeneric && !hasNonEDMGenre);
  return { hasEDMGenre, hasNonEDMGenre, isEDM: hasEDMGenre };
}

function safeDate(ev) { return ev.date || ev.startUtc || ev.startLocal || null; }
function venueName(ev) {
  if (!ev) return '';
  if (typeof ev.venue === 'string') return ev.venue;
  if (ev.venue && typeof ev.venue === 'object') return ev.venue.name || ev.venue.title || ev.venue.venue || ev.venue.city || '';
  return ev.city || '';
}

async function run() {
  const opts = parseArgs();
  const { db } = await connectToDatabase();
  const col = db.collection('events_unified');
  const now = new Date();
  const upcoming = { $or: [ { date: { $gte: now } }, { startUtc: { $gte: now } }, { startLocal: { $gte: now } } ] };
  const cityFilter = { $or: [ { 'venue.city': opts.city }, { city: opts.city } ] };

  for (const name of opts.names) {
    const rx = new RegExp(name, 'i');
    const ors = [
      { name: rx }, { title: rx }, { 'artists': rx }, { 'artists.name': rx }
    ];
    const q = { $and: [ upcoming, cityFilter, { $or: ors } ] };
    const docs = await col.find(q).limit(opts.limit).toArray();
    console.log(`\n=== ${name} (${opts.city}) -> ${docs.length} upcoming matches ===`);
    docs.forEach(d => {
      const genres = Array.isArray(d.normalizedGenres) ? d.normalizedGenres : [];
      const c = classifyFromGenres(genres);
      console.log({
        id: String(d._id),
        name: d.name || d.title,
        date: safeDate(d),
        venue: venueName(d),
        source: d.source || d.provider || null,
        normalizedGenres: genres,
        isEDM: c.isEDM,
        hasNonEDMGenre: c.hasNonEDMGenre,
        hasEDMGenre: c.hasEDMGenre,
        hasAudioProfile: !!(d.musicApiData && d.musicApiData.audioProfile)
      });
    });
  }
  process.exit(0);
}

run().catch(err => { console.error('QA compare failed:', err && err.message); process.exit(1); });
