// Lightweight event link validation with allowlist + heuristic content checks
// Enhanced extraction of event details from HTML (JSON-LD preferred)
function extractEventDetailsFromHTML(html, sourceUrl) {
  if (!html) return null;
  const details = { artists: [] };
  const lower = html.toLowerCase();

  const safePick = (obj, ...keys) => {
    for (const k of keys) {
      const v = obj?.[k];
      if (v !== undefined && v !== null) return v;
    }
    return undefined;
  };

  try {
    // Capture all JSON-LD blocks (handle arrays, nested graphs)
    const scriptRegex = /<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
    let m;
    const nodes = [];
    while ((m = scriptRegex.exec(html))) {
      const raw = (m[1] || '').trim();
      try {
        const json = JSON.parse(raw);
        if (Array.isArray(json)) nodes.push(...json);
        else if (json['@graph'] && Array.isArray(json['@graph'])) nodes.push(...json['@graph']);
        else nodes.push(json);
      } catch { /* ignore json parse issues per block */ }
    }

    // Try to pick primary Event or MusicEvent node
    const isEvent = (n) => {
      const t = n?.['@type'];
      return t === 'Event' || t === 'MusicEvent' || (Array.isArray(t) && t.includes('Event'));
    };
    const eventNode = nodes.find(isEvent);
    // Build map by @id to dereference Place/Organization
    const byId = new Map();
    nodes.forEach(n => { if (n && n['@id']) byId.set(n['@id'], n); });

    if (eventNode) {
      if (eventNode.name) details.title = String(eventNode.name);
      if (eventNode.startDate) details.date = String(eventNode.startDate);
      if (eventNode.endDate) details.endDate = String(eventNode.endDate);
      if (eventNode.doorTime) details.doors = String(eventNode.doorTime);

      // Location / Venue
      let loc = eventNode.location;
      if (typeof loc === 'string') {
        details.venueName = loc;
      } else if (loc && typeof loc === 'object') {
        // Dereference if location is a reference node
        if (loc['@id'] && byId.has(loc['@id'])) loc = byId.get(loc['@id']);
        if (loc.name) details.venueName = String(loc.name);
        const addr = loc.address || {};
        if (typeof addr === 'string') {
          details.address = addr;
        } else if (addr) {
          const street = safePick(addr, 'streetAddress', 'streetaddress');
          const locality = safePick(addr, 'addressLocality', 'addresslocality', 'city', 'town');
          const region = safePick(addr, 'addressRegion', 'addressregion', 'region', 'state', 'province');
          const postalCode = safePick(addr, 'postalCode', 'postalcode', 'zip');
          const country = safePick(addr, 'addressCountry', 'addresscountry', 'country');
          if (street) details.streetAddress = String(street);
          if (locality) details.city = String(locality);
          if (region) details.region = String(region);
          if (postalCode) details.postalCode = String(postalCode);
          if (country) details.country = typeof country === 'object' ? (country.name || '') : String(country);
          // Combined address for UI convenience
          const parts = [street, locality, region, postalCode, details.country].filter(Boolean);
          if (parts.length && !details.address) details.address = parts.join(', ');
        }
        const geo = loc.geo || {};
        const lat = safePick(geo, 'latitude', 'lat');
        const lon = safePick(geo, 'longitude', 'lon', 'lng');
        if (lat != null && lon != null) details.geo = { lat: Number(lat), lon: Number(lon) };
      }

      // Performers / Artists
      const performers = eventNode.performer || eventNode.performers || eventNode.attendee || eventNode.artist || [];
      const arr = Array.isArray(performers) ? performers : [performers];
      const artists = [];
    for (const p of arr) {
        if (!p) continue;
        if (typeof p === 'string') artists.push({ name: p });
        else {
          const a = { name: p.name || p['@name'] };
      const sameAs = p.sameAs || p.url || [];
      const urls = Array.isArray(sameAs) ? sameAs : [sameAs];
      const links = {};
      urls.forEach(u => {
            if (typeof u !== 'string') return;
            const s = u.toLowerCase();
            if (s.includes('open.spotify.com/artist') || s.includes('spotify.com/artist')) links.spotify = u;
            if (s.includes('soundcloud.com')) links.soundcloud = u;
          });
          if (Object.keys(links).length) a.links = links;
          if (a.name) artists.push(a);
        }
      }
      if (artists.length) details.artists = artists;
    }
  } catch { /* continue to meta fallbacks */ }

  // Fallbacks via meta tags if JSON-LD missing/partial
  try {
    if (!details.title) {
      const mt = /<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)/i.exec(html) ||
        /<meta[^>]+name=["']title["'][^>]+content=["']([^"']+)/i.exec(html) ||
        /<title>([^<]+)<\/title>/i.exec(html);
      if (mt) details.title = mt[1];
    }
    if (!details.flyerUrl) {
      const img = /<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)/i.exec(html);
      if (img) details.flyerUrl = img[1];
    }
    if (!details.city) {
      // Heuristic: meta tags often include city name
      const mcity = /<meta[^>]+property=["']og:locale:alternate["'][^>]+content=["'][^"']+\b([A-Z][a-z]+(?: [A-Z][a-z]+)*)\b/i.exec(html) ||
        /<meta[^>]+name=["']city["'][^>]+content=["']([^"']+)/i.exec(html);
      if (mcity) details.city = mcity[1];
    }
  if (!details.canonicalUrl) {
      const canon = /<link[^>]+rel=["']canonical["'][^>]+href=["']([^"']+)/i.exec(html);
      if (canon) details.canonicalUrl = canon[1];
    }
  } catch {}

  // RA specific heuristics and structured data
  let raBlocked = false;
  try {
    if (/\bra\.co\//i.test(sourceUrl || '')) {
      // Parse Next.js __NEXT_DATA__ when available for reliable fields
      try {
        const nextMatch = /<script[^>]+id=["']__NEXT_DATA__["'][^>]*>([\s\S]*?)<\/script>/i.exec(html);
        if (nextMatch && nextMatch[1]) {
          const nextData = JSON.parse(nextMatch[1]);
          const pp = nextData?.props?.pageProps || nextData?.pageProps || {};
          const ev = pp.event || pp.eventData || pp.page?.event || null;
          const pick = (obj, keys) => keys.reduce((acc,k)=> (acc!=null?acc:obj?.[k]), undefined);
          const candidate = ev || pp;
          if (candidate) {
            const name = pick(candidate, ['title','name']);
            const start = pick(candidate, ['start','startTime','start_date','startDate','date']);
            const end = pick(candidate, ['end','endTime','end_date','endDate']);
            const venueObj = pick(candidate, ['venue','location','place']) || {};
            const vname = pick(venueObj, ['name','title']);
            const vcity = pick(venueObj, ['city','locality','addressLocality']);
            const vaddr = pick(venueObj, ['address']);
            if (name && !details.title) details.title = String(name);
            if (start && !details.date) details.date = String(start);
            if (end && !details.endDate) details.endDate = String(end);
            if (vname && !details.venueName) details.venueName = String(vname);
            if (vcity && !details.city) details.city = String(vcity);
            if (typeof vaddr === 'string' && !details.address) details.address = vaddr;
          }
        }
      } catch {}
      // Detect anti-bot/captcha page early
      if (/captcha-delivery\.com|cf-error-details|Please enable JS and disable any ad blocker|Sorry, you have been blocked/i.test(html)) {
        raBlocked = true;
      }

      // Breadcrumb city e.g., <a href="/events/ca/toronto">Toronto</a>
      const bc = /<a[^>]+href=["']\/events\/[a-z]{2}\/([a-z\-]+)["'][^>]*>([^<]+)<\/a>/i.exec(html);
      if (bc && !details.city) details.city = bc[2];

      // Title fallback
  if (!details.title && !raBlocked) {
        const t = /<h1[^>]*>([^<]+)<\/h1>/i.exec(html);
        if (t) details.title = t[1].replace(/\s+/g,' ').trim();
      }

      // Venue fallback
      if (!details.venueName) {
        const v = /Venue<[^>]*>\s*<[^>]*>\s*<a[^>]*>([^<]+)<\/a>/i.exec(html)
          || /<div[^>]*class=["'][^"']*venue[^"']*["'][^>]*>\s*<a[^>]*>([^<]+)<\/a>/i.exec(html)
          || /Venue[\s\S]{0,200}?<a[^>]*>([^<]+)<\/a>/i.exec(html);
        if (v) details.venueName = v[1].trim();
      }

      // Date/time textual fallback
  if (!details.date && !raBlocked) {
        const d = /\b(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun)[^<]{0,50}?\b\d{1,2}\s+(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)\s+\d{4}[^<]{0,30}/i.exec(html);
        if (d) details.date = d[0];
      }
      // Extract RA event id
      const raId = /ra\.co\/events\/(\d{3,})/i.exec(sourceUrl || '') || /data-event-id=["'](\d{3,})["']/i.exec(html);
      if (raId) {
        details.externalIds = { ...(details.externalIds||{}), ra: raId[1] };
      }
    }
    // Eventbrite id
    const eb = /eventbrite\.[^\s\/?#]+\/e\/[^\s\/]+\-(\d{6,})/i.exec(sourceUrl || '');
    if (eb) details.externalIds = { ...(details.externalIds||{}), eventbrite: eb[1] };
  } catch {}

  // Provide dateISO suitable for <input type="datetime-local">
  try {
    const toLocalISO = (val) => {
      const dt = new Date(val);
      if (isNaN(dt.getTime())) return null;
      const pad = (n)=> String(n).padStart(2,'0');
      return `${dt.getFullYear()}-${pad(dt.getMonth()+1)}-${pad(dt.getDate())}T${pad(dt.getHours())}:${pad(dt.getMinutes())}`;
    };
    if (details.date) {
      details.dateISO = /\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(details.date) ? details.date.slice(0,16) : (toLocalISO(details.date) || undefined);
    }
    // Guard: if venueName equals city (RA sometimes exposes location=city), drop venueName
    if (details.venueName && details.city && String(details.venueName).trim().toLowerCase() === String(details.city).trim().toLowerCase()) {
      delete details.venueName;
    }
  } catch {}

  // Last-resort scan for Spotify/SoundCloud links in page (associate globally if none on artists)
  try {
    const sp = lower.match(/https?:\/\/(?:open\.)?spotify\.com\/artist\/[a-z0-9]+/g) || [];
    const sc = lower.match(/https?:\/\/soundcloud\.com\/[a-z0-9_\-/%]+/g) || [];
    if ((sp.length || sc.length) && (!Array.isArray(details.artists) || details.artists.length === 0)) {
      details.links = {};
      if (sp[0]) details.links.spotify = sp[0];
      if (sc[0]) details.links.soundcloud = sc[0];
    }
  } catch {}

  // Normalize shape for consumers
  if (Array.isArray(details.artists) && details.artists.length) {
    // Provide simple artists string list too
    details.artistNames = details.artists.map(a => typeof a === 'string' ? a : (a?.name || '')).filter(Boolean);
  }

  // Title-based artist fallback for Ticketweb/AXS/etc (e.g., "MATHAME @ DPRTMNT")
  try {
    if ((!details.artists || details.artists.length === 0) && details.title) {
      const title = String(details.title).trim();
      // Common separators indicating headliner-before-venue
      const sep = /(\s+@\s+|\s+at\s+|\s*\-|\s*\|\s*|\s+\+\s+)/i;
      const parts = title.split(sep).filter(Boolean);
      if (parts.length >= 1) {
        // Heuristic: first non-empty chunk before a venue separator is artist(s)
        const head = parts[0].trim();
        // Split on common delimiters for multiple artists
        const nameCandidates = head.split(/\s*,\s*|\s+\+\s+|\s*&\s*|\s+with\s+/i).map(s => s.trim()).filter(Boolean);
        const clean = (s) => s.replace(/\b(all ages|19\+|21\+|show|live|dj set|toronto|vip|early show)\b/gi, '').trim();
        const names = Array.from(new Set(nameCandidates.map(clean).filter(n => n && n.length >= 2 && /[a-z]/i.test(n))));
        if (names.length) {
          details.artists = names.slice(0, 5).map(n => ({ name: n }));
          details.artistNames = names;
        }
      }
    }
  } catch {}

  // Mark blocked for RA if detected
  if (raBlocked) {
    details.blocked = true;
    details.blockedReason = 'ra_captcha_or_bot_protection';
  }

  // For UI convenience, copy primary fields; also return if externalIds exist or blocked
  if (details.title || details.date || details.venueName || (details.artists && details.artists.length) || details.externalIds || details.blocked) {
    details.sourceUrl = sourceUrl;
    // Derive fingerprints for dedup (date|venue|title)
    try {
      const day = details.date ? new Date(details.date).toISOString().slice(0,10) : undefined;
      const norm = (s) => String(s||'').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g,'').replace(/[^a-z0-9]+/g,' ').trim().replace(/\s+/g,' ');
      const normalized = { title: norm(details.title), venue: norm(details.venueName) };
      if (day) details.dayKey = day;
      details.normalized = normalized;
      if (day && normalized.venue && normalized.title) details.eventKey = `${day}|${normalized.venue}|${normalized.title}`;
    } catch {}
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
      const t = setTimeout(() => controller.abort(), 10000);
      const resp = await fetch(url, {
        method: 'GET',
        redirect: 'follow',
        signal: controller.signal,
        headers: {
          'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
          'accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
          'accept-language': 'en-US,en;q=0.9',
          'cache-control': 'no-cache',
          'pragma': 'no-cache',
          'sec-fetch-dest': 'document',
          'sec-fetch-mode': 'navigate',
          'sec-fetch-site': 'none'
        }
      });
      clearTimeout(t);
      httpOk = resp.ok;
      const ctype = (resp.headers.get('content-type') || '');
      if (ctype.includes('text/html')) {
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
