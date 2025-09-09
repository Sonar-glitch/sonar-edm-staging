// /api/qa/taste-metrics
// Provides aggregate metrics about taste scoring & integrity to detect systemic issues
import { connectToDatabase } from '../../../lib/mongodb';

export default async function handler(req, res){
  try {
    const { db } = await connectToDatabase();
    // Sample recent userProfiles with canonicalTasteCached or tasteProfile
    const profiles = await db.collection('userProfiles')
      .find({}, { projection: { canonicalTasteCached:1, tasteProfile:1, email:1 } })
      .limit(500)
      .toArray();

    let complete = 0, total = profiles.length, seeded = 0;
    profiles.forEach(p => {
      const snap = p.canonicalTasteCached || {}; 
      if (snap.integrity?.complete) complete++; 
      if (snap.integrity?.seededAudio) seeded++;
    });

    // Inspect recent events for generic umbrella leakage
    const events = await db.collection('events_unified')
      .find({ date: { $gte: new Date() } }, { projection: { classification:1, scoreBreakdown:1, personalizedScore:1 } })
      .limit(500)
      .toArray();

    let genericHigh = 0, genericTotal = 0, soundDominant = 0;
    events.forEach(e => {
      const cls = e.classification || {};
      const bd = e.scoreBreakdown || [];
      if (cls.genericEdmOnly) {
        genericTotal++;
        if ((e.personalizedScore||0) >= 70) genericHigh++;
      }
      const tasteGenres = (bd.find(b=>b[0]==='taste-genres')||[null,0])[1];
      const tasteSound = (bd.find(b=>b[0]==='taste-sound')||[null,0])[1];
      if (tasteGenres < 5 && tasteSound > 30) soundDominant++;
    });

    return res.status(200).json({
      profileCompletenessRate: total? (complete/total):0,
      seededAudioRate: total? (seeded/total):0,
      pctGenericUmbrellaHigh: genericTotal? (genericHigh/genericTotal):0,
      pctSoundDominantLowGenre: events.length? (soundDominant/events.length):0,
      totals: { profiles: total, events: events.length, genericUmbrella: genericTotal }
    });
  } catch(err){
    return res.status(500).json({ error: err.message });
  }
}
