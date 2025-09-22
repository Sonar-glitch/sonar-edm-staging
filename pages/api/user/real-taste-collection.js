// pages/api/user/real-taste-collection.js
// 🎵 REAL TASTE COLLECTION API
// Performs actual data collection from Spotify and creates user profile

import { MongoClient } from 'mongodb';
import { getServerSession } from "next-auth/next";
import { authOptions } from "../auth/[...nextauth]";
import { connectToDatabase as sharedConnect } from "../../../lib/mongodb";

let cachedClient = null;
// Use the same default DB name as the shared Mongo connector to avoid drift
// Heroku env sets MONGODB_DB; fallback should be the production DB, not 'test'
const DB_NAME = process.env.MONGODB_DB || 'sonar';

// Helper: compute a simple seasonal profile from Spotify recent plays
function computeSeasonalProfileFromRecent(recentTracks) {
  try {
    const seasons = { spring: 0, summer: 0, fall: 0, winter: 0 };
    const items = recentTracks?.items || [];
    if (!items.length) return null;
    const seasonOf = (d) => {
      const m = (new Date(d)).getUTCMonth() + 1;
      if (m >= 3 && m <= 5) return 'spring';
      if (m >= 6 && m <= 8) return 'summer';
      if (m >= 9 && m <= 11) return 'fall';
      return 'winter';
    };
    items.forEach(it => {
      const playedAt = it.played_at || it.playedAt || it.added_at || it.addedAt || Date.now();
      const s = seasonOf(playedAt);
      seasons[s] += 1;
    });
    const total = Object.values(seasons).reduce((a,b)=>a+b,0) || 1;
    const pct = Object.fromEntries(Object.entries(seasons).map(([k,v])=>[k, Math.round((v/total)*100)]));
    return { profile: pct, metadata: { source: 'recent_plays', lastFetch: new Date(), playsCount: items.length } };
  } catch { return null; }
}

// Helper: run Essentia baseline build immediately when none exists (first-time precedence)
async function runImmediateEssentiaBuild(db, { userId, email, spotifyData }) {
  const normalizedEmail = (email || '').toLowerCase();
  const existing = await db.collection('user_sound_profiles').findOne({
    $or: [ { userId }, { email: normalizedEmail } ]
  });
  const needsBaseline = !existing || !existing.soundPreferences;
  if (!needsBaseline) return { skipped: true };

  const ESSENTIA_SERVICE_URL = process.env.ESSENTIA_SERVICE_URL || 'https://tiko-essentia-audio-service-2eff1b2af167.herokuapp.com';
  const topTrackItems = spotifyData?.topTracks?.items || [];
  if (!topTrackItems.length) return { skipped: true, reason: 'NO_TOP_TRACKS' };

  // Synchronous call with timeout so onboarding gets real values on first load
  const controller = new AbortController();
  const to = setTimeout(() => controller.abort(), 120000); // 120s max
  try {
    const resp = await fetch(`${ESSENTIA_SERVICE_URL}/api/user-profile`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId, recentTracks: topTrackItems, maxTracks: 20 }),
      signal: controller.signal
    });
    clearTimeout(to);
    if (!resp.ok) {
      return { skipped: true, reason: `ESSENTIA_HTTP_${resp.status}` };
    }
    const essProfile = await resp.json();
    if (!essProfile || essProfile.success === false) {
      return { skipped: true, reason: 'ESSENTIA_RESPONSE_INVALID' };
    }

    // Persist baseline into cache
    await db.collection('user_sound_profiles').updateOne(
      { $or: [ { userId }, { email: normalizedEmail } ] },
      {
        $set: {
          soundPreferences: essProfile.soundPreferences || null,
          soundCharacteristicsSummary: essProfile.soundPreferences ? {
            energy: essProfile.soundPreferences.energy || 0,
            danceability: essProfile.soundPreferences.danceability || 0,
            valence: essProfile.soundPreferences.valence || 0,
            acousticness: essProfile.soundPreferences.acousticness || 0,
            tracksAnalyzed: essProfile.trackCount || 0,
            lastFetch: new Date()
          } : null,
          profileBuiltAt: new Date(),
          sourceType: 'essentia_ml_6_month_top_tracks',
          firstBaselineBuiltAt: new Date()
        }
      },
      { upsert: true }
    );

    // Opportunistically compute seasonal profile from recent plays if missing
    const seasonal = computeSeasonalProfileFromRecent(spotifyData?.recentTracks);
    if (seasonal) {
      await db.collection('user_sound_profiles').updateOne(
        { $or: [ { userId }, { email: normalizedEmail } ] },
        { $set: { seasonalProfile: seasonal } }
      );
    }

    return { success: true, trackCount: essProfile.trackCount || 0 };
  } catch (e) {
    return { skipped: true, reason: e.name === 'AbortError' ? 'ESSENTIA_TIMEOUT' : e.message };
  }
}

