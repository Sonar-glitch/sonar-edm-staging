// /pages/api/admin/provider-usage.js
// Returns current hour/day usage counts for external providers (currently edmtrain) using providerUsage util.
// Optional query: ?provider=edmtrain (default)
import { getServerSession } from 'next-auth/next';
import { authOptions } from '../auth/[...nextauth]';
// Correct relative import (project root -> utils/providerUsage.js)
import { getProviderUsage } from '../../../utils/providerUsage';

export default async function handler(req,res){
  try {
    const session = await getServerSession(req,res,authOptions);
    if(!session?.user) return res.status(401).json({ error:'Unauthorized'});
    const provider = (req.query.provider || 'edmtrain').toString().toLowerCase();
    const usage = await getProviderUsage(provider);
    return res.status(200).json({ ok:true, provider, usage });
  } catch(e){
    console.error('provider-usage api error', e);
    return res.status(500).json({ error:'Internal error', message:e.message });
  }
}
