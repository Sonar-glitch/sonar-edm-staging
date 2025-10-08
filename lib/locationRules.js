/**
 * LOCATION NORMALIZATION & MATCHING MASTER UTILITIES
 * -------------------------------------------------
 * Canonical rule set for city / state(province) / country code normalization
 * and hierarchical location-based event filtering.
 *
 * MANDATORY: Any feature introducing or consuming location semantics MUST use
 * these helpers (do not duplicate ad‑hoc normalization logic elsewhere).
 *
 * Minimal ISO 3166-1 / 3166-2 coverage is provided for currently active regions.
 * Extend incrementally: add new country/state codes into COUNTRY_STATES map.
 * Large exhaustive lists should be added thoughtfully to keep bundle size lean.
 */

// Accent folding utility (avoid external deps)
function stripDiacritics(str = '') {
  return str.normalize('NFD').replace(/\p{Diacritic}/gu, '');
}

// Uppercase ASCII, remove diacritics, collapse whitespace & punctuation
export function normalizeCityName(city) {
  if (!city) return '';
  const cleaned = stripDiacritics(String(city).trim())
    .replace(/_/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/[^A-Za-z0-9\s]/g, '')
    .trim();
  return cleaned;
}

export function toCityCode(city) {
  return normalizeCityName(city).toUpperCase();
}

// Country code normalization (2-letter ISO 3166-1 alpha-2 where possible)
export function normalizeCountryCode(country) {
  if (!country) return '';
  const v = String(country).trim().toUpperCase();
  if (!v) return '';
  const ALIASES = {
    'UNITED STATES': 'US', 'USA': 'US', 'U.S.A.': 'US', 'U.S.': 'US',
    'CANADA': 'CA',
    'UNITED KINGDOM': 'GB', 'UK': 'GB', 'GREAT BRITAIN': 'GB'
  };
  if (ALIASES[v]) return ALIASES[v];
  // Already a 2-letter code
  if (/^[A-Z]{2}$/.test(v)) return v;
  return v.slice(0, 2); // Fallback heuristic
}

// Map of supported country -> set/list of known state / province codes (ISO 3166-2 second segment)
// Extend as needed.
export const COUNTRY_STATES = {
  US: [ 'AL','AK','AZ','AR','CA','CO','CT','DC','DE','FL','GA','HI','IA','ID','IL','IN','KS','KY','LA','MA','MD','ME','MI','MN','MO','MS','MT','NC','ND','NE','NH','NJ','NM','NV','NY','OH','OK','OR','PA','RI','SC','SD','TN','TX','UT','VA','VT','WA','WI','WV','WY' ],
  CA: [ 'AB','BC','MB','NB','NL','NS','NT','NU','ON','PE','QC','SK','YT' ],
  GB: [ 'ENG','NIR','SCT','WLS' ] // Using broad territory identifiers
};

export function normalizeStateCode(state, countryCode) {
  if (!state) return '';
  const cc = normalizeCountryCode(countryCode);
  const raw = stripDiacritics(String(state).trim()).toUpperCase().replace(/[^A-Z0-9]/g,'');
  if (!raw) return '';
  if (COUNTRY_STATES[cc]) {
    if (COUNTRY_STATES[cc].includes(raw)) return raw;
  }
  // Allow fallback of shorter forms (e.g., CA-ON vs ON) by returning raw directly.
  return raw;
}

export function buildAdmin1Code(countryCode, stateCode) {
  const c = normalizeCountryCode(countryCode);
  const s = normalizeStateCode(stateCode, c);
  if (!c) return '';
  if (!s) return c; // country only
  return `${c}-${s}`;
}

// Normalize an event/user location object into canonical fields.
export function normalizeLocationObject(loc = {}) {
  const city = loc.city || loc.town || loc.municipality || '';
  const countryCode = normalizeCountryCode(loc.country || loc.countryCode);
  const stateCode = normalizeStateCode(loc.state || loc.stateCode || loc.region || loc.province, countryCode);
  const cityCode = toCityCode(city);
  const admin1Code = buildAdmin1Code(countryCode, stateCode);
  return {
    city: city || '',
    cityCode,
    stateCode: stateCode || '',
    countryCode: countryCode || '',
    admin1Code,
    // Preserve original (shallow) for traceability
    original: { ...loc }
  };
}

// Decide match tier between target (user/profile) codes & event codes.
export function computeLocationMatchTier(eventLoc, target) {
  if (!target || !target.countryCode) return 'none';
  if (!eventLoc || !eventLoc.countryCode) return 'unclassified';
  if (eventLoc.countryCode !== target.countryCode) return 'country-mismatch';
  if (target.stateCode && eventLoc.stateCode !== target.stateCode) return 'state-mismatch';
  if (target.cityCode) {
    if (eventLoc.cityCode === target.cityCode) return 'city';
    // City mismatch but same higher-level
    return 'state' || 'country';
  }
  if (target.stateCode && eventLoc.stateCode === target.stateCode) return 'state';
  return 'country';
}

// Expand filtering with fallback logic; returns { kept, tierCounts, expanded }.
export function filterByHierarchicalLocation(events, target, minCityCount = 12) {
  if (!target || !target.countryCode) return { kept: events, tierCounts: {}, expanded: false };
  const withLoc = events.map(e => ({ ...e, __locTier: computeLocationMatchTier(e.locationCodes, target) }));
  const cityMatches = withLoc.filter(e => e.__locTier === 'city');
  if (cityMatches.length >= minCityCount) {
    return { kept: cityMatches, tierCounts: summarizeTiers(withLoc), expanded: false };
  }
  const stateMatches = withLoc.filter(e => ['city','state'].includes(e.__locTier));
  if (stateMatches.length >= minCityCount) {
    return { kept: stateMatches, tierCounts: summarizeTiers(withLoc), expanded: true };
  }
  const countryMatches = withLoc.filter(e => ['city','state','country'].includes(e.__locTier));
  return { kept: countryMatches, tierCounts: summarizeTiers(withLoc), expanded: true };
}

function summarizeTiers(list) {
  return list.reduce((acc,e)=>{ acc[e.__locTier] = (acc[e.__locTier]||0)+1; return acc; }, {});
}

export default {
  normalizeCityName,
  toCityCode,
  normalizeCountryCode,
  normalizeStateCode,
  buildAdmin1Code,
  normalizeLocationObject,
  computeLocationMatchTier,
  filterByHierarchicalLocation,
  COUNTRY_STATES
};
