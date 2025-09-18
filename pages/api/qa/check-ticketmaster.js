import { getServerSession } from 'next-auth/next';
import { authOptions } from '../../auth/[...nextauth]';
import { isAdmin } from '../../../lib/admin';
import { connectToDatabase as sharedConnect } from '../../../lib/mongodb';

const DB_NAME = process.env.MONGODB_DB || 'sonar';

function extractTmIdFromUrl(url) {
  try {
    if (!url) return null;
    const u = new URL(url);
    const parts = (u.pathname || '').split('/').filter(Boolean);
    // Common TM/Ticketweb patterns have the id as the last path token
    const last = parts[parts.length - 1];
    if (!last) return null;
    // Numeric id or alphanumeric; keep raw form and also try numeric tail
    return last.match(/\d{6,}/)?.[0] || last;
  } catch { return null; }
}

export default async function handler(req, res) {
  try {
    const session = await getServerSession(req, res, authOptions);
    if (!(await isAdmin(session))) return res.status(403).json({ ok:false, error: 'Forbidden' });

    const { url, id } = req.query;
    const tmId = id || extractTmIdFromUrl(url);
    if (!url && !tmId) return res.status(400).json({ ok:false, error: 'Provide ?url= or ?id=' });

    const { client } = await sharedConnect();
    const db = client.db(DB_NAME);
    const tmCol = db.collection('events_ticketmaster');
    const uniCol = db.collection('events_unified');

    // Lookup raw Ticketmaster record by sourceId or URL inside raw
    let rawDoc = null;
    if (tmId) rawDoc = await tmCol.findOne({ $or: [ { sourceId: String(tmId) }, { 'raw.id': String(tmId) } ] });
    if (!rawDoc && url) {
      rawDoc = await tmCol.findOne({ url: { $regex: new RegExp(url.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i') } });
      if (!rawDoc) rawDoc = await tmCol.findOne({ 'raw.url': { $regex: new RegExp(url.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i') } });
    }

    if (!rawDoc) return res.status(404).json({ ok:false, error: 'No events_ticketmaster doc found for given URL/ID' });

    // Attempt to find corresponding unified doc by sourceId or name+date
    const name = rawDoc.name || rawDoc.raw?.name || null;
    const date = rawDoc.date || (rawDoc.raw?.dates?.start?.dateTime ? new Date(rawDoc.raw.dates.start.dateTime) : null);
    let unified = await uniCol.findOne({ $or: [
      { source: 'ticketmaster', sourceId: rawDoc.sourceId },
      { sources: { $elemMatch: { source: 'ticketmaster', sourceId: rawDoc.sourceId } } }
    ] });
    if (!unified && name && date) {
      const dayStart = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
      const dayEnd = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()+1));
      unified = await uniCol.findOne({ name: new RegExp(name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i'), date: { $gte: dayStart, $lt: dayEnd } });
    }

    // Extract attractions from raw payload
    const attractions = rawDoc.raw?._embedded?.attractions || [];
    const attractionNames = attractions.map(a => a?.name).filter(Boolean);
    const attractionIds = attractions.map(a => a?.id).filter(Boolean);

    // Stored artist fields on rawDoc
    const storedArtists = Array.isArray(rawDoc.artists) ? rawDoc.artists : [];
    const storedArtistList = Array.isArray(rawDoc.artistList) ? rawDoc.artistList : [];

    // Diagnostics: identify translation gap between attractions and stored artists
    const missingFromStored = attractionNames.filter(n => !storedArtistList.some(s => String(s).toLowerCase() === String(n).toLowerCase()));
    const diag = {
      attractionsCount: attractions.length,
      storedArtistsCount: storedArtists.length,
      storedArtistListCount: storedArtistList.length,
      missingFromStored,
      hasGap: attractions.length > 0 && storedArtistList.length === 0,
    };

    const payload = {
      ok: true,
      tmId: rawDoc.sourceId,
      url: rawDoc.url || rawDoc.raw?.url || null,
      name: name,
      date: date,
      venue: rawDoc.venue?.name || rawDoc.raw?._embedded?.venues?.[0]?.name || null,
      city: rawDoc.venue?.city || rawDoc.raw?._embedded?.venues?.[0]?.city?.name || null,
      classification: rawDoc.classifications?.[0]?.genre?.name || rawDoc.genres?.join('/') || null,
      rawGenres: Array.isArray(rawDoc.genres) ? rawDoc.genres : [],
      attractions: attractions.map(a => ({ id: a?.id, name: a?.name, url: a?.url })),
      storedArtists,
      storedArtistList,
      unifiedId: unified?._id || null,
      normalizedGenres: Array.isArray(unified?.normalizedGenres) ? unified.normalizedGenres : [],
      audioProfile: unified?.musicApiData?.audioProfile || null,
      breakdown: unified?.enrichment?.breakdown || null,
      diagnostics: diag
    };

    return res.json(payload);
  } catch (e) {
    console.error('check-ticketmaster error', e);
    return res.status(500).json({ ok:false, error: e.message });
  }
}
