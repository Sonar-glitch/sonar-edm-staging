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

  const baseSet = {
    eventKey: key,
    // Align with unified schema expectations
    name: incoming.title || existing?.name || existing?.title,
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
    artistList: artists,
    genres,
    externalIds,
    source: incoming.source || existing?.source || 'unified',
    sourceId: incoming.sourceId || existing?.sourceId,
    updatedAt: new Date(),
    meta: {
      ...(existing?.meta || {}),
      lastUpsert: new Date(),
      lastSource: incoming.source || 'unknown'
    }
  };

  const onInsert = { createdAt: new Date() };

  await coll.updateOne(
    { eventKey: key },
    { $set: baseSet, $setOnInsert: onInsert },
    { upsert: true }
  );
  return { eventKey: key, mergedUrls: urls.length, mergedArtists: artists.length };
}

export default { upsertUnifiedEvent, computeEventKey };