async function connectToDatabase() {
  // Prefer shared connector to ensure identical DB/driver options
  try {
    const { client } = await sharedConnect();
    cachedClient = client;
    return client;
  } catch (e) {
    // Fallback: direct client
    if (cachedClient) return cachedClient;
    const mongoUri = process.env.MONGODB_URI;
    if (!mongoUri) {
      throw new Error('MONGODB_URI missing');
    }
    const client = new MongoClient(mongoUri);
    await client.connect();
    cachedClient = client;
    return client;
  }
}

// Real Spotify API calls
async function fetchSpotifyData(accessToken) {
  const baseUrl = 'https://api.spotify.com/v1';
  const headers = {
    'Authorization': `Bearer ${accessToken}`,
    'Content-Type': 'application/json'
  };

  try {
    // Fetch user's top artists, tracks, and recent play history
    const [topArtistsResponse, topTracksResponse, recentTracksResponse, savedTracksResponse] = await Promise.all([
      fetch(`${baseUrl}/me/top/artists?limit=50&time_range=medium_term`, { headers }),
      fetch(`${baseUrl}/me/top/tracks?limit=50&time_range=medium_term`, { headers }),
      fetch(`${baseUrl}/me/player/recently-played?limit=50`, { headers }),
      // Saved (liked) tracks to infer explicit likes and recency
      fetch(`${baseUrl}/me/tracks?limit=50`, { headers })
    ]);

    const topArtists = topArtistsResponse.ok ? await topArtistsResponse.json() : null;
    const topTracks = topTracksResponse.ok ? await topTracksResponse.json() : null;
    const recentTracks = recentTracksResponse.ok ? await recentTracksResponse.json() : null;
    const savedTracks = savedTracksResponse.ok ? await savedTracksResponse.json() : null;

    // Get audio features for top tracks
    let audioFeatures = null;
    if (topTracks?.items?.length > 0) {
      const trackIds = topTracks.items.map(track => track.id).join(',');
      const featuresResponse = await fetch(`${baseUrl}/audio-features?ids=${trackIds}`, { headers });
      audioFeatures = featuresResponse.ok ? await featuresResponse.json() : null;
    }

    return {
      topArtists,
      topTracks,
      recentTracks,
      savedTracks,
      audioFeatures,
      confidence: calculateConfidence({ topArtists, topTracks, recentTracks, audioFeatures })
    };
  } catch (error) {
    console.error('Spotify API Error:', error);
    return null;
  }
}

