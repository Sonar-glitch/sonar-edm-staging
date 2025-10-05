// Utility: choose the best outbound ticket / event URL from a heterogeneous event object.
// Extracted from legacy mobile dashboard so both desktop and (temporary) mobile variant share identical logic.
// Heuristic scoring intentionally biased toward primary ticketing and authoritative sources.

export function pickBestTicketLink(evt) {
  if (!evt || typeof evt !== 'object') return null;
  const candidateFields = [
    evt.url,
    evt.ticketUrl,
    evt?.tickets?.ticketUrl,
    evt?.tickets?.url,
    evt?.tickets?.purchaseUrl,
    evt?.tickets?.buyLink,
    evt.sourceUrl,
    evt.providerLink,
    evt.eventUrl,
    evt.purchaseUrl,
    evt.bookingUrl,
    evt.registrationUrl,
    evt.listingUrl,
    ...(Array.isArray(evt.urls) ? evt.urls : [])
  ];
  const candidates = candidateFields
    .filter(u => typeof u === 'string' && u.trim() && u !== '#');
  if (!candidates.length) return null;

  const score = (u) => {
    const s = String(u).toLowerCase();
    if (/\bget-in\.com\b/.test(s)) return 100; // First‑party aggregator priority
    if (/(ticketmaster|ticketweb|eventbrite|dice\.fm|axs\.com|tixr\.com|seetickets|see\.tickets|showclix|frontgatetickets|universe\.com|nightout\.com|prekindle\.com|ticketfairy\.com|showpass\.com|posh\.vip|posh\.events|etix\.com|moshtix\.com|ticketleap\.com|bigstub\.com|ticketbud\.com)\b/.test(s)) return 90;
    if (/(^|\.)ra\.co\b|residentadvisor/.test(s)) return 60;
    if (/edmtrain\.com/.test(s)) return 0; // De‑prioritize feed sources; push users to primary sellers
    if (/(club|venue|tickets?|boxoffice|buy|purchase)/.test(s) && !/edmtrain\.com/.test(s)) return 70;
    if (/facebook\.com\/events|instagram\.com|linktr\.ee/.test(s)) return 40;
    return 50; // Neutral fallback
  };

  let best = null; let bestSc = -1;
  for (const u of candidates) {
    const sc = score(u);
    if (sc > bestSc) { best = u; bestSc = sc; }
  }
  return best || null;
}

export function formatPriceRange(priceRange) {
  if (!priceRange) return 'Price TBA';
  if (typeof priceRange === 'string') return priceRange;
  const { min, max } = priceRange;
  if (min === 0 && max === 0) return 'Free';
  if (min === max) return `$${min}`;
  if (Number.isFinite(min) && Number.isFinite(max)) return `$${min} - $${max}`;
  return 'Price TBA';
}
