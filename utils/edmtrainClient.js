// utils/edmtrainClient.js
// Thin EDMtrain API wrapper with in-memory rate limiting + caching + graceful degradation.
// Usage: const edmtrain = require('./utils/edmtrainClient'); await edmtrain.fetchEvents({ city: 'Toronto', days: 14 })
// Provides:
//  - Hourly + daily cap (configurable)
//  - Deduplicated concurrent requests (same key waits on same promise)
//  - Stale fallback: returns last successful payload if fresh request blocked or failed
//  - Basic jittered backoff for 429 / network errors
//  - Optional persistent cache (if CACHE_DIR env var is set)

const fs = require('fs');
const path = require('path');
// Rely on global fetch (Node 18+ / Next.js runtime) to avoid ESM import issues. No explicit require.

const API_KEY = process.env.EDMTRAIN_API_KEY || '';
const BASE_URL = 'https://edmtrain.com/api/events';

// Limits (tightened defaults – you can override via env)
const HOURLY_LIMIT = Number(process.env.EDMTRAIN_HOURLY_LIMIT || 40); // previously 80
const DAILY_LIMIT = Number(process.env.EDMTRAIN_DAILY_LIMIT || 400);  // previously 800
// Additional minute-level soft ceiling to prevent bursty spikes (not persisted across restarts)
const PER_MINUTE_LIMIT = Number(process.env.EDMTRAIN_PER_MIN_LIMIT || 6);
let minuteWindowStart = Date.now();
let minuteCount = 0;

// TTLs
const FRESH_TTL_MS = 15 * 60 * 1000; // 15 min: Acceptably fresh for events list
const STALE_MAX_MS = 24 * 60 * 60 * 1000; // 24h: beyond this we discard stale snapshot

// State
let hourlyWindowStart = Date.now();
let hourlyCount = 0;
let dailyWindowStart = Date.now();
let dailyCount = 0;

// In-memory cache: key -> { ts, data }
const memCache = new Map();
// In-flight dedupe: key -> promise
const inflight = new Map();

// Persistent cache optional
const CACHE_DIR = process.env.EDMTRAIN_CACHE_DIR || '';
if (CACHE_DIR) { try { fs.mkdirSync(CACHE_DIR, { recursive: true }); } catch {} }

function resetWindowsIfNeeded(){
  const now = Date.now();
  if (now - hourlyWindowStart >= 60*60*1000){ hourlyWindowStart = now; hourlyCount = 0; }
  if (now - dailyWindowStart >= 24*60*60*1000){ dailyWindowStart = now; dailyCount = 0; }
  if (now - minuteWindowStart >= 60*1000){ minuteWindowStart = now; minuteCount = 0; }
}

function checkBudget(){
  resetWindowsIfNeeded();
  if (minuteCount >= PER_MINUTE_LIMIT) return { allowed:false, reason:'minute_cap_reached' };
  if (hourlyCount >= HOURLY_LIMIT) return { allowed:false, reason:'hourly_cap_reached' };
  if (dailyCount >= DAILY_LIMIT) return { allowed:false, reason:'daily_cap_reached' };
  return { allowed:true };
}

function persistKeyPath(key){ return CACHE_DIR ? path.join(CACHE_DIR, `${key}.json`) : null; }
function loadPersistent(key){
  if (!CACHE_DIR) return null;
  try { const fp = persistKeyPath(key); if (fp && fs.existsSync(fp)){ const raw = fs.readFileSync(fp,'utf8'); const json = JSON.parse(raw); return json; } } catch {}
  return null;
}
function savePersistent(key, payload){
  if (!CACHE_DIR) return; try { const fp = persistKeyPath(key); fs.writeFileSync(fp, JSON.stringify(payload)); } catch {}
}

function buildKey(params){
  const { city, state, country, locationIds, startDate, endDate, days } = params;
  return [city||'', state||'', country||'', locationIds||'', startDate||'', endDate||'', days||''].join('|').replace(/\|+$/,'');
}

async function delay(ms){ return new Promise(r=>setTimeout(r, ms)); }

