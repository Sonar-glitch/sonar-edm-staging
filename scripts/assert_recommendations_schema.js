#!/usr/bin/env node
// Quick schema assertion for /api/events/recommendations adaptive variant.
// Exits non-zero if required fields missing in first item.
const https = require('https');
const url = process.env.RECS_URL || 'https://sonar-edm-staging.herokuapp.com/api/events/recommendations?adaptive=1';

function get(u) { return new Promise((resolve,reject)=>{ https.get(u, r=>{ let d=''; r.on('data',c=>d+=c); r.on('end',()=>resolve({status:r.statusCode, body:d})); }).on('error',reject); }); }

(async ()=>{
  try {
    const { status, body } = await get(url);
    if (status !== 200) { console.error(JSON.stringify({ ok:false, status, error:'non_200' })); process.exit(2); }
    let json; try { json = JSON.parse(body); } catch { console.error(JSON.stringify({ ok:false, error:'invalid_json'})); process.exit(3); }
    if (!Array.isArray(json.events || json) || (json.events||json).length === 0) {
      console.error(JSON.stringify({ ok:false, error:'no_events'})); process.exit(4);
    }
    const first = (json.events||json)[0];
    const required = ['name','date'];
    const adaptiveReq = ['adaptiveScore','adaptiveMeta'];
    const missing = required.filter(k=> first[k] === undefined);
    const adaptiveMissing = adaptiveReq.filter(k=> first[k] === undefined);
    const result = { ok: missing.length===0, missing, adaptiveMissing, status };
    console.log(JSON.stringify(result));
    if (missing.length || adaptiveMissing.length) process.exit(5);
  } catch (e) {
    console.error(JSON.stringify({ ok:false, error:e.message }));
    process.exit(1);
  }
})();
