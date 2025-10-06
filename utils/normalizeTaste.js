// Normalization helpers for taste & dashboard payloads
// Ensures soundCharacteristics are flattened to numeric 0-1 values, preventing React render crashes.

function unwrapMetric(m) {
  if (m == null) return null;
  if (typeof m === 'number') return m;
  if (typeof m === 'object') {
    if (typeof m.value === 'number') return m.value;
    if (typeof m.score === 'number') return m.score;
    if (typeof m.pct === 'number') return m.pct; // already 0-1
    if (typeof m.percent === 'number') return m.percent / 100;
  }
  return null;
}

function normalizeUnit(n) {
  if (n == null || isNaN(n)) return null;
  if (n <= 1) return n;
  if (n > 1 && n <= 100) return n / 100;
  return Math.max(0, Math.min(1, n));
}

function normalizeSoundCharacteristics(sc) {
  const out = {};
  if (!sc || typeof sc !== 'object') return out;
  Object.entries(sc).forEach(([k,v]) => {
    const raw = unwrapMetric(v);
    const norm = normalizeUnit(raw);
    if (norm != null) out[k] = norm;
  });
  return out;
}

function normalizeDashboardPayload(payload) {
  if (!payload || typeof payload !== 'object') return payload;
  const clone = { ...payload };
  clone.soundCharacteristics = normalizeSoundCharacteristics(payload.soundCharacteristics || payload.soundStats || {});
  if (clone.genreProfile && Array.isArray(clone.genreProfile.topGenres)) {
    clone.genreProfile.topGenres = clone.genreProfile.topGenres.map(g => {
      if (!g || typeof g !== 'object') return g;
      const gClone = { ...g };
      const candidate = unwrapMetric(gClone.score) ?? unwrapMetric(gClone.weight) ?? unwrapMetric(gClone.pct);
      if (candidate != null) gClone.pct = normalizeUnit(candidate);
      return gClone;
    });
  }
  return clone;
}

module.exports = {
  unwrapMetric,
  normalizeUnit,
  normalizeSoundCharacteristics,
  normalizeDashboardPayload
};
