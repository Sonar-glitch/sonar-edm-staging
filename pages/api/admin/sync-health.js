import { getServerSession } from 'next-auth/next';
import { authOptions } from '../auth/[...nextauth]';
import { isAdmin as legacyIsAdmin } from '../../../lib/admin';
const { connectToDatabase } = require('../../../lib/mongodb');

export default async function handler(req,res){
  const session = await getServerSession(req,res,authOptions).catch(()=>null);
  if(!session?.user?.email) return res.status(401).json({ error:'Unauthorized' });
  const email = session.user.email.toLowerCase();
  const adminEmails = (process.env.ADMIN_EMAILS||'').split(',').map(s=> s.trim().toLowerCase()).filter(Boolean);
  const ok = adminEmails.length? adminEmails.includes(email) : (await legacyIsAdmin(session));
  if(!ok) return res.status(403).json({ error:'Forbidden' });
  const { db } = await connectToDatabase();
  const since = new Date(Date.now() - 60*60*1000);
  const logs = await db.collection('provider_refresh_logs').find({ createdAt: { $gte: since } }).sort({ createdAt:-1 }).limit(50).toArray().catch(()=>[]);
  const reqs = await db.collection('provider_refresh_requests').find({ requestedAt: { $gte: since } }).sort({ requestedAt:-1 }).limit(50).toArray().catch(()=>[]);
  return res.status(200).json({ ok:true, inlineEnabled: (process.env.ENABLE_INLINE_PROVIDER_REFRESH==='1'), recent:{ requests:reqs, logs } });
}
