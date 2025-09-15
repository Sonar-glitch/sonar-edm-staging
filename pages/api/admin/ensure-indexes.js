import { getServerSession } from 'next-auth/next';
import { authOptions } from '../auth/[...nextauth]';
import { isAdmin } from '../../../lib/admin';
import { connectToDatabase as sharedConnect } from '../../../lib/mongodb';

const DB_NAME = process.env.MONGODB_DB || 'sonar';

export default async function handler(req, res) {
  try {
    const session = await getServerSession(req, res, authOptions);
    if (!(await isAdmin(session))) return res.status(403).json({ ok: false, error: 'Forbidden' });
    const { client } = await sharedConnect();
    const db = client.db(DB_NAME);

    const results = [];
    const eu = db.collection('events_unified');
    const cr = db.collection('cityRequests');

    // Helper to try to create index and capture errors
    async function tryIndex(col, spec, opts) {
      try {
        const name = await col.createIndex(spec, opts);
        results.push({ collection: col.collectionName, name, created: true });
      } catch (e) {
        results.push({ collection: col.collectionName, spec, error: e.message });
      }
    }

    // Unique on (source, sourceId) when both exist
    await tryIndex(eu, { source: 1, sourceId: 1 }, { unique: true, name: 'uniq_source_sourceId', partialFilterExpression: { source: { $exists: true }, sourceId: { $exists: true } } });
    // Unique on eventKey when present
    await tryIndex(eu, { eventKey: 1 }, { unique: true, name: 'uniq_eventKey_present', partialFilterExpression: { eventKey: { $exists: true } } });
    // Useful queries
    await tryIndex(eu, { startUtc: 1 });
    await tryIndex(eu, { date: 1 });
    await tryIndex(eu, { 'artists.name': 1 });
    await tryIndex(eu, { source: 1, startUtc: -1 });

    // City queue indexes
    await tryIndex(cr, { status: 1, priority: -1, updatedAt: -1 }, { name: 'status_priority_updatedAt' });
    await tryIndex(cr, { city: 1, country: 1 }, { unique: true, name: 'uniq_city_country' });

    return res.json({ ok: true, results });
  } catch (e) {
    return res.status(500).json({ ok: false, error: e.message });
  }
}
