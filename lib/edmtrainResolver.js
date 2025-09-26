// Resolve edmtrain.com event pages to their underlying direct ticket links
// Caches in-memory and (optionally) in MongoDB for TTL reuse

const DEFAULT_TTL_MS = 1000 * 60 * 60 * 24 * 7; // 7 days
const memCache = new Map(); // key: edmtrain:<id> -> { url, resolvedUrl, updatedAt }

function now() { return Date.now(); }

function extractEdmtrainId(input) {
  try {
    if (!input) return null;
    if (typeof input === 'number') return String(input);
    const s = String(input);
    if (/^\d{3,}$/.test(s)) return s;
    // Common patterns: ...-423365, ?id=423365, /events/423365
    const m = s.match(/(?:-|\b|\/)(\d{3,})(?:\b|\?|#|\/|$)/);
    return m ? m[1] : null;
  } catch { return null; }
}

function rankUrl(u) {
  if (!u) return -1;
  const s = String(u).toLowerCase();
  if (/\bget-in\.com\b/.test(s)) return 100;
  if (/(ticketmaster|ticketweb|eventbrite|dice\.fm|axs\.com|tixr\.com|seetickets|see\.tickets|showclix|frontgatetickets|universe\.com|nightout\.com|prekindle\.com|ticketfairy\.com|showpass\.com|posh\.vip|posh\.events|etix\.com|moshtix\.com|ticketleap\.com|bigstub\.com|ticketbud\.com)\b/.test(s)) return 90;
  if (/(^|\.)ra\.co\b|residentadvisor/.test(s)) return 60;
  if (/(club|venue|tickets?|boxoffice|buy|purchase)/.test(s) && !/edmtrain\.com/.test(s)) return 70; // heuristic venue links
  if (/facebook\.com\/events|instagram\.com|linktr\.ee/.test(s)) return 40;
  if (/edmtrain\.com/.test(s)) return 0;
  return 50;
}

async function fetchHtml(url, { fetchImpl } = {}) {
  const nfetch = fetchImpl || (await import('node-fetch')).default;
  const resp = await nfetch(url, {
    headers: {
      'User-Agent': 'Mozilla/5.0 (compatible; Sonar-EDM/1.0; +https://sonar.edm)'
    },
    redirect: 'follow',
    timeout: 10_000
  });
  if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
  return await resp.text();
}

function pickFromAnchors($) {
  const candidates = [];
  let edmtrainTicketRedirect = null;
  $('a[href]').each((_, el) => {
    try {
      const href = String($(el).attr('href') || '').trim();
      const txt = ($(el).text() || '').toLowerCase();
      if (!href || href === '#' || href.startsWith('javascript:')) return;
      // Capture edmtrain ticket redirect links for special handling
      if (/edmtrain\.com/.test(href)) {
        if (/get=tickets/.test(href)) {
          edmtrainTicketRedirect = href;
        }
        // Skip plain edmtrain self-links for candidate list
        return;
      }
      // Prefer obvious ticket buttons
      const isTicketish = /(ticket|tickets|buy|purchase|box ?office)/i.test(txt) || /(ticket|tickets|buy|purchase|boxoffice)/i.test(href);
      if (isTicketish) candidates.push(href);
      // Also collect all external links as fallbacks
      if (/^https?:\/\//i.test(href)) candidates.push(href);
    } catch {}
  });
  // Attempt to extract tickets from JSON-LD if present
  try {
    const ld = [];
    $('script[type="application/ld+json"]').each((_, el) => {
      try {
        const raw = $(el).contents().text();
        if (!raw) return;
        const parsed = JSON.parse(raw);
        ld.push(parsed);
      } catch {}
    });
    const walk = (obj) => {
      if (!obj) return;
      if (typeof obj === 'string') {
        if (/^https?:\/\//i.test(obj)) candidates.push(obj);
        return;
      }
      if (Array.isArray(obj)) { obj.forEach(walk); return; }
      if (typeof obj === 'object') {
        const keys = ['url', 'sameAs', 'ticketUrl'];
        keys.forEach(k => { if (obj[k]) walk(obj[k]); });
        if (obj.offers) walk(obj.offers);
        if (obj.potentialAction && obj.potentialAction.target) walk(obj.potentialAction.target);
      }
    };
    ld.forEach(walk);
  } catch {}
  // Dedup while preserving order
  const seen = new Set();
  const uniq = candidates.filter(u => { if (seen.has(u)) return false; seen.add(u); return true; });
  // Rank
  let best = null, bestScore = -1;
  for (const u of uniq) {
    const sc = rankUrl(u);
    if (sc > bestScore) { best = u; bestScore = sc; }
  }
  return { best: best || null, edmtrainTicketRedirect };
}

async function resolveEdmtrainLink(idOrUrl, { db, ttlMs = DEFAULT_TTL_MS, fetchImpl } = {}) {
  try {
    const id = extractEdmtrainId(idOrUrl);
    if (!id) return null;
    const key = `edmtrain:${id}`;
    const nowMs = now();

    // Memory cache
    const mem = memCache.get(key);
    if (mem && (nowMs - (mem.updatedAt || 0)) < ttlMs && mem.resolvedUrl) {
      return mem.resolvedUrl;
    }

    // DB cache
    let mongoDoc = null;
    if (db) {
      try {
        mongoDoc = await db.collection('cache_resolved_ticket_links').findOne({ provider: 'edmtrain', id });
        if (mongoDoc && (nowMs - (mongoDoc.updatedAt || 0)) < ttlMs && mongoDoc.resolvedUrl) {
          memCache.set(key, { url: mongoDoc.url, resolvedUrl: mongoDoc.resolvedUrl, updatedAt: mongoDoc.updatedAt });
          return mongoDoc.resolvedUrl;
        }
      } catch {}
    }

    // Attempt fast-path: follow EDMTrain's universal ticket redirect for the event ID
    // Many pages render the Buy Tickets button via JS; the "?get=tickets" endpoint still 302s to the seller.
    const nfetch = fetchImpl || (await import('node-fetch')).default;
    let finalUrl = null;
    const tryFollowRedirect = async (startUrl) => {
      try {
        let current = startUrl;
        let hops = 0;
        while (hops < 5 && current) {
          const resp = await nfetch(current, { redirect: 'manual' });
          const loc = resp.headers.get('location');
          if (!loc) break;
          // Absolute or relative next
          const next = /^https?:\/\//i.test(loc) ? loc : new URL(loc, current).toString();
          if (/^https?:\/\//i.test(next) && !/edmtrain\.com/.test(next)) {
            return next;
          }
          current = next;
          hops++;
        }
      } catch {}
      return null;
    };
    // Try a few likely ticket redirect endpoints first
    const ticketRedirectCandidates = [
      `https://edmtrain.com/events/${id}?get=tickets`,
      // In case events path shape changes, try generic API redirect with query
      `https://edmtrain.com/api/redirect/events/${id}?get=tickets`,
    ];
    for (const u of ticketRedirectCandidates) {
      const resolved = await tryFollowRedirect(u);
      if (resolved) {
        finalUrl = resolved;
        break;
      }
    }

    // If fast-path failed, fetch and parse edmtrain event page
    const pageUrl = `https://edmtrain.com/api/redirect/events/${id}`; // lightweight redirect if available, else fallback to canonical page
    try {
      // Use redirect endpoint to find canonical page, then parse
      const r = await nfetch(pageUrl, { redirect: 'manual' });
      // Some setups may 302 to the canonical page; we want to parse the canonical afterwards
      const loc = r.headers.get('location');
      const canonical = loc && /^https?:\/\//.test(loc) ? loc : `https://edmtrain.com/events/${id}`;
      const html = await fetchHtml(canonical, { fetchImpl });
      const cheerio = (await import('cheerio')).default;
      const $ = cheerio.load(html);
      const picked = pickFromAnchors($);
      finalUrl = finalUrl || picked.best; // prefer fast-path if already found
      // If page has edmtrain ticket redirect, resolve it to external target
      if (!finalUrl && picked.edmtrainTicketRedirect) {
        try {
          let follow = picked.edmtrainTicketRedirect;
          if (!/^https?:\/\//i.test(follow)) {
            // make absolute
            follow = new URL(follow, canonical).toString();
          }
          finalUrl = await tryFollowRedirect(follow) || finalUrl;
        } catch {}
      }
    } catch {
      try {
        const html = await fetchHtml(`https://edmtrain.com/events/${id}`, { fetchImpl });
        const cheerio = (await import('cheerio')).default;
        const $ = cheerio.load(html);
        const picked = pickFromAnchors($);
        finalUrl = finalUrl || picked.best;
      } catch {}
    }

    // Persist
    const doc = { provider: 'edmtrain', id, url: `https://edmtrain.com/events/${id}`, resolvedUrl: finalUrl, updatedAt: nowMs };
    memCache.set(key, doc);
    if (db) {
      try {
        await db.collection('cache_resolved_ticket_links').updateOne(
          { provider: 'edmtrain', id },
          { $set: doc },
          { upsert: true }
        );
      } catch {}
    }
    return finalUrl || null;
  } catch {
    return null;
  }
}

module.exports = { resolveEdmtrainLink, extractEdmtrainId };
