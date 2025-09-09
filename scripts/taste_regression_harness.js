#!/usr/bin/env node
// Regression harness: fetch enhanced events with synthetic user profiles to assert invariants.
// Usage: node scripts/taste_regression_harness.js --city Toronto --email test@example.com --url http://localhost:3000

const axios = require('axios');
const yargs = require('yargs/yargs');
const { hideBin } = require('yargs/helpers');

const argv = yargs(hideBin(process.argv)).option('city',{type:'string',default:'Toronto'}).option('email',{type:'string',default:'harness@test.local'}).option('url',{type:'string',default:process.env.FRONTEND_APP_URL || 'http://localhost:3000'}).argv;

(async () => {
  const base = argv.url.replace(/\/$/,'');
  const qs = new URLSearchParams({ city: argv.city, email: argv.email, debugTaste: '1', enhance: 'false' });
  const url = `${base}/api/events/enhanced?${qs.toString()}`;
  console.log('🔗 Request:', url);
  try {
    const { data } = await axios.get(url);
    const events = data.events || [];
    console.log(`✅ Received ${events.length} events`);
    // Invariants
    let failures = 0;
    const integrityOk = !!data.userProfile && !!data.userProfile.topGenres && data.userProfile.topGenres.length >= 1;
    // 1. Non-EDM events should rarely exceed 55 unless user allows non-EDM
    const highNonEdm = events.filter(e => !e.classification?.isEDM && (e.personalizedScore||0) > 60);
    if (highNonEdm.length) { console.log(`❌ Invariant fail: ${highNonEdm.length} non-EDM events >60`); failures++; }
    else console.log('✅ Invariant: non-EDM score cap respected');
    // 2. Generic EDM only with low relevance should not exceed 82 after new cap
    const badGeneric = events.filter(e => e.classification?.genericEdmOnly && (e.edmRelevance||0) < 0.18 && (e.personalizedScore||0) > 82);
    if (badGeneric.length) { console.log(`❌ Invariant fail: ${badGeneric.length} generic weak EDM events >82`); failures++; }
    else console.log('✅ Invariant: generic EDM weak cap respected');
    // 3. If integrity incomplete, count of events >85 should be limited
    const highScores = events.filter(e => (e.personalizedScore||0) > 85);
    if (!integrityOk && highScores.length > 6) { console.log(`❌ Invariant fail: integrity incomplete but ${highScores.length} scores >85`); failures++; }
    else console.log('✅ Invariant: integrity-highscore coupling ok');
    // 4. EDM relevance must correlate with ranking (top 10 median relevance >= rest median)
    const top10 = events.slice(0,10); const rest = events.slice(10);
    function median(arr){ if(!arr.length) return 0; const s=[...arr].sort((a,b)=>a-b); const m=Math.floor(s.length/2); return s.length%2?s[m]:(s[m-1]+s[m])/2; }
    const medTop = median(top10.map(e=>e.edmRelevance||0));
    const medRest = median(rest.map(e=>e.edmRelevance||0));
    if (medTop < medRest - 0.05) { console.log(`❌ Invariant fail: edmRelevance median top10 ${medTop.toFixed(3)} < rest ${medRest.toFixed(3)}`); failures++; }
    else console.log('✅ Invariant: EDM relevance ordering ok');
    // 5. Taste breakdown presence
    const missingTaste = events.filter(e => !Array.isArray(e.scoreBreakdown) || !e.scoreBreakdown.some(b=>b[0]==='taste-genres'));
    if (missingTaste.length) { console.log(`❌ Invariant fail: ${missingTaste.length} events missing taste breakdown`); failures++; }
    else console.log('✅ Invariant: taste breakdown present');

    if (failures === 0) console.log('🎉 All invariants passed'); else process.exitCode = 1;
  } catch (e) {
    console.error('Request failed:', e.message);
    process.exitCode = 2;
  }
})();
