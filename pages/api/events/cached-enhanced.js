// pages/api/events/cached-enhanced.js
// 🎯 CACHED EVENTS API - FAST LOADING
// Returns cached events with 24-hour TTL instead of 15-minute live calls
// Only refreshes when explicitly requested or cache is stale

import { getServerSession } from 'next-auth/next';
import { authOptions } from '../auth/[...nextauth]';
// Avoid path alias to prevent prod resolution issues
const { connectToDatabase } = require('../../../lib/mongodb');

export default async function handler(req, res) {
  try {
  // Authentication is OPTIONAL here. If unauthenticated, use a public cache key.
  let session = null;
  try { session = await getServerSession(req, res, authOptions); } catch {}

    const { db } = await connectToDatabase();
  const userId = session?.user?.email || 'public-guest';

    // Optional: allow callers to bypass the cache for validation or hard refresh
    const toBool = (v) => {
      try {
        if (typeof v === 'boolean') return v;
        if (typeof v === 'number') return v !== 0;
        if (typeof v !== 'string') return false;
        const n = v.trim().toLowerCase();
        if (!n) return false;
        return ['1','true','yes','y','on','enable','enabled'].includes(n);
      } catch { return false; }
    };
    const shouldBypassCache = toBool(req.query?.refresh) || toBool(req.query?.noCache) || toBool(req.query?.bust);

    // 🚀 PERFORMANCE: Check for cached events (24-hour TTL)
    const twentyFourHoursAgo = new Date();
    twentyFourHoursAgo.setHours(twentyFourHoursAgo.getHours() - 24);

    const cachedResult = shouldBypassCache ? null : await db.collection('events_cache').findOne({ 
      userId,
      timestamp: { $gte: twentyFourHoursAgo }
    });

    if (cachedResult) {
      const cachedEvents = cachedResult.events || [];
      console.log(`🚀 Cache hit - returning ${cachedEvents.length} cached events (age: ${Math.floor((new Date() - cachedResult.timestamp) / 1000 / 60)} min)`);
      
      return res.status(200).json({
        events: cachedEvents,
        source: "cached_events",
        cached: true,
        cacheState: 'HIT',
        cacheAge: Math.floor((new Date() - cachedResult.timestamp) / 1000 / 60),
        enhancementStats: cachedResult.enhancementStats || {
          totalEvents: cachedEvents.length,
          enhancedEvents: cachedEvents.filter(e => e.enhanced).length,
          musicApiIntegration: true,
          essentiaIntegration: true
        },
        timestamp: cachedResult.timestamp,
        totalEvents: cachedEvents.length,
        enhanced: true
      });
    }

    // 🔄 Cache miss - try immediate live fetch from enhanced API
    console.log(`⚡ Cache miss - attempting live fetch from /api/events/enhanced`);

    let fetchedEvents = [];
    let enhancementStats = null;
    try {
      const base = process.env.NEXTAUTH_URL || process.env.VERCEL_URL || process.env.SITE_URL;
      if (base) {
        // Pass through relevant query params (city/limit/includeBreakdown) while forcing background mode for speed
        const params = new URLSearchParams();
        params.set('limit', String(req.query?.limit || 20));
        params.set('background', 'true');
        if (req.query?.city) params.set('city', String(req.query.city));
        if (toBool(req.query?.includeBreakdown)) params.set('includeBreakdown', 'true');
        const url = `${base.replace(/\/$/, '')}/api/events/enhanced?${params.toString()}`;
        const resp = await fetch(url);
        if (resp.ok) {
          const body = await resp.json();
          fetchedEvents = body.events || [];
          enhancementStats = body.enhancementStats || null;

          // Cache the fresh data for this (possibly public) user
          await db.collection('events_cache').updateOne(
            { userId },
            {
              $set: {
                userId,
                events: fetchedEvents,
                enhancementStats,
                timestamp: new Date(),
                source: 'live_fetch_no_cache'
              }
            },
            { upsert: true }
          );
        }
      }
    } catch (e) {
      console.warn('⚠️ Live fetch for cache miss failed:', e.message);
    }

    // If live fetch failed or returned nothing, do a minimal DB fallback
    if (!fetchedEvents || fetchedEvents.length === 0) {
      try {
        const now = new Date();
        const fallback = await db.collection('events_unified')
          .find({ date: { $gte: now } })
          .sort({ date: 1 })
          .limit(20)
          .toArray();
        fetchedEvents = fallback || [];
      } catch (e) {
        console.warn('⚠️ DB fallback for cache miss failed:', e.message);
      }
    }

    // Trigger background refresh (don't wait for it)
    triggerBackgroundRefresh(userId, db).catch(error => {
      console.error('Background refresh failed:', error);
    });

    // If we have something real, return it; only use demo if absolutely nothing
    if (fetchedEvents && fetchedEvents.length > 0) {
      return res.status(200).json({
        events: fetchedEvents,
        source: enhancementStats ? 'enhanced_events_api' : 'live_db_fallback',
        cached: false,
        cacheState: shouldBypassCache ? 'BYPASS' : 'MISS',
        refreshTriggered: true,
        enhancementStats: enhancementStats || {
          totalEvents: fetchedEvents.length,
          enhancedEvents: fetchedEvents.filter(e => e.enhanced).length
        },
        timestamp: new Date().toISOString(),
        totalEvents: fetchedEvents.length,
        enhanced: !!enhancementStats
      });
    }

    // Last resort demo response
    const demoEvents = [
      {
        id: 'demo_1',
        name: 'Electronic Music Showcase',
        artists: ['Demo Artist 1', 'Demo Artist 2'],
        venue: 'Demo Venue',
        date: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString(),
        genre: 'House',
        enhanced: false,
        demo: true,
        vibeMatch: 85
      },
      {
        id: 'demo_2', 
        name: 'Techno Night',
        artists: ['Demo Techno Artist'],
        venue: 'Demo Club',
        date: new Date(Date.now() + 14 * 24 * 60 * 60 * 1000).toISOString(),
        genre: 'Techno',
        enhanced: false,
        demo: true,
        vibeMatch: 78
      }
    ];

    return res.status(200).json({
      events: demoEvents,
      source: "demo_data_with_background_refresh",
      cached: false,
      cacheState: shouldBypassCache ? 'BYPASS' : 'MISS',
      refreshTriggered: true,
      enhancementStats: {
        totalEvents: demoEvents.length,
        enhancedEvents: 0,
        musicApiIntegration: false,
        essentiaIntegration: false
      },
      timestamp: new Date().toISOString(),
      totalEvents: demoEvents.length,
      enhanced: false
    });

  } catch (error) {
    console.error('❌ Cached events API error:', error);
    return res.status(500).json({ 
      error: 'Failed to load events',
      source: 'error'
    });
  }
}

// Background refresh function (non-blocking)
async function triggerBackgroundRefresh(userId, db) {
  console.log(`🔄 Starting background events refresh for ${userId}...`);
  
  try {
    // This would call the actual enhanced events API
    const base = process.env.NEXTAUTH_URL || process.env.VERCEL_URL || process.env.SITE_URL;
    if (!base) {
      console.warn('⚠️ No base URL set for background refresh; skipping fetch.');
      return;
    }
    const url = `${base.replace(/\/$/, '')}/api/events/enhanced?limit=20&background=true`;
    const response = await fetch(url);
    if (response.ok) {
      const freshData = await response.json();
      
      // Cache the fresh data
      await db.collection('events_cache').updateOne(
        { userId },
        {
          $set: {
            userId,
            events: freshData.events || [],
            enhancementStats: freshData.enhancementStats,
            timestamp: new Date(),
            source: 'background_refresh'
          }
        },
        { upsert: true }
      );
      
      console.log(`✅ Background refresh completed for ${userId}`);
    }
  } catch (error) {
    console.error(`❌ Background refresh failed for ${userId}:`, error);
  }
}
