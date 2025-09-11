// Lightweight event link validation with allowlist + heuristic content checks
// Extract basic event details from HTML (JSON-LD preferred)
function extractEventDetailsFromHTML(html, sourceUrl) {
  if (!html) return null;
  const details = {};
  try {
    // Capture all JSON-LD blocks
    const scriptRegex = /<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
    let m;
    const nodes = [];
    while ((m = scriptRegex.exec(html))) {
      const raw = m[1].trim();
      try {
        const json = JSON.parse(raw);
        if (Array.isArray(json)) nodes.push(...json); else nodes.push(json);
      } catch {}
    }
    const eventNode = nodes.find(n => n && (n['@type'] === 'Event' || n['@type'] === 'MusicEvent'))
      || nodes.find(n => n && Array.isArray(n['@type']) && n['@type'].includes('Event'));
    if (eventNode) {
      if (eventNode.name) details.title = String(eventNode.name);
      if (eventNode.startDate) details.date = String(eventNode.startDate);
      if (eventNode.location) {
        const loc = eventNode.location;
        if (typeof loc === 'string') details.venueName = loc;
        else {
          if (loc.name) details.venueName = String(loc.name);
          const addr = loc.address || {};
          const locality = addr.addressLocality || addr.addresslocality || addr.city || addr.town;
          if (locality) details.city = String(locality);
        }
      }
      const performers = eventNode.performer || eventNode.performers || eventNode.attendee || [];
      const arr = Array.isArray(performers) ? performers : [performers];
      const names = arr.map(p => (typeof p === 'string' ? p : p?.name)).filter(Boolean);
      if (names.length) details.artists = names;
    }
  } catch {}

  // Fallbacks via meta tags if JSON-LD missing/partial
  try {
    if (!details.title) {
      const mt = /<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)/i.exec(html) ||
        /<meta[^>]+name=["']title["'][^>]+content=["']([^"']+)/i.exec(html);
      if (mt) details.title = mt[1];
    }
  } catch {}

  // Normalize
  if (details.title || details.date || details.venueName || (details.artists && details.artists.length)) {
    details.sourceUrl = sourceUrl;
    return details;
  }
  return null;
}

export async function validateEventLink(url) {
  try {
    if (!url || typeof url !== 'string') return { isValid: false, reason: 'missing_url' };
    let u;
    try { u = new URL(url.trim()); } catch { return { isValid: false, reason: 'invalid_url' }; }
    if (!/^https?:$/.test(u.protocol)) return { isValid: false, reason: 'unsupported_protocol' };

    const host = u.hostname.replace(/^www\./, '').toLowerCase();
    const path = (u.pathname || '').toLowerCase();

    const allow = [
      // Common event/ticketing sources
      'eventbrite.ca', 'eventbrite.com', 'eventbrite.co.uk',
      'ra.co', 'residentadvisor.net',
      'dice.fm', 'ticketmaster.com', 'ticketmaster.ca', 'ticketweb.ca', 'ticketweb.com',
      'tixr.com', 'universe.com', 'showclix.com', 'seetickets.com', 'axs.com',
      'facebook.com', 'fb.me', 'instagram.com', 'linktr.ee', 'bandsintown.com'
    ];
    const isAllowHost = allow.some(a => host === a || host.endsWith('.' + a));
    if (!isAllowHost) {
      // Soft heuristic allowed if schema.org Event detected later
    }

    const strongPatterns = [
      /eventbrite\.[^/]+\/e\//,
      /ra\.co\/events?\//,
      /residentadvisor\.net\/events?\//,
      /dice\.fm\/event\//,
      /facebook\.com\/events\//,
      /ticketmaster\.[^/]+\/event\//,
      /universe\.com\/events?\//,
      /showclix\.com\//,
      /seetickets\.com\//
    ];
    const urlStr = u.toString().toLowerCase();
  const matchesStrong = strongPatterns.some(rx => rx.test(urlStr));

    // Quick HEAD/GET check with timeout and JSON-LD heuristic
  let httpOk = false, hasEventSchema = false, details = null;
    try {
      const controller = new AbortController();
      const t = setTimeout(() => controller.abort(), 6000);
      const resp = await fetch(url, { method: 'GET', redirect: 'follow', signal: controller.signal, headers: { 'user-agent': 'SonarEDMBot/1.0' } });
      clearTimeout(t);
      httpOk = resp.ok;
      if (resp.ok && (resp.headers.get('content-type') || '').includes('text/html')) {
        const text = await resp.text();
    hasEventSchema = /"@type"\s*:\s*"Event"/i.test(text) || /schema\.org\/(Event|MusicEvent)/i.test(text) || /og:type\"?\s*content=\"?event/i.test(text);
    details = extractEventDetailsFromHTML(text, urlStr) || null;
      }
    } catch (e) {
      // ignore network errors; fall back to pattern checks
    }

  // Relax gating: if URL clearly matches trusted event pattern (e.g., RA/Eventbrite), accept even if fetch blocked
  const isValid = matchesStrong || (httpOk && (hasEventSchema || isAllowHost));
  return isValid
    ? { isValid: true, host, hasEventSchema, matchesStrong, details: details || undefined }
    : { isValid: false, reason: httpOk ? 'no_event_signature' : 'unreachable_or_non200', host, hasEventSchema, matchesStrong };
  } catch (e) {
    return { isValid: false, reason: 'validator_error', details: e.message };
  }
}