// Compute weighted artist preferences from multiple signals
function computeWeightedArtists(spotifyData) {
  try {
    const map = new Map();
    const add = (id, name, w, src) => {
      if (!id || !name || !isFinite(w) || w <= 0) return;
      const prev = map.get(id) || { id, name, weight: 0, sources: {} };
      prev.weight += w;
      prev.sources[src] = (prev.sources[src] || 0) + w;
      map.set(id, prev);
    };
    const now = Date.now();
    // Top Artists rank weight
    const ta = spotifyData?.topArtists?.items || [];
    const Lta = Math.max(ta.length, 1);
    ta.forEach((a, idx) => {
      const base = (Lta - idx) / Lta; // 1..small
      const popularityFactor = Math.max(0.5, (a?.popularity || 50) / 100);
      add(a.id, a.name, base * popularityFactor * 1.0, 'top_artists');
    });
    // Top Tracks rank weight distributed to their artists
    const tt = spotifyData?.topTracks?.items || [];
    const Ltt = Math.max(tt.length, 1);
    tt.forEach((t, idx) => {
      const base = (Ltt - idx) / Ltt; // proxy for listens
      const artists = t?.artists || [];
      const share = base * 0.8 / Math.max(artists.length || 1, 1);
      artists.forEach(ar => add(ar.id, ar.name, share, 'top_tracks'));
    });
    // Recent plays with 7-day half-life
    const rt = spotifyData?.recentTracks?.items || [];
    const halfLifeMs = 7 * 24 * 60 * 60 * 1000;
    rt.forEach(it => {
      const playedAt = new Date(it.played_at || it.playedAt || it.added_at || it.addedAt || now).getTime();
      const age = Math.max(0, now - playedAt);
      const decay = Math.pow(0.5, age / halfLifeMs);
      const artists = it?.track?.artists || it?.artists || [];
      const share = (1.2 * decay) / Math.max(artists.length || 1, 1);
      artists.forEach(ar => add(ar.id, ar.name, share, 'recent'));
    });
    // Saved (liked) tracks with 21-day half-life, stronger base
    const st = spotifyData?.savedTracks?.items || [];
    const likeHalfLife = 21 * 24 * 60 * 60 * 1000;
    st.forEach(it => {
      const addedAt = new Date(it.added_at || it.addedAt || now).getTime();
      const age = Math.max(0, now - addedAt);
      const decay = Math.pow(0.5, age / likeHalfLife);
      const artists = it?.track?.artists || [];
      const share = (1.5 * decay) / Math.max(artists.length || 1, 1);
      artists.forEach(ar => add(ar.id, ar.name, share, 'liked'));
    });
    // To array, normalize to 0..1 by max
    const arr = Array.from(map.values());
    arr.sort((a,b)=> b.weight - a.weight);
    const maxW = arr[0]?.weight || 1;
    return arr.map(x => ({ id: x.id, name: x.name, weight: +(x.weight / maxW).toFixed(4), sources: x.sources }));
  } catch { return []; }
}

async function fetchRelatedArtistsForIds(accessToken, artistIds = [], limitPerSeed = 20) {
  const baseUrl = 'https://api.spotify.com/v1';
  const headers = { 'Authorization': `Bearer ${accessToken}`, 'Content-Type': 'application/json' };
  const out = new Map();
  for (const id of artistIds) {
    try {
      const resp = await fetch(`${baseUrl}/artists/${id}/related-artists`, { headers });
      if (!resp.ok) continue;
      const j = await resp.json();
      const list = (j?.artists || []).slice(0, limitPerSeed);
      out.set(id, list);
    } catch {}
  }
  return out; // Map seedId -> [related]
}

function calculateConfidence(data) {
  let confidence = 0;
  let factors = [];

  if (data.topArtists?.items?.length > 0) {
    confidence += Math.min(data.topArtists.items.length * 2, 40); // Max 40 points
    factors.push(`${data.topArtists.items.length} top artists`);
  }

  if (data.topTracks?.items?.length > 0) {
    confidence += Math.min(data.topTracks.items.length * 1.5, 30); // Max 30 points
    factors.push(`${data.topTracks.items.length} top tracks`);
  }

  if (data.recentTracks?.items?.length > 0) {
    confidence += Math.min(data.recentTracks.items.length * 0.5, 20); // Max 20 points
    factors.push(`${data.recentTracks.items.length} recent plays`);
  }

  if (data.audioFeatures?.audio_features?.length > 0) {
    confidence += 10; // 10 points for audio features
    factors.push('audio features available');
  }

  return {
    score: Math.min(confidence, 100),
    level: confidence >= 80 ? 'high' : confidence >= 50 ? 'medium' : 'low',
    factors
  };
}

function extractGenres(spotifyData) {
  const genreMap = new Map();
  
  // Extract from top artists
  if (spotifyData.topArtists?.items) {
    spotifyData.topArtists.items.forEach(artist => {
      artist.genres.forEach(genre => {
        genreMap.set(genre, (genreMap.get(genre) || 0) + artist.popularity / 100);
      });
    });
  }

  // Extract from top tracks (through artists)
  if (spotifyData.topTracks?.items) {
    spotifyData.topTracks.items.forEach(track => {
      track.artists.forEach(artist => {
        if (artist.genres) {
          artist.genres.forEach(genre => {
            genreMap.set(genre, (genreMap.get(genre) || 0) + 0.5);
          });
        }
      });
    });
  }

  // Convert to sorted array
  return Array.from(genreMap.entries())
    .map(([genre, weight]) => ({ genre, weight }))
    .sort((a, b) => b.weight - a.weight)
    .slice(0, 20); // Top 20 genres
}

