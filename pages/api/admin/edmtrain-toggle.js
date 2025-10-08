import { connectToDatabase } from '../../../lib/mongodb';

// Runtime toggle for EDMTrain ingestion independent of env var.
// GET -> returns { ok, enabled, source: 'db'|'env', envEnabled }
// POST { enabled:boolean } -> persists toggle doc { _id:'edmtrain_settings', enabled, updatedAt }
// The ingestion workers should consult this endpoint (or underlying doc) each cycle with short caching.

export default async function handler(req, res){
  try {
    const { db } = await connectToDatabase();
    const coll = db.collection('meta');
    if (req.method === 'GET'){
      const doc = await coll.findOne({ _id: 'edmtrain_settings' });
      const envEnabled = process.env.EDMTRAIN_ENABLED === 'true';
      if (!doc){
        return res.status(200).json({ ok:true, enabled: envEnabled, source:'env', envEnabled });
      }
      return res.status(200).json({ ok:true, enabled: !!doc.enabled, source:'db', envEnabled, updatedAt: doc.updatedAt });
    }
    if (req.method === 'POST'){
      const { enabled } = req.body||{};
      if (typeof enabled !== 'boolean') return res.status(400).json({ ok:false, error:'enabled(boolean) required' });
      await coll.updateOne({ _id: 'edmtrain_settings' }, { $set: { enabled, updatedAt: new Date() } }, { upsert:true });
      return res.status(200).json({ ok:true, enabled });
    }
    return res.status(405).json({ ok:false, error:'method_not_allowed' });
  } catch (e){
    console.error('edmtrain-toggle error', e);
    return res.status(500).json({ ok:false, error:e.message });
  }
}