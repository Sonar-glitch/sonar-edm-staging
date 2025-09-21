// lib/eventDeduper.js
// Shared upsert with dedup for events_unified. Merges by eventKey (date|venue|title) and combines URLs, artists, genres, and external IDs.

function normStr(s) {
  return String(s || '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

export function computeEventKey({ title, venueName, startUtc }) {
  try {
    const day = new Date(startUtc).toISOString().slice(0, 10);
    return `${day}|${normStr(venueName)}|${normStr(title)}`;
  } catch {
    return null;
  }
}

function uniqueStrings(list = []) {
  return Array.from(new Set(list.map(s => String(s).trim()).filter(Boolean)));
}

function mergeExternalIds(a = {}, b = {}) {
  const out = { ...a };
  for (const [k, v] of Object.entries(b)) {
    if (!out[k]) out[k] = v;
    else if (Array.isArray(out[k])) {
      if (!out[k].includes(v)) out[k].push(v);
    } else if (out[k] !== v) {
      out[k] = uniqueStrings([out[k], v]);
    }
  }
  return out;
}

export async function upsertUnifiedEvent(db, incoming) {
  const coll = db.collection('events_unified');
  const artistGenresCol = db.collection('artistGenres');
  const key = incoming.eventKey || computeEventKey({ title: incoming.title, venueName: incoming.venue?.name, startUtc: incoming.startUtc });
  if (!key) throw new Error('Missing eventKey');

  const existing = await coll.findOne({ eventKey: key });
  const urls = uniqueStrings([
    ...(existing?.urls || []),
    incoming.tickets?.ticketUrl,
    incoming.tickets?.verification?.details?.canonicalUrl,
    incoming.url
  ]);

  const incomingArtists = Array.isArray(incoming.artists) ? incoming.artists : [];
  const artists = uniqueStrings([...(existing?.artists || []), ...incomingArtists]);

  const genres = uniqueStrings([...(existing?.genres || []), ...(incoming.genres || [])]).map(g => g.toLowerCase());

  const externalIds = mergeExternalIds(
    existing?.externalIds || {},
    incoming.tickets?.verification?.details?.externalIds || {}
  );

  const venue = (() => {
    const a = existing?.venue || {};
    const b = incoming.venue || {};
    // prefer the one with more fields populated
    const score = (v) => [v.name, v.city, v.region, v.country, v.address].filter(Boolean).length;
    return score(b) >= score(a) ? b : a;
  })();

  const doc = {
    eventKey: key,
    title: incoming.title || existing?.title,
    startUtc: incoming.startUtc ? new Date(incoming.startUtc) : existing?.startUtc,
    // Ensure legacy 'date' is populated for queries expecting this field
    date: incoming.date
      ? new Date(incoming.date)
      : (existing?.date || (incoming.startUtc ? new Date(incoming.startUtc) : existing?.startUtc)),
    venue,
    tickets: incoming.tickets || existing?.tickets,
    urls,
    artists,
    genres,
    externalIds,
    source: incoming.source || existing?.source || 'unified',
    sourceId: incoming.sourceId || existing?.sourceId,
    meta: {
      ...(existing?.meta || {}),
      lastUpsert: new Date(),
      lastSource: incoming.source || 'unknown'
    }
  };

  // Persist normalizedGenres on upsert, using artistGenres precedence
  try {
    const toKey = (s) => String(s || '').trim().toLowerCase();
    const currentNG = new Set((existing?.normalizedGenres || []).map(toKey));
    const incomingNG = new Set((incoming?.normalizedGenres || []).map(toKey));
    // Collect artist names from incoming or existing
    const artistNames = new Set();
    (Array.isArray(incoming.artists) ? incoming.artists : (existing?.artists || [])).forEach(a => {
      const n = typeof a === 'object' ? a?.name : a; const k = toKey(n); if (k) artistNames.add(k);
    });
    // Also parse artistList if present on incoming for safety
    if (Array.isArray(incoming?.artistList)) incoming.artistList.forEach(n => { const k = toKey(n); if (k) artistNames.add(k); });

    if (artistNames.size > 0) {
      // Build OR conditions to match artistGenres by name/originalName/artistName (case-insensitive)
      const orConds = [];
      const esc = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      artistNames.forEach(n => {
        const e = esc(n);
        orConds.push({ artistName: { $regex: new RegExp(`^${e}$`, 'i') } });
        orConds.push({ originalName: { $regex: new RegExp(`^${e}$`, 'i') } });
        orConds.push({ name: { $regex: new RegExp(`^${e}$`, 'i') } });
      });

      const byLower = new Set();
      const cur = artistGenresCol.find({ $or: orConds }).project({ genres:1, normalizedGenres:1 });
      // Merge raw genres + normalizedGenres from artistGenres
      // Precedence Spotify→EveryNoise is precomputed in artistGenres; we just union here.
      while (await cur.hasNext()) {
        const m = await cur.next();
        const raw = Array.isArray(m?.genres) ? m.genres : [];
        const norm = Array.isArray(m?.normalizedGenres) ? m.normalizedGenres : [];
        [...raw, ...norm].forEach(g => { const k = toKey(g); if (k) byLower.add(k); });
      }

      // Combine existing, incoming, and artist-derived
      const merged = new Set([...currentNG, ...incomingNG, ...byLower]);

      // Ticketmaster EDM fallback if still empty
      if (merged.size === 0) {
        const provider = toKey(incoming?.source || existing?.source || '');
        const isTM = /ticket\s*master|^tm$|ticketweb/.test(provider);
        const gid = toKey(existing?.classificationIds?.genreId || incoming?.classificationIds?.genreId);
        const sgid = toKey(existing?.classificationIds?.subGenreId || incoming?.classificationIds?.subGenreId);
        const g = toKey(existing?.genre || incoming?.genre);
        const sg = toKey(existing?.subGenre || incoming?.subGenre);
        const isEdm = ['knvzfz7vavf','dance/electronic','electronic/dance','edm','electronic'].some(x => gid.includes(x) || sgid.includes(x) || g === x || sg === x);
        if (isTM && isEdm) merged.add('electronic dance');
      }

      {
        let ng = Array.from(merged);
        const isGeneric = (g) => ['edm','electronic dance','dance/electronic','electronic'].includes(String(g||'').toLowerCase());
        const specifics = ng.filter(g => !isGeneric(g));
        doc.normalizedGenres = specifics.length > 0 ? specifics : ng.filter(g => g !== 'edm');
      }
    } else {
      // No artists – fallback to incoming normalizedGenres if provided
      if (incomingNG.size > 0 || currentNG.size > 0) {
        let ng = Array.from(new Set([...currentNG, ...incomingNG]));
        const isGeneric = (g) => ['edm','electronic dance','dance/electronic','electronic'].includes(String(g||'').toLowerCase());
        const specifics = ng.filter(g => !isGeneric(g));
        doc.normalizedGenres = specifics.length > 0 ? specifics : ng.filter(g => g !== 'edm');
      } else {
        // Ticketmaster EDM fallback when no artists and no genres
        const toKey2 = toKey; // reuse
        const provider = toKey2(incoming?.source || existing?.source || '');
        const isTM = /ticket\s*master|^tm$|ticketweb/.test(provider);
        const gid = toKey2(existing?.classificationIds?.genreId || incoming?.classificationIds?.genreId);
        const sgid = toKey2(existing?.classificationIds?.subGenreId || incoming?.classificationIds?.subGenreId);
        const g = toKey2(existing?.genre || incoming?.genre);
        const sg = toKey2(existing?.subGenre || incoming?.subGenre);
        const isEdm = ['knvzfz7vavf','dance/electronic','electronic/dance','edm','electronic'].some(x => gid.includes(x) || sgid.includes(x) || g === x || sg === x);
        if (isTM && isEdm) doc.normalizedGenres = ['electronic dance'];
      }
    }
  } catch {}

  await coll.updateOne({ eventKey: key }, { $set: doc }, { upsert: true });
  return { eventKey: key, mergedUrls: urls.length, mergedArtists: artists.length };
}

export default { upsertUnifiedEvent, computeEventKey };
