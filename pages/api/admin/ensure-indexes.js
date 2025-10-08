// Admin endpoint: create critical MongoDB indexes for performance/stability
// POST /api/admin/ensure-indexes

import { connectToDatabase } from '../../../lib/mongodb';

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ ok: false, error: 'Method not allowed' });
  }

  try {
    const { db } = await connectToDatabase();

    const events = db.collection('events_unified');
    const control = db.collection('pipeline_control');
    const cache = db.collection('cache');
  const edmtrainRaw = db.collection('events_edmtrain_raw');
  const ticketmasterRaw = db.collection('events_ticketmaster_raw');

    const results = {};

    // TTL cache collection (if used)
    try {
      results.cache_ttl = await cache.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 });
    } catch (e) { results.cache_ttl = e?.message || String(e); }

    // Events: basic commonly used queries
    // - by start date (upcoming)
    try {
      results.events_date = await events.createIndex({ date: 1 });
    } catch (e) { results.events_date = e?.message || String(e); }

    // - by startUtc and startLocal separately for equality queries and sorts
    try {
      results.events_startUtc = await events.createIndex({ startUtc: 1 });
    } catch (e) { results.events_startUtc = e?.message || String(e); }
    try {
      results.events_startLocal = await events.createIndex({ startLocal: 1 });
    } catch (e) { results.events_startLocal = e?.message || String(e); }

    // - by city and date
    try {
      results.events_city_date = await events.createIndex({ 'venue.city': 1, date: 1 });
    } catch (e) { results.events_city_date = e?.message || String(e); }

    // - by normalized city and date (fast-path equality queries)
    try {
      results.events_citynorm_date = await events.createIndex({ 'venue.cityNorm': 1, date: 1 });
    } catch (e) { results.events_citynorm_date = e?.message || String(e); }

    // - by normalized city and startUtc/startLocal for alternate date fields
    try {
      results.events_citynorm_startUtc = await events.createIndex({ 'venue.cityNorm': 1, startUtc: 1 });
    } catch (e) { results.events_citynorm_startUtc = e?.message || String(e); }
    try {
      results.events_citynorm_startLocal = await events.createIndex({ 'venue.cityNorm': 1, startLocal: 1 });
    } catch (e) { results.events_citynorm_startLocal = e?.message || String(e); }

    // - top-level cityNorm if present (legacy docs)
    try {
      results.events_top_citynorm_date = await events.createIndex({ cityNorm: 1, date: 1 });
    } catch (e) { results.events_top_citynorm_date = e?.message || String(e); }
    try {
      results.events_top_citynorm_startUtc = await events.createIndex({ cityNorm: 1, startUtc: 1 });
    } catch (e) { results.events_top_citynorm_startUtc = e?.message || String(e); }
    try {
      results.events_top_citynorm_startLocal = await events.createIndex({ cityNorm: 1, startLocal: 1 });
    } catch (e) { results.events_top_citynorm_startLocal = e?.message || String(e); }

    // - top-level city (legacy docs) for regex-prefix queries combined with date
    try {
      results.events_top_city_date = await events.createIndex({ city: 1, date: 1 });
    } catch (e) { results.events_top_city_date = e?.message || String(e); }

    // Ensure normalized city is present for consistent fast-paths
    // Optional partial index to skip docs missing venue.cityNorm
    try {
      results.events_citynorm_partial = await events.createIndex(
        { 'venue.cityNorm': 1, date: 1 },
        { partialFilterExpression: { 'venue.cityNorm': { $type: 'string' } } }
      );
    } catch (e) { results.events_citynorm_partial = e?.message || String(e); }

    // - by location 2dsphere and date
    try {
      results.events_geo_date = await events.createIndex({ location: '2dsphere', date: 1 });
    } catch (e) { results.events_geo_date = e?.message || String(e); }

    // - by venue.location 2dsphere and date (some docs embed geo under venue)
    try {
      results.events_venue_geo_date = await events.createIndex({ 'venue.location': '2dsphere', date: 1 });
    } catch (e) { results.events_venue_geo_date = e?.message || String(e); }

    // - dedupe key if present
    try {
      results.events_dedupe = await events.createIndex({ eventKey: 1 }, { unique: false, sparse: true });
    } catch (e) { results.events_dedupe = e?.message || String(e); }

    // - source/provider for audits
    try {
      results.events_source = await events.createIndex({ source: 1, provider: 1, date: 1 });
    } catch (e) { results.events_source = e?.message || String(e); }

    // Pipeline control quick lookups
    try {
      results.control_id = await control.createIndex({ _id: 1 });
    } catch (e) { results.control_id = e?.message || String(e); }

    // Raw staging TTL (90 days) on updatedAt
    try {
      results.raw_edmtrain_ttl = await edmtrainRaw.createIndex({ updatedAt: 1 }, { expireAfterSeconds: 90*24*3600 });
    } catch (e) { results.raw_edmtrain_ttl = e?.message || String(e); }
    try {
      results.raw_ticketmaster_ttl = await ticketmasterRaw.createIndex({ updatedAt: 1 }, { expireAfterSeconds: 90*24*3600 });
    } catch (e) { results.raw_ticketmaster_ttl = e?.message || String(e); }

    return res.status(200).json({ ok: true, results });
  } catch (err) {
    return res.status(500).json({ ok: false, error: err?.message || 'Unknown error' });
  }
}
