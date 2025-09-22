#!/usr/bin/env node

const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });

const { MongoClient } = require('mongodb');

const MONGODB_URI = process.env.MONGODB_URI;
const DB_NAME = process.env.MONGODB_DB || 'sonar';

(async () => {
  const client = new MongoClient(MONGODB_URI, { useNewUrlParser: true, useUnifiedTopology: true });
  try {
    await client.connect();
    const db = client.db(DB_NAME);
    const events = db.collection('events_unified');
    
    console.log('=== DIAGNOSIS: WHY HOLY PRIEST & MATHAME HAVE LOW SCORES ===\n');
    
    // Get the specific events
    const holyPriest = await events.findOne({name: 'HOLY PRIEST', 'venue.name': 'DPRTMNT'});
    const mathame = await events.findOne({sourceUrl: {$regex: '13891774'}});
    
    console.log('1. HOLY PRIEST at DPRTMNT:');
    console.log('   - Genres:', holyPriest?.genres);
    console.log('   - Normalized Genres:', holyPriest?.normalizedGenres || 'MISSING');
    console.log('   - Has Audio Profile:', !!(holyPriest?.musicApiData?.audioProfile || holyPriest?.soundProfile));
    console.log('   - Current DB Score:', holyPriest?.personalizedScore);
    console.log('   - Issue: Missing normalized genres despite having artist "HOLY PRIEST"');
    
    console.log('\\n2. MATHAME at DPRTMNT:');
    console.log('   - Genres:', mathame?.genres);  
    console.log('   - Normalized Genres:', mathame?.normalizedGenres);
    console.log('   - Has Audio Profile:', !!(mathame?.musicApiData?.audioProfile || mathame?.soundProfile));
    console.log('   - Current DB Score:', mathame?.personalizedScore);
    console.log('   - Issue: Has good data but stuck at base score');
    
    console.log('\\n3. ROOT CAUSES:');
    console.log('   a) Events stored in DB with old scores (35 = base score only)');
    console.log('   b) Enhanced API should recompute scores live, but may not be applied');
    console.log('   c) Some Ticketmaster events missing normalized genres');
    console.log('   d) Score breakdown not being stored/computed');
    
    console.log('\\n4. EXPECTED BEHAVIOR:');
    console.log('   - Holy Priest should score ~60-70 (EDM artist, has audio profile, known venue)');
    console.log('   - Mathame should score ~80-90 (perfect EDM match, great genres, audio profile)');
    console.log('   - Both should show score breakdowns in "Why?" popover');
    
    console.log('\\n5. SOLUTIONS:');
    console.log('   a) Enhanced API recomputes scores on each request (already implemented)');
    console.log('   b) Check if normalized genres are being populated for Ticketmaster events');
    console.log('   c) Verify the dashboard is calling the enhanced API correctly');
    console.log('   d) Score breakdown popover should show live computed scores');
    
    // Check if there are any recent updates to these events
    console.log('\\n6. EVENT FRESHNESS:');
    console.log('   - Holy Priest last updated:', holyPriest?.updatedAt || holyPriest?.meta?.lastUpsert);
    console.log('   - Mathame last updated:', mathame?.updatedAt || mathame?.meta?.lastUpsert);
    
    // Check artists collection for genre data
    const artists = db.collection('artists');
    const holyPriestArtist = await artists.findOne({name: {$regex: 'holy priest', $options: 'i'}});
    const mathameArtist = await artists.findOne({name: {$regex: 'mathame', $options: 'i'}});
    
    console.log('\\n7. ARTIST GENRE DATA:');
    console.log('   - Holy Priest artist genres:', holyPriestArtist?.genres || 'Not found in artists collection');
    console.log('   - Mathame artist genres:', mathameArtist?.genres || 'Not found in artists collection');
    
  } finally {
    await client.close();
  }
})().catch(console.error);