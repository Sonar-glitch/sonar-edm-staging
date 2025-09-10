// Lightweight event link validation with allowlist + heuristic content checks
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
    let httpOk = false, hasEventSchema = false;
    try {
      const controller = new AbortController();
      const t = setTimeout(() => controller.abort(), 6000);
      const resp = await fetch(url, { method: 'GET', redirect: 'follow', signal: controller.signal, headers: { 'user-agent': 'SonarEDMBot/1.0' } });
      clearTimeout(t);
      httpOk = resp.ok;
      if (resp.ok && (resp.headers.get('content-type') || '').includes('text/html')) {
        const text = await resp.text();
        hasEventSchema = /"@type"\s*:\s*"Event"/i.test(text) || /schema\.org\/(Event|MusicEvent)/i.test(text) || /og:type\"?\s*content=\"?event/i.test(text);
      }
    } catch (e) {
      // ignore network errors; fall back to pattern checks
    }

    const isValid = (httpOk && (matchesStrong || hasEventSchema || isAllowHost));
    return isValid
      ? { isValid: true, host, hasEventSchema, matchesStrong }
      : { isValid: false, reason: httpOk ? 'no_event_signature' : 'unreachable_or_non200', host, hasEventSchema, matchesStrong };
  } catch (e) {
    return { isValid: false, reason: 'validator_error', details: e.message };
  }
}
