// utils/providerUsage.js
// Lightweight persistent provider usage ledger.
// Tracks per-hour and per-day usage with atomic upserts to MongoDB.
// Collection: provider_usage
// Document key fields: provider, hourKey (YYYYMMDDHH), dayKey (YYYYMMDD)

const { connectToDatabase } = require('../lib/mongodb');

async function incrementProviderUsage(provider, { amount = 1, ttlHours = 48 } = {}) {
  if (!provider) throw new Error('provider required');
  const now = new Date();
  const hourKey = now.toISOString().slice(0,13).replace(/[-:T]/g,''); // YYYYMMDDTHH -> YYYYMMDDHH
  const dayKey = now.toISOString().slice(0,10).replace(/-/g,'');
  const { db } = await connectToDatabase();
  const col = db.collection('provider_usage');
  const hourDocId = `${provider}:${hourKey}`;
  const dayDocId = `${provider}:${dayKey}`;
  const hourRes = await col.findOneAndUpdate(
    { _id: hourDocId },
    { $inc: { count: amount }, $setOnInsert: { provider, hourKey, createdAt: new Date() }, $set: { updatedAt: new Date() } },
    { upsert: true, returnDocument: 'after' }
  );
  const dayRes = await col.findOneAndUpdate(
    { _id: dayDocId },
    { $inc: { count: amount }, $setOnInsert: { provider, dayKey, createdAt: new Date() }, $set: { updatedAt: new Date() } },
    { upsert: true, returnDocument: 'after' }
  );
  // Opportunistic TTL index creation (idempotent)
  try {
    await col.createIndex({ updatedAt: 1 }, { expireAfterSeconds: ttlHours * 3600 });
  } catch {}
  return { hour: hourRes.value?.count || 0, day: dayRes.value?.count || 0, hourKey, dayKey };
}

async function getProviderUsage(provider) {
  if (!provider) throw new Error('provider required');
  const now = new Date();
  const hourKey = now.toISOString().slice(0,13).replace(/[-:T]/g,'');
  const dayKey = now.toISOString().slice(0,10).replace(/-/g,'');
  const { db } = await connectToDatabase();
  const col = db.collection('provider_usage');
  const hourDoc = await col.findOne({ _id: `${provider}:${hourKey}` });
  const dayDoc = await col.findOne({ _id: `${provider}:${dayKey}` });
  return { hour: hourDoc?.count || 0, day: dayDoc?.count || 0, hourKey, dayKey };
}

module.exports = { incrementProviderUsage, getProviderUsage };
