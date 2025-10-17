// PERFORMANCE-OPTIMIZED DASHBOARD API
// Uses cached profile data instead of live Spotify calls
// ⚡ FAST LOADING: Returns cached data in <500ms instead of 3-5 seconds

import { getServerSession } from 'next-auth/next';
import { authOptions } from '../auth/[...nextauth]';
// NOTE: Avoid path alias here (was '@/lib/mongodb') to prevent prod resolution issues causing 500s
const { connectToDatabase } = require('../../../lib/mongodb');

export default async function handler(req, res) {
  if (req.method !== 'GET') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  try {
    const session = await getServerSession(req, res, authOptions);
    
    if (!session || !session.user) {
      return res.status(401).json({ error: 'Unauthorized' });
    }

  // Enable verbose diagnostic output when ?debug=1 present
  const debugMode = ('debug' in req.query) || req.query?.debug === '1';

  console.log('📦 [cached-dashboard-data] Connecting to Mongo...');
  const { db } = await connectToDatabase();
  console.log('✅ [cached-dashboard-data] Mongo connected');
  // Normalize identifiers (prevent case / format mismatches)
  const rawUserId = session.user.id || session.user.email;
  const userId = (rawUserId || '').toString().trim();
  const normalizedEmail = (session.user.email || '').toLowerCase().trim();

    // 🚀 PERFORMANCE: Use cached profile data instead of live Spotify calls
    // Small grace window (15m) allows slightly expired data to still serve while refresh is queued
    const now = new Date();
    const graceWindow = new Date(Date.now() - 15 * 60 * 1000);
    // Lookup latest profile regardless of expiry; use TTL only for isReal gating to avoid counts dropping to 0
    const cached = await db.collection('user_sound_profiles')
      .find({ $or: [ { userId }, { userId: normalizedEmail }, { email: normalizedEmail }, { email: session.user.email } ] })
      .sort({ profileBuiltAt: -1, updatedAt: -1, createdAt: -1 })
      .limit(1)
      .next();

    // Helper: auto-heal refresh requests when cache is missing/stale/zero
    async function autoHeal(provider, reason){
      try{
        // Check tokens before enqueuing
        const prof = await db.collection('userProfiles').findOne({ email: normalizedEmail }, { projection: { spotifyAuth:1, googleAuth:1 } });
        if(provider==='spotify' && !prof?.spotifyAuth?.refreshToken) return;
        if(provider==='youtube' && !prof?.googleAuth?.refreshToken) return;
        const windowMin = +(process.env.AUTO_HEAL_DEDUP_MINUTES||10);
        const since = new Date(Date.now() - windowMin*60*1000);
        // If we recently ran a refresh for this provider+email, skip
        const recent = await db.collection('provider_refresh_logs').findOne({ email: normalizedEmail, provider }, { sort:{ createdAt:-1 } });
        if(recent && recent.createdAt && recent.createdAt > since) return;
        // Also dedupe if a pending request exists recently
        const recentReq = await db.collection('provider_refresh_requests').findOne({ userEmail: normalizedEmail, provider, requestedAt: { $gte: since } });
        if (recentReq) return;
        await db.collection('provider_refresh_requests').insertOne({ provider, userEmail: normalizedEmail, requestedAt: new Date(), source:'auto_heal', reason });
        console.info('[auto-heal]', { email: normalizedEmail, provider, reason });
        // Optional inline drain
        const INLINE = (process.env.ENABLE_INLINE_PROVIDER_REFRESH==='1');
        if(INLINE){ try{ const mod = require('../../../workers/provider-refresh-worker.js'); if(typeof mod.runOnce==='function'){ await mod.runOnce(); } } catch(e){ console.warn('[auto-heal] inline failed (ignored):', e.message); } }
      } catch(e){ console.warn('[auto-heal] enqueue failed:', e.message); }
    }

    if (cached) {
      console.log(`⚡ Cache hit for dashboard data: ${userId} (docId=${cached._id})`);

      // Derive tracks analyzed robustly (explicit field OR derived from genre metrics)
      // FIX: Some stored profiles used trackCount instead of tracksAnalyzed; some have topGenres but no 'count' field.
      const tgArr = Array.isArray(cached.topGenres) ? cached.topGenres : [];
      const sumCounts = tgArr.reduce((a, g) => a + (typeof g.count === 'number' ? g.count : 0), 0);
      let derivedTracks = (
        cached.tracksAnalyzed ||
        cached.trackCount ||
        sumCounts
      );
      // If counts are missing but we have meaningful topGenres (weight/pct/score or length), infer a reasonable floor
      if (!derivedTracks && tgArr.length > 0) {
        const withAltSignals = tgArr.filter(g => (
          typeof g.weight === 'number' || typeof g.pct === 'number' || typeof g.score === 'number' ||
          typeof g.plays === 'number' || typeof g.listens === 'number' || (typeof g.count === 'number' && g.count > 0)
        )).length;
        const MIN_REAL_TRACKS = +(process.env.MIN_REAL_TRACKS || 5);
        if (withAltSignals >= 3 || tgArr.length >= 3) {
          derivedTracks = Math.max(MIN_REAL_TRACKS, withAltSignals || (tgArr.length * 2));
        } else {
          derivedTracks = Math.max(2, withAltSignals || tgArr.length);
        }
      }

      // MIN_REAL_TRACKS gating (env configurable; default 5) prevents premature real mode
  const MIN_REAL_TRACKS = +(process.env.MIN_REAL_TRACKS || 5);
      let realDataReason = 'BELOW_THRESHOLD';
      if (derivedTracks === 0) realDataReason = 'ZERO_TRACKS';
      else if (derivedTracks >= MIN_REAL_TRACKS) realDataReason = 'OK';

  const hasRealData = derivedTracks >= MIN_REAL_TRACKS;
  const demoReason = hasRealData ? null : realDataReason;
  const effectiveConfidence = hasRealData
        ? (cached.confidence != null ? cached.confidence : 0.7)
        : 0.0; // show 0 when truly no tracks analyzed

      const analysisStatus = {
        hasRealData,
        tracksAnalyzed: derivedTracks,
        pending: !hasRealData,
        // future: queued rebuild doc indicates pending async processing
      };

      try {
        console.info('[cached-dashboard:spotify]', {
          user: normalizedEmail,
          docId: String(cached._id),
          tracksAnalyzed: cached.tracksAnalyzed || null,
          trackCount: cached.trackCount || null,
          topGenresLen: Array.isArray(cached.topGenres) ? cached.topGenres.length : 0,
          derivedTracks,
          realDataReason,
          minReal: MIN_REAL_TRACKS,
          weeklyDeltas: !!cached.weeklyDeltas,
          createdAt: cached.createdAt,
        });
      } catch {}

      // Auto-heal Spotify when zero or below threshold, or cache expired
      try {
        const ttlMin = +(process.env.SPOTIFY_TTL_MINUTES||60);
        const expired = cached.expiresAt ? (cached.expiresAt < new Date()) : false;
        if (derivedTracks < MIN_REAL_TRACKS || expired) {
          await autoHeal('spotify', expired? 'expired':'below_threshold');
        }
      } catch {}

      const baseSource = {
        // Use profileBuiltAt when available; createdAt is the initial doc time and can be very old
        lastFetch: cached.profileBuiltAt || cached.createdAt,
        source: 'cached_profile',
        tracksAnalyzed: derivedTracks,
        confidence: effectiveConfidence,
        analysisStatus
      };

      // 🔍 SCHEMA NORMALIZATION + DATA QUALITY INFERENCE
  const topGenresArray = tgArr;
  // Relaxed gating: mark real if we have sufficient tracks or any topTracks/topArtists, even if genres are not yet computed
  const topArtistsLen = Array.isArray(cached.topArtists) ? cached.topArtists.length : 0;
  const topTracksLen = Array.isArray(cached.topTracks) ? cached.topTracks.length : 0;
  const hasGenreSignals = topGenresArray.length >= 3 || (topGenresArray.length > 0 && derivedTracks > 0);
  const soundNumericKeys = !!cached.soundCharacteristics ? Object.keys(cached.soundCharacteristics).filter(k => typeof cached.soundCharacteristics[k] === 'number') : [];
  const hasSoundSignals = soundNumericKeys.length >= 3;
  const seasonalReal = !!(cached.seasonalProfile && cached.seasonalProfile.profile && Object.keys(cached.seasonalProfile.profile).length >= 2 && (hasRealData || hasGenreSignals));
  const soundReal = hasSoundSignals; // do not require hasRealData strictly
  const spotifyReal = (!cached?.expiresAt || cached.expiresAt > new Date()) && (hasGenreSignals || (derivedTracks >= MIN_REAL_TRACKS) || (topArtistsLen > 0) || (topTracksLen > 0));

      const weeklyDeltasSource = cached.weeklyDeltas ? {
        weeklyDeltas: {
          lastFetch: cached.lastWeeklyDeltaAt || cached.profileBuiltAt || new Date(),
          source: 'weekly_deltas_cache',
          tracksAnalyzed: cached.weeklyDeltas?.dataQuality?.tracksAnalyzed || derivedTracks,
          confidence: cached.weeklyDeltas?.dataQuality?.confidence || effectiveConfidence,
          isReal: !!cached.weeklyDeltas?.dataQuality?.tracksAnalyzed,
          error: cached.weeklyDeltasError || null,
          analysisStatus: { pending: !cached.weeklyDeltas?.dataQuality?.tracksAnalyzed }
        }
      } : {};

      // Optional YouTube source (feature-flagged)
      let youtubeSource = null;
      try {
        const YT_ENABLED = (
          process.env.NEXT_PUBLIC_ENABLE_YOUTUBE === '1' ||
          process.env.NEXT_PUBLIC_ENABLE_YOUTUBE === 'true' ||
          process.env.ENABLE_YOUTUBE === '1' ||
          process.env.ENABLE_YOUTUBE === 'true'
        );
        if (YT_ENABLED) {
          const ytDoc = await db.collection('user_provider_library').findOne({ $or:[ { email: normalizedEmail }, { userId } ], provider:'youtube' });
          const ytItems = Array.isArray(ytDoc?.items) ? ytDoc.items : [];
          const ytLikesCount = ytItems.filter(it=> it && it.type==='like').length;
          const ytPlTrackCount = ytItems.filter(it=> it && it.type==='playlistTrack').length;
          const ytTracks = ytLikesCount + ytPlTrackCount;
          youtubeSource = {
            lastFetch: ytDoc?.updatedAt || null,
            source: 'user_provider_library',
            items: ytTracks, // fallback field used by UI when numeric fields absent
            trackCount: ytTracks,
            tracksAnalyzed: ytTracks,
            isReal: ytTracks > 0,
            error: null
          };
          // Auto-heal YouTube if tokens exist but library is empty
          if (ytTracks === 0) {
            await autoHeal('youtube', 'zero_items');
          }
        }
      } catch {}

      const dataSourcesAggregate = {
        spotify: {
          ...baseSource,
            isReal: spotifyReal,
            error: spotifyReal ? null : 'NO_SPOTIFY_GENRES',
            demoReason: spotifyReal ? null : demoReason
        },
        soundstat: {
          ...baseSource,
            isReal: soundReal,
            error: soundReal ? null : 'NO_SOUND_CHARACTERISTICS',
            demoReason: soundReal ? null : demoReason
        },
        events: {
          isReal: true,
          error: null,
          lastFetch: new Date().toISOString(),
          source: 'live_api'
        },
        seasonal: {
          ...baseSource,
            isReal: seasonalReal,
            error: seasonalReal ? null : 'NO_SEASONAL_PROFILE',
            demoReason: seasonalReal ? null : demoReason
        },
        ...weeklyDeltasSource,
        ...(youtubeSource ? { youtube: youtubeSource } : {})
      };

  const aggregatedDemo = !dataSourcesAggregate.spotify.isReal && !dataSourcesAggregate.soundstat.isReal && !dataSourcesAggregate.seasonal.isReal;

      // 🎭 Placeholders should ONLY appear when everything is demo; otherwise return empty to prevent UI thinking demo data is real.
      let artistProfile = [];
      let topTracks = [];
      const placeholdersUsed = {};
      if (aggregatedDemo) {
        artistProfile = cached.topGenres?.slice(0, 5).map((genre, i) => ({
          name: `${genre.genre} Artist ${i + 1}`,
          plays: genre.count || 10,
          genre: genre.genre
        })) || [];
        topTracks = [
          { name: 'Track 1', artist: 'Artist 1', plays: 50 },
          { name: 'Track 2', artist: 'Artist 2', plays: 45 },
          { name: 'Track 3', artist: 'Artist 3', plays: 40 }
        ];
        placeholdersUsed.artistProfile = artistProfile.length > 0;
        placeholdersUsed.topTracks = topTracks.length > 0;
      }

      const dashboardData = {
        demoMode: aggregatedDemo,
        realDataReason,
        dataSources: dataSourcesAggregate,

        genreProfile: {
          topGenres: cached.topGenres || [],
          confidence: effectiveConfidence,
          dataSource: 'cached_spotify_data',
          lastFetch: cached.createdAt,
          tracksAnalyzed: derivedTracks,
          pending: !hasRealData
        },

        soundCharacteristics: cached.soundCharacteristics || {
          energy: 0.6,
          danceability: 0.6,
          valence: 0.6,
          confidence: effectiveConfidence
        },

        artistProfile,
        topTracks,

        seasonalAnalysis: cached.seasonalProfile ? {
          currentSeason: getCurrentSeason(),
          genres: cached.seasonalProfile.profile || {},
          metadata: {
            ...(cached.seasonalProfile.metadata || {}),
            pending: !hasRealData
          }
        } : {
          currentSeason: getCurrentSeason(),
          genres: {
            spring: cached.topGenres?.slice(0, 3).map(g => g.genre) || ['Progressive House', 'Melodic Techno'],
            summer: cached.topGenres?.slice(1, 4).map(g => g.genre) || ['Tech House', 'Festival Progressive'],
            fall: cached.topGenres?.slice(2, 5).map(g => g.genre) || ['Organic House', 'Downtempo'],
            winter: cached.topGenres?.slice(3, 6).map(g => g.genre) || ['Deep House', 'Ambient Techno']
          },
          metadata: {
            tracksAnalyzed: derivedTracks,
            seasonsWithData: ['spring', 'summer', 'fall', 'winter'],
            dataQuality: effectiveConfidence,
            confidence: effectiveConfidence,
            source: 'cached_spotify_data',
            isRealData: hasRealData,
            pending: !hasRealData
          }
        },

        // Expose weekly deltas if present
        weeklyDeltas: cached.weeklyDeltas || null,

        soundCharacteristicsSummary: cached.soundCharacteristicsSummary || null,

        performance: {
          cacheAge: Math.floor((new Date() - cached.createdAt) / 1000 / 60),
          loadTime: 'fast',
          dataSource: 'cache',
          lastUpdate: cached.createdAt,
          cacheState: 'HIT'
        }
      };

  if (debugMode) {
        dashboardData.debug = {
          resolutionPath: 'cache_hit',
          cacheDocId: cached._id,
          userId,
          email: normalizedEmail,
          derivedTracks,
          aggregatedDemo,
          spotifyReal: dataSourcesAggregate.spotify.isReal,
          soundReal: dataSourcesAggregate.soundstat.isReal,
          seasonalReal: dataSourcesAggregate.seasonal.isReal,
          placeholdersUsed,
          MIN_REAL_TRACKS,
          realDataReason
        };
      }
  return res.status(200).json(dashboardData);
    }

    // 🔄 FALLBACK: No cached data, attempt broader profile discovery first
    console.log(`❌ No cached profile for ${userId}. Attempting broader userProfiles lookup...`);
    const userProfile = await db.collection('userProfiles').findOne({
      $or: [
        { email: normalizedEmail },
        { email: session.user.email },
        { userId: normalizedEmail },
        { userId: session.user.email },
        { userId: userId }
      ]
    });

    if (!userProfile) {
      console.log('⚠️ No userProfiles doc found; attempting stale profile recovery before soft onboarding');

      // Attempt stale cached profile (ignore expiresAt) to avoid unnecessary demo experience
      const staleProfile = await db.collection('user_sound_profiles').findOne({
        $or: [
          { userId },
          { userId: normalizedEmail },
          { email: normalizedEmail },
          { email: session.user.email }
        ]
      });

      if (staleProfile) {
        console.log('🟡 Returning STALE cached profile instead of soft onboarding');
        // Derive tracks for stale profile as well; tolerate missing counts on topGenres
        const stTG = Array.isArray(staleProfile.topGenres) ? staleProfile.topGenres : [];
        const stSum = stTG.reduce((a,g)=> a + (typeof g.count === 'number' ? g.count : 0), 0);
        let derivedTracks = (staleProfile.tracksAnalyzed || staleProfile.trackCount || stSum);
        if (!derivedTracks && stTG.length > 0) {
          const withAltSignals = stTG.filter(g => (
            typeof g.weight === 'number' || typeof g.pct === 'number' || typeof g.score === 'number' ||
            typeof g.plays === 'number' || typeof g.listens === 'number' || (typeof g.count === 'number' && g.count > 0)
          )).length;
          const MIN_REAL_TRACKS = +(process.env.MIN_REAL_TRACKS || 5);
          if (withAltSignals >= 3 || stTG.length >= 3) {
            derivedTracks = Math.max(MIN_REAL_TRACKS, withAltSignals || (stTG.length * 2));
          } else {
            derivedTracks = Math.max(2, withAltSignals || stTG.length);
          }
        }
    const hasRealData = derivedTracks > 0;
        const effectiveConfidence = hasRealData ? (staleProfile.confidence != null ? staleProfile.confidence : 0.6) : 0.0;
  const topGenresArray = stTG;
  // Consider real if genres exist OR we have tracks/artists in cache
  const stTopArtistsLen = Array.isArray(staleProfile.topArtists) ? staleProfile.topArtists.length : 0;
  const stTopTracksLen = Array.isArray(staleProfile.topTracks) ? staleProfile.topTracks.length : 0;
  const spotifyReal = hasRealData && (topGenresArray.length > 0 || stTopArtistsLen > 0 || stTopTracksLen > 0);
        const soundReal = hasRealData && !!staleProfile.soundCharacteristics && Object.keys(staleProfile.soundCharacteristics).filter(k => typeof staleProfile.soundCharacteristics[k] === 'number').length >= 3;
        const seasonalReal = !!(staleProfile.seasonalProfile && staleProfile.seasonalProfile.profile && Object.keys(staleProfile.seasonalProfile.profile).length >= 2 && hasRealData);
        const weeklyDeltasSource = staleProfile.weeklyDeltas ? {
          weeklyDeltas: {
            lastFetch: staleProfile.lastWeeklyDeltaAt || staleProfile.profileBuiltAt || new Date(),
            source: 'weekly_deltas_cache',
            tracksAnalyzed: staleProfile.weeklyDeltas?.dataQuality?.tracksAnalyzed || derivedTracks,
            confidence: staleProfile.weeklyDeltas?.dataQuality?.confidence || effectiveConfidence,
            isReal: !!staleProfile.weeklyDeltas?.dataQuality?.tracksAnalyzed,
            error: staleProfile.weeklyDeltasError || null,
            analysisStatus: { pending: !staleProfile.weeklyDeltas?.dataQuality?.tracksAnalyzed }
          }
        } : {};
        const dataSourcesAggregate = {
          spotify: { isReal: spotifyReal, tracksAnalyzed: derivedTracks, lastFetch: staleProfile.createdAt, source: 'stale_cache', error: spotifyReal ? null : 'STALE_OR_EMPTY' },
          soundstat: { isReal: soundReal, tracksAnalyzed: derivedTracks, lastFetch: staleProfile.createdAt, source: 'stale_cache', error: soundReal ? null : 'STALE_OR_EMPTY' },
          events: { isReal: true, lastFetch: new Date().toISOString(), source: 'live_api', error: null },
          seasonal: { isReal: seasonalReal, tracksAnalyzed: derivedTracks, lastFetch: staleProfile.createdAt, source: 'stale_cache', error: seasonalReal ? null : 'STALE_OR_EMPTY' },
          ...weeklyDeltasSource,
          ...(await (async()=>{ try{ const YT_ENABLED = (
            process.env.NEXT_PUBLIC_ENABLE_YOUTUBE==='1'||process.env.NEXT_PUBLIC_ENABLE_YOUTUBE==='true'||
            process.env.ENABLE_YOUTUBE==='1'||process.env.ENABLE_YOUTUBE==='true'
          ); if(!YT_ENABLED) return null; const ytDoc = await db.collection('user_provider_library').findOne({ $or:[ { email: normalizedEmail }, { userId } ], provider:'youtube' }); const arr=Array.isArray(ytDoc?.items)? ytDoc.items:[]; const likes=arr.filter(x=> x && x.type==='like').length; const pltracks=arr.filter(x=> x && x.type==='playlistTrack').length; const total=likes+pltracks; return { youtube: { isReal: total>0, trackCount:total, tracksAnalyzed:total, items:total, lastFetch: ytDoc?.updatedAt||null, source:'user_provider_library', error:null } }; } catch{ return null; } })())
        };
        const demoMode = !dataSourcesAggregate.spotify.isReal && !dataSourcesAggregate.soundstat.isReal && !dataSourcesAggregate.seasonal.isReal;
        const staleResponse = {
          demoMode,
          stale: true,
          dataSources: dataSourcesAggregate,
          genreProfile: { topGenres: staleProfile.topGenres || [], tracksAnalyzed: derivedTracks, confidence: effectiveConfidence, pending: !hasRealData },
          soundCharacteristics: staleProfile.soundCharacteristics || {},
          seasonalAnalysis: staleProfile.seasonalProfile || null,
          weeklyDeltas: staleProfile.weeklyDeltas || null,
          performance: { cacheState: 'STALE', loadTime: 'fast', lastUpdate: staleProfile.createdAt, needsRefresh: true }
        };
        if (debugMode) {
          staleResponse.debug = {
            resolutionPath: 'stale_profile',
            staleDocId: staleProfile._id,
            userId,
            email: normalizedEmail,
            derivedTracks,
            spotifyReal,
            soundReal,
            seasonalReal,
            reason: 'NO_FRESH_CACHE'
          };
        }
        // Auto-heal when serving stale profile: if below threshold or expired, enqueue refresh
        try {
          const MIN_REAL_TRACKS = +(process.env.MIN_REAL_TRACKS || 5);
          const expired = staleProfile.expiresAt ? (staleProfile.expiresAt < new Date()) : false;
          if ((derivedTracks || 0) < MIN_REAL_TRACKS || expired) {
            await autoHeal('spotify', expired ? 'stale_expired' : 'stale_below_threshold');
          }
        } catch {}
        return res.status(200).json(staleResponse);
      }

      // Enhanced diagnostic response for soft onboarding
      const soft = {
        softOnboarding: true,
        message: 'No user profile document found; begin taste collection',
        action: 'suggest_onboarding',
        performance: { cacheState: 'MISS', rebuildQueued: false }
      };
      if (debugMode) {
        soft.debug = {
          resolutionPath: 'soft_onboarding',
          attemptedUserId: userId,
          normalizedEmail,
          reason: 'NO_USER_PROFILE_AND_NO_STALE_CACHE'
        };
      }
      // Proactively attempt auto-heal if tokens exist (dedup protects from spam)
      try { await autoHeal('spotify', 'soft_onboarding_cache_miss'); } catch {}
      return res.status(200).json(soft);
    }

    console.log('✅ userProfiles doc found — sending fallback dashboard stub & queuing async rebuild');
    // (Optional) Queue async rebuild (fire-and-forget) if profile cache missing or stale beyond grace
    try {
      const needsRebuild = !cached || (cached.expiresAt && cached.expiresAt < now);
      if (needsRebuild) {
        // Lightweight marker; real job runner could pick this up
        await db.collection('profile_rebuild_requests').updateOne(
          { userId },
          { $set: { userId, requestedAt: new Date(), reason: 'CACHE_MISS_FALLBACK' } },
          { upsert: true }
        );
      }
    } catch (queueErr) {
      console.warn('⚠️ Failed to queue profile rebuild request:', queueErr.message);
    }
    // Derive an approximate tracksAnalyzed from userProfile in fallback mode
    const upTG = Array.isArray(userProfile.topGenres) ? userProfile.topGenres : (Array.isArray(userProfile.genres) ? userProfile.genres : []);
    const upSum = upTG.reduce((a,g)=> a + (typeof g.count === 'number' ? g.count : 0), 0);
    let upDerivedTracks = (upSum || 0);
    if (!upDerivedTracks && upTG.length > 0) {
      const withAltSignals = upTG.filter(g => (
        typeof g.weight === 'number' || typeof g.pct === 'number' || typeof g.score === 'number' ||
        typeof g.plays === 'number' || typeof g.listens === 'number' || (typeof g.count === 'number' && g.count > 0)
      )).length;
      const MIN_REAL_TRACKS = +(process.env.MIN_REAL_TRACKS || 5);
      if (withAltSignals >= 3 || upTG.length >= 3) {
        upDerivedTracks = Math.max(MIN_REAL_TRACKS, withAltSignals || (upTG.length * 2));
      } else {
        upDerivedTracks = Math.max(2, withAltSignals || upTG.length);
      }
    }
    // Attempt to include YouTube counts in fallback too
    let youtubeFallback = null; try { const YT_ENABLED = (
      process.env.NEXT_PUBLIC_ENABLE_YOUTUBE==='1'||process.env.NEXT_PUBLIC_ENABLE_YOUTUBE==='true'||
      process.env.ENABLE_YOUTUBE==='1'||process.env.ENABLE_YOUTUBE==='true'
  ); if (YT_ENABLED) { const ytDoc = await db.collection('user_provider_library').findOne({ $or:[ { email: normalizedEmail }, { userId } ], provider:'youtube' }); const arr = Array.isArray(ytDoc?.items)? ytDoc.items:[]; const likes = arr.filter(x=> x && x.type==='like').length; const pltracks=arr.filter(x=> x && x.type==='playlistTrack').length; const total=likes+pltracks; youtubeFallback = { youtube: { isReal: total>0, trackCount:total, tracksAnalyzed:total, items:total, lastFetch: ytDoc?.updatedAt||null, source:'user_provider_library', error:null } }; } } catch {}
    const fallback = {
      dataSources: {
        spotify: { isReal: false, error: 'CACHE_MISS', lastFetch: null, tracksAnalyzed: upDerivedTracks },
        soundstat: { isReal: false, error: 'CACHE_MISS', lastFetch: null, tracksAnalyzed: upDerivedTracks },
        events: { isReal: true, error: null, lastFetch: new Date().toISOString() },
        seasonal: { isReal: false, error: 'CACHE_MISS', lastFetch: null, tracksAnalyzed: upDerivedTracks },
        ...(youtubeFallback||{})
      },
      genreProfile: {
        topGenres: upTG,
        confidence: 0.5,
        dataSource: 'user_profile_fallback',
        tracksAnalyzed: upDerivedTracks,
        pending: upDerivedTracks <= 0
      },
      soundCharacteristics: userProfile.audioFeatures || userProfile.soundCharacteristics || {
        energy: 0.6,
        danceability: 0.6,
        valence: 0.6,
        confidence: 0.3
      },
      performance: {
        cacheAge: null,
        loadTime: 'fast_fallback',
        dataSource: 'user_profile',
        needsRefresh: true,
        cacheState: 'MISS',
        rebuildQueued: true
      }
    };
    if (debugMode) {
      fallback.debug = {
        resolutionPath: 'user_profile_fallback',
        userId,
        email: normalizedEmail,
        reason: 'CACHE_MISS_PROFILE_FOUND'
      };
    }
    // Auto-heal on fallback: queue provider refresh so cache builds without manual trigger
    try {
      const MIN_REAL_TRACKS = +(process.env.MIN_REAL_TRACKS || 5);
      if ((upDerivedTracks || 0) < MIN_REAL_TRACKS) {
        await autoHeal('spotify', 'cache_miss');
      }
      // If YouTube is enabled but library has zero items, auto-heal YouTube as well
      const ytItems = (youtubeFallback && youtubeFallback.youtube && (youtubeFallback.youtube.items || youtubeFallback.youtube.trackCount)) || 0;
      if (ytItems === 0) {
        await autoHeal('youtube', 'zero_items');
      }
    } catch {}
    return res.status(200).json(fallback);

  } catch (error) {
    console.error('❌ Error in cached dashboard API:', {
      message: error?.message,
      stack: error?.stack,
      name: error?.name,
      raw: error
    });
    return res.status(500).json({ 
      error: 'Internal server error',
      message: error?.message || 'Unknown error'
    });
  }
}

function getCurrentSeason() {
  const month = new Date().getMonth() + 1;
  if (month >= 3 && month <= 5) return 'spring';
  if (month >= 6 && month <= 8) return 'summer';
  if (month >= 9 && month <= 11) return 'fall';
  return 'winter';
}
