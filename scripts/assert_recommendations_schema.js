#!/usr/bin/env node
// Adaptive recommendations schema assertion with auth awareness & cookie support.
// Exit codes:
// 0 success (or auth required without cookie), 1 generic error, 2 non-200, 3 invalid JSON,
// 4 no events, 5 missing fields, 7 auth required WITH cookie (should have worked), 8 not found.
const https = require('https');
const targetUrl = process.env.RECS_URL || 'https://sonar-edm-staging.herokuapp.com/api/events/recommendations?adaptive=1';
let sessionCookie = process.env.SCHEMA_COOKIE || '';
if (sessionCookie) {
  // Sanitize: remove CR/LF and any stray header-breaking characters
  sessionCookie = sessionCookie.replace(/[\r\n]+/g,'').trim();
  // If someone pasted attributes with line breaks or spaces at ends, collapse internal excessive whitespace
  sessionCookie = sessionCookie.replace(/\s{2,}/g,' ');
  // Strip trailing semicolon which can create an empty cookie token
  sessionCookie = sessionCookie.replace(/;\s*$/,'');
}

function request(u){
  return new Promise((resolve,reject)=>{
    const urlObj = new URL(u);
    const opts = {
      hostname: urlObj.hostname,
      path: urlObj.pathname + urlObj.search,
      method: 'GET',
      protocol: urlObj.protocol,
      headers: { 'Accept':'application/json' }
    };
    if (sessionCookie) opts.headers['Cookie'] = sessionCookie;
    const req = https.request(opts, res=>{ let body=''; res.on('data',c=>body+=c); res.on('end',()=>resolve({ status:res.statusCode, body })); });
    req.on('error',reject); req.end();
  });
}

(async()=>{
  try {
    const { status, body } = await request(targetUrl);
    if (status === 401 || status === 403){
      const payload = { ok:false, authRequired:true, status, cookieProvided: !!sessionCookie };
      console.log(JSON.stringify(payload));
      process.exit(sessionCookie ? 7 : 0); // soft pass if no cookie
    }
    if (status === 404){
      console.error(JSON.stringify({ ok:false, status, error:'not_found' }));
      process.exit(8);
    }
    if (status !== 200){
      console.error(JSON.stringify({ ok:false, status, error:'non_200' }));
      process.exit(2);
    }
    let json; try { json = JSON.parse(body); } catch { console.error(JSON.stringify({ ok:false, error:'invalid_json'})); process.exit(3); }
    const events = Array.isArray(json.events) ? json.events : (Array.isArray(json)? json : []);
    if (!events.length){ console.error(JSON.stringify({ ok:false, error:'no_events'})); process.exit(4); }
    const first = events[0];
    const required = ['name','date'];
    const adaptiveReq = ['adaptiveScore','adaptiveMeta'];
    const missing = required.filter(k=> first[k] === undefined);
    const adaptiveMissing = adaptiveReq.filter(k=> first[k] === undefined);
    const ok = missing.length===0 && adaptiveMissing.length===0;
    console.log(JSON.stringify({ ok, missing, adaptiveMissing, status }));
    if (!ok) process.exit(5);
  } catch(e){
    console.error(JSON.stringify({ ok:false, error:e.message||'error' }));
    process.exit(1);
  }
})();