function calculateAudioProfile(audioFeatures) {
  if (!audioFeatures?.audio_features?.length) {
    return null;
  }

  const features = audioFeatures.audio_features.filter(f => f !== null);
  if (features.length === 0) return null;

  const profile = {
    energy: features.reduce((sum, f) => sum + f.energy, 0) / features.length,
    danceability: features.reduce((sum, f) => sum + f.danceability, 0) / features.length,
    valence: features.reduce((sum, f) => sum + f.valence, 0) / features.length,
    acousticness: features.reduce((sum, f) => sum + f.acousticness, 0) / features.length,
    instrumentalness: features.reduce((sum, f) => sum + f.instrumentalness, 0) / features.length,
    tempo: features.reduce((sum, f) => sum + f.tempo, 0) / features.length,
    count: features.length
  };

  return profile;
}

// Fallback: estimate audio features from genres if Spotify audio features are unavailable
function estimateAudioFromGenres(genreList) {
  try {
    const prefs = Array.isArray(genreList) ? genreList.map(g => (typeof g === 'string' ? { genre: g } : g)) : [];
    const names = prefs.map(g => String(g.genre || g.name || '').toLowerCase()).filter(Boolean);
    if (!names.length) return null;
    const map = {
      'melodic techno': { energy: 0.8, danceability: 0.8, valence: 0.3, acousticness: 0.05 },
      'progressive house': { energy: 0.7, danceability: 0.8, valence: 0.6, acousticness: 0.1 },
      'organic house': { energy: 0.6, danceability: 0.75, valence: 0.5, acousticness: 0.15 },
      'deep house': { energy: 0.6, danceability: 0.8, valence: 0.4, acousticness: 0.15 },
      'tech house': { energy: 0.75, danceability: 0.85, valence: 0.5, acousticness: 0.08 },
      'techno': { energy: 0.9, danceability: 0.8, valence: 0.25, acousticness: 0.05 },
      'house': { energy: 0.7, danceability: 0.85, valence: 0.6, acousticness: 0.1 },
      'trance': { energy: 0.75, danceability: 0.7, valence: 0.55, acousticness: 0.05 },
      'electronic': { energy: 0.7, danceability: 0.7, valence: 0.5, acousticness: 0.1 }
    };
    let agg = { energy: 0, danceability: 0, valence: 0, acousticness: 0 };
    let n = 0;
    for (const g of names) {
      for (const [k, v] of Object.entries(map)) {
        if (g.includes(k)) { agg.energy += v.energy; agg.danceability += v.danceability; agg.valence += v.valence; agg.acousticness += v.acousticness; n++; break; }
      }
    }
    if (!n) return null;
    return { energy: +(agg.energy / n).toFixed(3), danceability: +(agg.danceability / n).toFixed(3), valence: +(agg.valence / n).toFixed(3), acousticness: +(agg.acousticness / n).toFixed(3), count: 0 };
  } catch { return null; }
}