async function rawFetch(params){
  const qs = new URLSearchParams();
  // Provide both naming conventions (apiKey/client) to reduce risk of mismatch.
  if (API_KEY) { qs.set('apiKey', API_KEY); qs.set('client', API_KEY); }
  if (params.city) qs.set('city', params.city);
  if (params.state) qs.set('state', params.state);
  if (params.country) qs.set('country', params.country);
  if (params.locationIds) qs.set('locationIds', params.locationIds);
  if (params.startDate) qs.set('startDate', params.startDate);
  if (params.endDate) qs.set('endDate', params.endDate);
  if (params.days) qs.set('days', params.days);
  const url = `${BASE_URL}?${qs.toString()}`;
  const res = await fetch(url, { headers: { 'Accept':'application/json', 'User-Agent':'tiko-platform/1.0 (+rate-limited-cache)' } });
  if (!res.ok){ const text = await res.text(); const err = new Error(`EDMtrain ${res.status} ${text.slice(0,80)}`); err.status = res.status; throw err; }
  return res.json();
}

async function fetchWithBudget(params){
  const key = buildKey(params);
  // Serve from fresh cache
  const cached = memCache.get(key);
  if (cached && (Date.now() - cached.ts) < FRESH_TTL_MS){ return { data: cached.data, source:'memory-fresh' }; }

  const budget = checkBudget();
  if (!budget.allowed){
    // Attempt stale fallback
    if (cached) return { data: cached.data, source:'memory-stale', stale:true, reason:budget.reason };
    const disk = loadPersistent(key);
    if (disk && (Date.now() - disk.ts) < STALE_MAX_MS){ return { data: disk.data, source:'disk-stale', stale:true, reason:budget.reason }; }
    throw new Error(`edmtrain budget exceeded (${budget.reason}) and no stale cache`);
  }

  if (inflight.has(key)) return inflight.get(key);

  const p = (async()=>{
    let attempt=0; let lastErr;
    while (attempt < 3){
      try {
        const json = await rawFetch(params);
  minuteCount++; hourlyCount++; dailyCount++;
        const wrapped = { ts: Date.now(), data: json };
        memCache.set(key, wrapped);
        savePersistent(key, wrapped);
        return { data: json, source:'network', attempts: attempt+1 };
      } catch(e){
        lastErr = e; attempt++;
        if (e.status === 429){ await delay(500 * attempt + Math.random()*250); continue; }
        if (attempt < 3){ await delay(400 * attempt); continue; }
        break;
      }
    }
    // network failed: fallback to stale if possible
    const stale = memCache.get(key) || loadPersistent(key);
    if (stale){ return { data: stale.data, source:'stale-after-error', stale:true, error:lastErr?.message }; }
    throw lastErr || new Error('edmtrain unknown failure');
  })().finally(()=>{ inflight.delete(key); });
  inflight.set(key, p);
  return p;
}

async function fetchEvents(params = {}){
  // Accept days OR date range. If neither provided, default days=30.
  if (!params.days && !params.startDate){ params.days = 30; }
  return fetchWithBudget(params);
}

function getUsage(){
  resetWindowsIfNeeded();
  const now = Date.now();
  const cacheEntries = [];
  for (const [k,v] of memCache.entries()) {
    cacheEntries.push({ key:k, ageMs: now - v.ts });
  }
  return {
    minute: { used: minuteCount, limit: PER_MINUTE_LIMIT, resetInMs: (minuteWindowStart + 60*1000) - now },
    hourly: { used: hourlyCount, limit: HOURLY_LIMIT, resetInMs: (hourlyWindowStart + 60*60*1000) - now },
    daily: { used: dailyCount, limit: DAILY_LIMIT, resetInMs: (dailyWindowStart + 24*60*60*1000) - now },
    cache: { size: memCache.size, entries: cacheEntries.slice(0,50) },
    config: { freshTtlMs: FRESH_TTL_MS, staleMaxMs: STALE_MAX_MS }
  };
}

module.exports = { fetchEvents, getUsage, _internal:{ memCache, checkBudget, buildKey } };
