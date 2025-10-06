import { getServerSession } from 'next-auth/next';
import { authOptions } from '../auth/[...nextauth]';
import { isAdmin } from '../../../lib/admin';

export default async function handler(req, res){
  try {
    const session = await getServerSession(req, res, authOptions);
    if (!(await isAdmin(session))) return res.status(403).json({ ok:false, error:'Forbidden' });
    let usage = null; let enabled = process.env.EDMTRAIN_ENABLED === 'true';
    try {
      const client = require('../../../utils/edmtrainClient');
      if (client.getUsage) usage = client.getUsage();
    } catch(e){
      return res.status(200).json({ ok:true, enabled, error:'client_load_failed', detail:e.message });
    }
    return res.status(200).json({ ok:true, enabled, usage });
  } catch(e){
    return res.status(500).json({ ok:false, error:e.message });
  }
}