// Aggregate distinct top genres from top artists with counts
function aggregateTopGenresFromArtists(spotifyData, limit = 20) {
  try {
    const counts = {};
    (spotifyData.topArtists?.items || []).forEach(artist => {
      (artist.genres || []).forEach(g => {
        if (!g) return;
        counts[g] = (counts[g] || 0) + 1;
      });
    });
    const arr = Object.entries(counts).map(([genre, count]) => ({ genre, count }));
    arr.sort((a,b)=> b.count - a.count);
    return arr.slice(0, limit);
  } catch { return []; }
}

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  try {
    const session = await getServerSession(req, res, authOptions);
    
    if (!session || !session.user) {
      return res.status(401).json({ 
        error: 'Unauthorized', 
        message: 'Must be logged in for taste collection' 
      });
    }

    console.log(`🎵 Starting real taste collection for: ${session.user.email}`);

    // Step 1: Fetch Spotify data
    if (!session.accessToken) {
      console.warn('⚠️ real-taste-collection: session.accessToken missing. Session keys:', Object.keys(session || {}));
      return res.status(400).json({
        error: 'No Spotify access token',
        message: 'Please reconnect to Spotify'
      });
    }

    // Initialize progress record (non-blocking)
    let dbClientForProgress = null;
    try {
      dbClientForProgress = await connectToDatabase();
      const db = dbClientForProgress.db(DB_NAME);
      await db.collection('tasteCollectionProgress').updateOne(
        { email: session.user.email },
        { $set: {
            email: session.user.email,
            startedAt: new Date(),
            lastUpdated: new Date(),
            overall: 'loading',
            currentStep: 'spotify_connection',
            percentage: 10,
            spotify: 'in_progress',
            genres: 'pending',
            audio: 'pending',
            profile: 'pending'
          }
        },
        { upsert: true }
      );
    } catch (e) {
      console.warn('Progress init failed:', e.message);
    }

  const spotifyData = await fetchSpotifyData(session.accessToken);
    
    if (!spotifyData) {
      try {
        if (dbClientForProgress) {
          const db = dbClientForProgress.db(DB_NAME);
          await db.collection('tasteCollectionProgress').updateOne(
            { email: session.user.email },
            { $set: { overall: 'error', lastUpdated: new Date(), currentStep: 'error' } }
          );
        }
      } catch {}
      return res.status(400).json({
        error: 'Failed to fetch Spotify data',
        message: 'Unable to access your Spotify data'
      });
    }

    // Step 2: Process the data
    const genres = extractGenres(spotifyData);
    let audioProfile = calculateAudioProfile(spotifyData.audioFeatures);
    if (!audioProfile) {
      // Try estimating from inferred genres as a last resort
      audioProfile = estimateAudioFromGenres(genres);
    }
    
    // Step 3: Create user profile in database
    let client, db;
    try {
      client = dbClientForProgress || await connectToDatabase();
      db = client.db(DB_NAME);
  } catch (dbErr) {
      console.error('❌ [Real Taste Collection] DB connect error:', dbErr.message);
      return res.status(503).json({ error: 'DB_CONNECT_FAILED', message: dbErr.message, fallback: true });
    }

    // Update progress mid-way
    try {
      await db.collection('tasteCollectionProgress').updateOne(
        { email: session.user.email },
        { $set: { currentStep: 'building_profile', percentage: 90, lastUpdated: new Date(), genres: 'in_progress', audio: 'in_progress' } }
      );
    } catch {}

  const userProfile = {
      email: session.user.email,
      name: session.user.name,
      image: session.user.image,
      spotifyId: session.user.id || null,
      onboardingCompleted: true,
      onboardingCompletedAt: new Date(),
      createdAt: new Date(),
      updatedAt: new Date(),
      
      // Real taste data
      tasteProfile: {
        genres: genres,
        audioProfile: audioProfile,
        confidence: spotifyData.confidence,
        lastUpdated: new Date(),
        source: 'spotify_api'
      },
      
      // Raw Spotify data for reference
      spotifyData: {
        topArtistsCount: spotifyData.topArtists?.items?.length || 0,
        topTracksCount: spotifyData.topTracks?.items?.length || 0,
        recentTracksCount: spotifyData.recentTracks?.items?.length || 0,
        savedTracksCount: spotifyData.savedTracks?.items?.length || 0,
        hasAudioFeatures: !!audioProfile,
        lastFetch: new Date()
      },
      
      preferences: {
        venues: [],
        eventTypes: [],
        priceRanges: []
      }
    };

    // Check if profile already exists
    const existingProfile = await db.collection('userProfiles').findOne({
      email: session.user.email
    });

    let result;
    if (existingProfile) {
      // Update existing profile
      result = await db.collection('userProfiles').updateOne(
        { email: session.user.email },
        { $set: userProfile }
      );
      console.log(`✅ Updated existing profile for: ${session.user.email}`);
    } else {
      // Create new profile
      result = await db.collection('userProfiles').insertOne(userProfile);
      console.log(`✅ Created new profile for: ${session.user.email}`);
    }

    // Mark progress complete
    try {
      await db.collection('tasteCollectionProgress').updateOne(
        { email: session.user.email },
        { $set: { overall: 'complete', currentStep: 'completed', percentage: 100, lastUpdated: new Date(), genres: 'complete', audio: 'complete', profile: 'complete' } }
      );
    } catch {}

    // Also store/update lightweight sound profile cache (pending dashboard consumption)
    try {
      const trackApprox = (spotifyData.topTracks?.items?.length) || 0;
  // Build weighted artists and similar vectors
  const weightedArtists = computeWeightedArtists(spotifyData).slice(0, 50);
  let similarArtistVector = [];
  try {
    const topSeeds = weightedArtists.slice(0, 10).map(a => a.id);
    const relMap = await fetchRelatedArtistsForIds(session.accessToken, topSeeds, 20);
    const accum = new Map();
    weightedArtists.slice(0, 10).forEach(seed => {
      const related = relMap.get(seed.id) || [];
      related.forEach(r => {
        if (!r?.id || !r?.name) return;
        const popularityFactor = Math.max(0.4, (r.popularity || 50) / 100);
        const w = seed.weight * 0.5 * popularityFactor;
        const prev = accum.get(r.id) || { id: r.id, name: r.name, weight: 0 };
        prev.weight += w;
        accum.set(r.id, prev);
      });
    });
    const arr = Array.from(accum.values());
    arr.sort((a,b)=> b.weight - a.weight);
    const maxW = arr[0]?.weight || 1;
    similarArtistVector = arr.slice(0, 100).map(x => ({ id: x.id, name: x.name, weight: +(x.weight / maxW).toFixed(4) }));
  } catch {}

  await db.collection('user_sound_profiles').updateOne(
        { userId: session.user.id || session.user.email },
        { $set: {
            userId: session.user.id || session.user.email,
            email: (session.user.email || '').toLowerCase(),
            createdAt: new Date(),
            profileBuiltAt: new Date(),
            expiresAt: new Date(Date.now() + 6 * 60 * 60 * 1000),
            tracksAnalyzed: trackApprox,
            trackCount: trackApprox,
  topGenres: aggregateTopGenresFromArtists(spotifyData, 25).filter(g => String(g?.genre || g?.name || '').toLowerCase() !== 'edm'),
    soundCharacteristics: audioProfile ? { ...audioProfile, lastFetch: new Date() } : {},
            confidence: (spotifyData.confidence?.score || 0) / 100,
            sourceType: 'spotify_api_collection',
            // Persist derived weighted artists and vectors
            topArtists: (spotifyData.topArtists?.items || []).slice(0, 20).map(a => ({ id: a.id, name: a.name, popularity: a.popularity })),
            weightedArtists,
            similarArtistVector
          }
        },
        { upsert: true }
      );

      // Force FIRST BUILD with precedence: run Essentia baseline and seasonal if not present
      const firstBuild = await runImmediateEssentiaBuild(db, {
        userId: session.user.id || session.user.email,
        email: session.user.email,
        spotifyData
      });
      if (firstBuild?.success) {
        console.log('✅ First-time Essentia baseline built synchronously');
      } else if (firstBuild?.skipped) {
        console.log('ℹ️ First build skipped:', firstBuild.reason || 'baseline exists or insufficient data');
      }
    } catch (cacheErr) {
      console.warn('⚠️ Failed to seed user_sound_profiles:', cacheErr.message);
    }

    return res.status(200).json({
      success: true,
      message: 'Taste collection completed successfully',
      profileId: existingProfile ? existingProfile._id : result.insertedId,
      confidence: spotifyData.confidence,
      summary: {
        genres: genres.length,
        topArtists: spotifyData.topArtists?.items?.length || 0,
        topTracks: spotifyData.topTracks?.items?.length || 0,
        recentTracks: spotifyData.recentTracks?.items?.length || 0,
        hasAudioProfile: !!audioProfile
      }
    });

  } catch (error) {
    console.error('❌ [Real Taste Collection] Error (unhandled):', { message: error.message, stack: error.stack });
    try {
  const client = await connectToDatabase();
  const db = client.db(DB_NAME);
      await db.collection('tasteCollectionProgress').updateOne(
        { email: (req?.body?.email) || 'unknown' },
        { $set: { overall: 'error', lastUpdated: new Date(), currentStep: 'error' } }
      );
    } catch {}
    return res.status(500).json({
      error: 'INTERNAL_SERVER_ERROR',
      message: error.message || 'unknown',
      fallback: true
    });
  }
}
