import { connectToDatabase } from '../../../lib/mongodb';

// Lightweight provider connectivity probe (cached via mongo doc for a short window if desired later)
export default async function handler(req,res){
  if(req.method!=='GET') return res.status(405).json({error:'Method not allowed'});
  const started=Date.now();
  const result={ ok:true, generatedAt:new Date().toISOString(), providers:{} };
  // EDMtrain probe: perform a cheap locations fetch (HEAD style fallback to GET with ?limit=1 semantics not supported so short-timeout GET)
  try {
    const apiKey=process.env.EDMTRAIN_API_KEY;
    if(!apiKey){ result.providers.edmtrain={ ok:false, error:'missing_api_key' }; }
    else {
      const fetch=await import('node-fetch');
      const url=(process.env.EDMTRAIN_API_LOCATIONS||'https://edmtrain.com/api/locations')+`?client=${encodeURIComponent(apiKey)}`;
      const t0=Date.now();
      const resp=await fetch.default(url,{method:'GET',timeout:5000});
      result.providers.edmtrain={ ok:resp.ok, status:resp.status, latencyMs:Date.now()-t0 };
    }
  } catch(e){ result.providers.edmtrain={ ok:false, error:e.message }; }
  // Ticketmaster probe: skip live HTTP to avoid rate; just report key presence
  result.providers.ticketmaster={ ok:!!process.env.TICKETMASTER_API_KEY, apiKeyPresent:!!process.env.TICKETMASTER_API_KEY };
  result.elapsedMs=Date.now()-started;
  return res.status(200).json(result);
}
