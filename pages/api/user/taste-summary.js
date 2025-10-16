import { getServerSession } from 'next-auth/next';
import { authOptions } from '../auth/[...nextauth]';
const { connectToDatabase } = require('../../../lib/mongodb');

// Compact Taste Summary API
// - Counts tracks across sources (Spotify cached + YouTube likes-only)
// - Reports dimensional contributions (genres/sound; artists placeholder for now)
// - Provides expected match score ranges and diversity/obscurity insights
export default async function handler(req, res) {
  if (req.method !== 'GET') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  try {
    const session = await getServerSession(req, res, authOptions);
    if (!session || !session.user) {
      return res.status(401).json({ error: 'Unauthorized' });
    }

    const { db } = await connectToDatabase();
    const rawUserId = session.user.id || session.user.email;
    const userId = (rawUserId || '').toString().trim();
    const normalizedEmail = (session.user.email || '').toLowerCase().trim();

    // Pull cached Spotify-derived profile (fast) and compute derivedTracks similar to cached-dashboard-data
    const graceWindow = new Date(Date.now() - 15 * 60 * 1000);
    const cached = await db.collection('user_sound_profiles').findOne({
      $and: [
        { expiresAt: { $gt: graceWindow } },
        { $or: [ { userId }, { userId: normalizedEmail }, { email: normalizedEmail }, { email: session.user.email } ] }
      ]
    });

    const tgArr = Array.isArray(cached?.topGenres) ? cached.topGenres : [];
    const sumCounts = tgArr.reduce((a, g) => a + (typeof g.count === 'number' ? g.count : 0), 0);
    let derivedTracks = (cached?.tracksAnalyzed || cached?.trackCount || sumCounts || 0);
    if (!derivedTracks && tgArr.length > 0) {
      const withAltSignals = tgArr.filter(g => (
        typeof g.weight === 'number' || typeof g.pct === 'number' || typeof g.score === 'number' ||
        typeof g.plays === 'number' || typeof g.listens === 'number' || (typeof g.count === 'number' && g.count > 0)
      )).length;
      const MIN_REAL_TRACKS = +(process.env.MIN_REAL_TRACKS || 5);
      derivedTracks = Math.max(withAltSignals ? MIN_REAL_TRACKS : 2, withAltSignals || tgArr.length);
    }

    const MIN_REAL_TRACKS = +(process.env.MIN_REAL_TRACKS || 5);
    const hasRealSpotify = (derivedTracks || 0) >= MIN_REAL_TRACKS;

    // YouTube likes-only counting (no playlist tracks yet)
  let ytLikes = 0;
  let ytPlaylistTracks = 0;
    try {
      const YT_ENABLED = (
        process.env.NEXT_PUBLIC_ENABLE_YOUTUBE === '1' ||
        process.env.NEXT_PUBLIC_ENABLE_YOUTUBE === 'true' ||
        process.env.ENABLE_YOUTUBE === '1' ||
        process.env.ENABLE_YOUTUBE === 'true'
      );
      if (YT_ENABLED) {
        const ytDoc = await db.collection('user_provider_library').findOne({ $or: [ { email: normalizedEmail }, { userId } ], provider: 'youtube' });
  const ytItems = Array.isArray(ytDoc?.items) ? ytDoc.items : [];
  ytLikes = ytItems.filter(it => it && it.type === 'like').length;
  ytPlaylistTracks = ytItems.filter(it => it && it.type === 'playlistTrack').length;
      }
    } catch {}

  // Provider inclusion preferences (included sources only)
  const pref = await db.collection('user_taste_profiles').findOne({ $or:[ { userEmail: normalizedEmail }, { email: normalizedEmail }, { userId } ] }, { projection: { providerInclusion:1 } });
  const includeSpotify = pref?.providerInclusion?.spotify !== false; // default true
  const includeYouTube = pref?.providerInclusion?.youtube === true; // default false

  // Signals presence for contributions
    const soundNumericKeys = !!cached?.soundCharacteristics ? Object.keys(cached.soundCharacteristics).filter(k => typeof cached.soundCharacteristics[k] === 'number') : [];
    const hasSoundSignals = soundNumericKeys.length >= 3;
    const hasGenreSignals = tgArr.length >= 3 || (tgArr.length > 0 && derivedTracks > 0);
    const hasArtistSignals = false; // Placeholder until artist affinities are wired

    // Dimensional contributions (normalize to sum=1)
    let raw = {
      genres: hasGenreSignals ? 1 : 0,
      sound: hasSoundSignals ? 1 : 0,
      artists: hasArtistSignals ? 1 : 0
    };
    const rawSum = Object.values(raw).reduce((a, b) => a + b, 0) || 1;
    const contributions = Object.entries(raw).map(([k, v]) => ({ dimension: k, weight: +(v / rawSum).toFixed(3) }));

    // Diversity via Shannon entropy over topGenres weights -> index 0-100
    const weights = tgArr
      .slice(0, 10)
      .map(g => Math.max(0, (typeof g.pct === 'number' ? g.pct : (typeof g.weight === 'number' ? g.weight : (typeof g.count === 'number' ? g.count : 0)))));
    const total = weights.reduce((a, b) => a + b, 0);
    const probs = total > 0 ? weights.map(w => w / total) : [];
    const entropy = probs.reduce((h, p) => p > 0 ? h - p * Math.log2(p) : h, 0);
    const maxEntropy = probs.length > 0 ? Math.log2(probs.length) : 1;
    const diversityIndex = Math.round(100 * (entropy / maxEntropy || 0));
    // Standard deviation of normalized weights (as an alternate diversity/obscurity proxy)
    const mean = probs.length ? probs.reduce((a,b)=> a+b, 0)/probs.length : 0;
    const variance = probs.length ? probs.reduce((a,b)=> a + Math.pow(b-mean,2), 0)/probs.length : 0;
    const std = Math.sqrt(variance);

    // Obscurity heuristic: share of non-mainstream genres in top 10
    const mainstream = new Set(['pop','hip hop','hip-hop','rock','r&b','country','latin','reggae','k-pop','jazz','classical','metal','indie pop','alternative rock']);
    const topNames = tgArr.slice(0, 10).map(g => String(g.genre || g.label || g.name || '').toLowerCase());
    const nonMainCount = topNames.filter(n => n && !Array.from(mainstream).some(m => n.includes(m))).length;
    const obscurityIndex = Math.round(100 * (topNames.length ? (nonMainCount / topNames.length) : 0));
    // Map std to qualitative level: low std = focused, high std = eclectic; combine with obscurity index
    let obscurityLevel = 'balanced';
    try {
      if (std <= 0.08) obscurityLevel = 'focused';
      else if (std >= 0.18) obscurityLevel = 'eclectic';
      else obscurityLevel = 'mixed';
    } catch {}

    // Expected score ranges (heuristic): widen with more signals
    const signals = (hasGenreSignals ? 1 : 0) + (hasSoundSignals ? 1 : 0) + (hasArtistSignals ? 1 : 0);
    const baseLow = 25 + signals * 5;
    const baseHigh = 70 + signals * 10;
    const ranges = {
      expectedMatchScore: { low: baseLow, high: Math.min(95, baseHigh) },
      genres: { low: hasGenreSignals ? 35 : 0, high: hasGenreSignals ? 85 : 0 },
      sound: { low: hasSoundSignals ? 30 : 0, high: hasSoundSignals ? 80 : 0 },
      artists: { low: hasArtistSignals ? 40 : 0, high: hasArtistSignals ? 90 : 0 }
    };

    // Heuristic dimension estimates (budget and current estimate)
    const estimates = contributions.map(c => {
      const r = ranges[c.dimension] || { low: 0, high: 0 };
      const mid = (r.low + r.high) / 2;
      const estimate = Math.round((mid * c.weight)); // contribution to overall, heuristic
      const label = `${c.dimension}`;
      const rangeLabel = r.low || r.high ? `${r.low}–${r.high}%` : '—';
      return { name: c.dimension, budget: Math.round(c.weight * 100), range: r, estimate, label, rangeLabel };
    });

    // Sound insights (max 2), similar to CompactMusicTaste
    const sc = cached?.soundCharacteristics || {};
    const toPct = (v)=> (v==null? 0 : (v<=1? Math.round(v*100): Math.round(v)));
    const sVals = {
      energy: toPct(sc.energy),
      danceability: toPct(sc.danceability),
      valence: toPct(sc.valence),
      acousticness: toPct(sc.acousticness)
    };
    const soundInsights = [];
    if (sVals.energy > 75) soundInsights.push(`High energy listener (${sVals.energy}%)`);
    if (sVals.danceability > 80) soundInsights.push(`Dance-floor ready (${sVals.danceability}% danceability)`);
    if (sVals.valence && sVals.valence < 40) soundInsights.push(`Moody/atmospheric (${sVals.valence}% positivity)`);
    if (sVals.acousticness && sVals.acousticness < 20) soundInsights.push(`Pure electronic (${100 - sVals.acousticness}% synthetic)`);

    // Included counts and raw counts for tooltip clarity
    const includedSpotify = includeSpotify ? (derivedTracks || 0) : 0;
    const includedYouTube = includeYouTube ? ((ytLikes || 0) + (ytPlaylistTracks || 0)) : 0;
    const summary = {
      tracksTotal: includedSpotify + includedYouTube,
      tracksBySource: {
        spotify: includedSpotify,
        youtubeLikes: includeYouTube ? (ytLikes || 0) : 0,
        youtubePlaylists: includeYouTube ? (ytPlaylistTracks || 0) : 0
      },
      rawCounts: {
        spotify: derivedTracks || 0,
        youtubeLikes: ytLikes || 0,
        youtubePlaylists: ytPlaylistTracks || 0
      },
      isReal: (includedSpotify + includedYouTube) > 0,
      contributions,
      ranges,
      diversity: { entropy, index: diversityIndex, std, uniqueGenres: tgArr.length },
  obscurity: { index: obscurityIndex, level: obscurityLevel },
      dimensionEstimates: estimates,
      soundInsights,
      // Concise, actionable summary
      summary: (()=>{
        const diversityLabel = diversityIndex >= 75 ? 'diverse' : (diversityIndex >= 40 ? 'mixed' : 'focused');
        const obscurityLabel = obscurityIndex > 60 ? 'niche-leaning' : (obscurityIndex < 30 ? 'mainstream-leaning' : 'balanced');
        const topDim = [...contributions].sort((a,b)=> b.weight - a.weight)[0]?.dimension || 'genres';
        const soundLine = soundInsights?.[0] ? ` ${soundInsights[0]}.` : '';
        return `${diversityLabel}, ${obscurityLabel} taste — strongest on ${topDim}.${soundLine}`;
      })(),
      sources: {
        spotify: { isReal: hasRealSpotify, lastFetch: cached?.createdAt || null },
        youtube: { isReal: (ytLikes || 0) > 0 }
      }
    };
    try {
      console.info('[taste-summary:get]', {
        email: normalizedEmail,
        includeSpotify,
        includeYouTube,
        raw: { spotify: derivedTracks||0, ytLikes, ytPlaylistTracks },
        included: summary.tracksBySource,
        total: summary.tracksTotal
      });
    } catch {}

    return res.status(200).json(summary);
  } catch (error) {
    console.error('❌ taste-summary error:', error);
    return res.status(500).json({ error: 'Internal server error' });
  }
}
