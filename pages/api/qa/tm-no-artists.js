import { getServerSession } from 'next-auth/next';
import { authOptions } from '../auth/[...nextauth]';
import { isAdmin } from '../../../lib/admin';
import { connectToDatabase as sharedConnect } from '../../../lib/mongodb';

const DB_NAME = process.env.MONGODB_DB || 'sonar';

// Treat `date` as a day-based field to include same-day events
function upcomingMatchExpr(now) {
  const startOfTodayUtc = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  return {
    $or: [
      { startUtc: { $gte: now } },
      { date: { $gte: startOfTodayUtc } },
      { startLocal: { $gte: now } }
    ]
  };
}

function classifyName(name = '') {
  const s = String(name || '');
  if (/\b(festival|block\s*party|weekender|music\s*festival|carnival)\b/i.test(s)) return 'festival_like';
  if (/(\bTBA\b|Residents|All\s*Night|Special\s*Guest|Open\s*Decks|Weekly)/i.test(s)) return 'tba_residency';
  return 'unknown';
}

function deriveTitleCandidate(name = '') {
  const raw = String(name || '').trim();
  if (!raw) return null;

  const lower = raw.toLowerCase();
  // Hard blocks
  if (/festival|block\s*party|weekender|music\s*festival|carnival|all\s*day|multi[-\s]?stage/i.test(raw)) return null;
  if (/(\bTBA\b|Residents|Open\s*Decks|Weekly)/i.test(raw)) return null;

  // Common patterns: brand: ARTIST, SERIES: ARTIST
  if (raw.includes(':')) {
    const after = raw.split(':').pop().trim();
    if (after && after.length <= 40 && !/(night|party|festival|guests?|residents?|weekend|b2b|vs)/i.test(after)) {
      return { candidate: after, method: 'after_colon', confidence: 'medium' };
    }
  }

  // "Artist with/ w/ ..."
  const withMatch = raw.match(/^(.*?)\s+(with|w\/|w\\)\s+/i);
  if (withMatch && withMatch[1]) {
    const cand = withMatch[1].trim();
    if (cand && !/[+,&]/.test(cand)) return { candidate: cand, method: 'before_with', confidence: 'medium' };
  }

  // "Artist at/ @ Venue"
  const atIdx = lower.indexOf(' at ');
  const at2Idx = lower.indexOf(' @ ');
  const idx = atIdx >= 0 ? atIdx : at2Idx;
  if (idx > 0) {
    const cand = raw.slice(0, idx).trim();
    if (cand && cand.length <= 40 && !/(night|party|festival|guests?|residents?|weekend)/i.test(cand)) {
      return { candidate: cand, method: 'before_at', confidence: 'low' };
    }
  }

  // Single-word or two-word proper-case names
  const words = raw.split(/\s+/);
  if (words.length <= 2 && /[A-Za-z]/.test(raw) && raw.length <= 25) {
    return { candidate: raw, method: 'short_title', confidence: 'low' };
  }

  return null;
}

export default async function handler(req, res) {
  try {
    const session = await getServerSession(req, res, authOptions);
    if (!(await isAdmin(session))) return res.status(403).json({ error: 'Forbidden' });

    const { client } = await sharedConnect();
    const db = client.db(DB_NAME);
    const eventsCol = db.collection('events_unified');

    const now = new Date();
    const edmOnly = String(req.query.edmOnly || req.query.edm || 'false').toLowerCase() === 'true';
    // TM EDM-ish classification: prioritize explicit Dance/Electronic, Electronic, or core EDM terms
    const edmRegex = /(dance\s*\/\s*electronic|electronic|edm|house|techno|trance|dubstep|dnb|drum\s*&?\s*bass|electro|progressive|hardstyle|psytrance|tech\s*house|deep\s*house)/i;

    // Total upcoming TM events
    const baseMatch = {
      $and: [
        upcomingMatchExpr(now),
        { $or: [ { source: 'ticketmaster' }, { source: { $regex: /ticket\s*master|tm/i } } ] }
      ]
    };
    if (edmOnly) {
      baseMatch.$and.push({
        $or: [
          { normalizedGenres: { $elemMatch: { $regex: edmRegex } } },
          { genres: { $elemMatch: { $regex: edmRegex } } }
        ]
      });
    }

    const totalUpcomingTM = await eventsCol.countDocuments(baseMatch);

    // Upcoming TM events with no artists/artistList
    const noArtistDocs = await eventsCol.aggregate([
      { $match: baseMatch },
      { $project: { name: 1, venue: 1, startUtc: 1, date: 1, city: '$venue.city', artists: 1, artistList: 1, genres: 1, normalizedGenres: 1 } },
      { $addFields: {
          artistCount: {
            $cond: [
              { $gt: [ { $size: { $ifNull: ['$artists', []] } }, 0 ] },
              { $size: { $ifNull: ['$artists', []] } },
              { $size: { $ifNull: ['$artistList', []] } }
            ]
          }
        }
      },
      { $match: { artistCount: 0 } },
      { $limit: 5000 }
    ]).toArray();

    const noArtistsCount = noArtistDocs.length;
    const reasonBuckets = { festival_like: 0, tba_residency: 0, unknown: 0 };
    let titleHeuristicCoverage = 0;
    const examples = [];

    for (const d of noArtistDocs) {
      const reason = classifyName(d.name || '');
      reasonBuckets[reason] = (reasonBuckets[reason] || 0) + 1;
      const cand = deriveTitleCandidate(d.name || '');
      if (cand) titleHeuristicCoverage++;
      if (examples.length < 30) {
        examples.push({
          name: d.name || null,
          city: d.city || null,
          date: d.startUtc || d.date || null,
          titleCandidate: cand?.candidate || null,
          method: cand?.method || null,
          confidence: cand?.confidence || null,
          reason
        });
      }
    }

    const response = {
      totalUpcomingTM,
      noArtistsCount,
      percentNoArtists: totalUpcomingTM ? Math.round((noArtistsCount / totalUpcomingTM) * 1000) / 10 : 0,
      titleHeuristicCoverage,
      percentHeuristicCoverageWithinNoArtists: noArtistsCount ? Math.round((titleHeuristicCoverage / noArtistsCount) * 1000) / 10 : 0,
      reasonBuckets,
      edmOnly,
      examples
    };

    return res.status(200).json(response);
  } catch (e) {
    console.error('tm-no-artists error', e);
    return res.status(500).json({ error: 'Internal error', detail: String(e?.message || e) });
  }
}
