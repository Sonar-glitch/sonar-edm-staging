import { getServerSession } from 'next-auth/next';
import { authOptions } from '../auth/[...nextauth]';
import { isAdmin } from '../../../lib/admin';

export default async function handler(req,res){
  try {
    const session = await getServerSession(req,res,authOptions);
    if(!(await isAdmin(session))) return res.status(403).json({ ok:false, error:'Forbidden' });
    const limit = Math.min(500, Number(req.query.limit)||100);
    let logs=[]; let usage=null;
    try {
      const client = require('../../../utils/edmtrainClient');
      if(client.getRecentLogs) logs = client.getRecentLogs(limit);
      if(client.getUsage) usage = client.getUsage();
    } catch(e){
      return res.status(200).json({ ok:true, error:'client_load_failed', detail:e.message });
    }
    return res.status(200).json({ ok:true, logs, usageMeta: usage? { minute:usage.minute, hourly:usage.hourly, daily:usage.daily } : null });
  } catch(e){
    return res.status(500).json({ ok:false, error:e.message });
  }
}
