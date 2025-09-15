import { getServerSession } from 'next-auth/next';
import { authOptions } from '../auth/[...nextauth]';
import { isAdmin } from '../../../lib/admin';
import { connectToDatabase as sharedConnect } from '../../../lib/mongodb';

const DB_NAME = process.env.MONGODB_DB || 'sonar';
const MONGO_URI = process.env.MONGODB_URI || '';
function getMongoHost(uri) {
  try {
    // Remove credentials if present
    const noCreds = uri.replace(/:\/\/[^@]*@/, '://');
    const afterProto = noCreds.split('://')[1] || '';
    // mongodb+srv: host comes before '/'
    const hostPart = afterProto.split('/')[0];
    return hostPart || null;
  } catch {
    return null;
  }
}
const HEARTBEAT_COLLECTION = 'worker_status';

function deriveFreshness(ageMs) {
  if (ageMs == null) return 'unknown';
  if (ageMs < 5 * 60 * 1000) return 'fresh'; // <5m
  if (ageMs < 15 * 60 * 1000) return 'stale'; // 5-15m
  return 'dead'; // >15m
}

export default async function handler(req, res) {
  try {
    const session = await getServerSession(req, res, authOptions);
    if (!(await isAdmin(session))) return res.status(403).json({ error: 'Forbidden' });

    const { client } = await sharedConnect();
    const db = client.db(DB_NAME);
    const col = db.collection(HEARTBEAT_COLLECTION);
    const hb = await col.findOne({ worker: 'ticketmaster-population' });

    if (!hb) {
      return res.status(200).json({ ok: true, found: false, freshness: 'dead' });
    }

    const now = Date.now();
    const updatedAt = hb.updatedAt ? new Date(hb.updatedAt).getTime() : null;
    const ageMs = updatedAt ? now - updatedAt : null;

    const lastCityFinishedAt = hb.lastCityFinishedAt ? new Date(hb.lastCityFinishedAt).getTime() : null;
    const lastCityAgeMs = lastCityFinishedAt ? now - lastCityFinishedAt : null;

    return res.status(200).json({
      ok: true,
      found: true,
      worker: hb.worker,
      dbName: hb.dbName || null,
      apiDbName: DB_NAME,
      mongoHost: getMongoHost(MONGO_URI),
      updatedAt: hb.updatedAt,
      ageMs,
      freshness: deriveFreshness(ageMs),
      lastCity: hb.lastCity || null,
      lastCitySuccess: hb.lastCitySuccess || false,
      lastCityFinishedAt: hb.lastCityFinishedAt || null,
      lastCityAgeMs,
      loopSleepMs: hb.loopSleepMs,
      rateLimitDelayMs: hb.rateLimitDelayMs,
      maxPagesPerCity: hb.maxPagesPerCity,
      edmOnly: hb.edmOnly,
      daysAhead: hb.daysAhead,
      requeueStuckMinutes: hb.requeueStuckMinutes,
      continuous: hb.continuous,
      mode: hb.mode || null,
      lastLoopDurationMs: hb.lastLoopDurationMs || null,
      lastLoopError: hb.lastLoopError || null,
      crashed: !!hb.crashed,
      crashMessage: hb.crashMessage || null,
      pid: hb.pid || null,
      generatedAt: new Date().toISOString()
    });
  } catch (e) {
    return res.status(500).json({ ok: false, error: e.message });
  }
}
