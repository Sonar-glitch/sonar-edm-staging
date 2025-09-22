#!/usr/bin/env node

const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });

const { MongoClient } = require('mongodb');
const { computeFallbackScoreDetailed } = require('../pages/api/events/enhanced');

const MONGODB_URI = process.env.MONGODB_URI;
const DB_NAME = process.env.MONGODB_DB || 'sonar';

(async () => {
  const client = new MongoClient(MONGODB_URI, { useNewUrlParser: true, useUnifiedTopology: true });
  try {
    await client.connect();
    const db = client.db(DB_NAME);
    const events = db.collection('events_unified');
    
    // Get the specific Holy Priest and Mathame events
    const holyPriest = await events.findOne({name: 'HOLY PRIEST', 'venue.name': 'DPRTMNT'});
    const mathame = await events.findOne({sourceUrl: {$regex: '13891774'}});
    
    console.log('=== TESTING SCORING FOR HOLY PRIEST ===');
    if (holyPriest) {
      console.log('Event data:');
      console.log('- Name:', holyPriest.name);
      console.log('- Artists:', holyPriest.artists?.map(a => a.name || a));
      console.log('- Genres:', holyPriest.genres);
      console.log('- Normalized Genres:', holyPriest.normalizedGenres);
      console.log('- Source:', holyPriest.source);
      console.log('- Has Audio Profile:', !!(holyPriest.musicApiData?.audioProfile || holyPriest.soundProfile));
      
      // Test scoring with mock user preferences
      const mockUserPrefs = {
        topArtists: [
          { name: 'holy priest', id: 'holy-priest' },
          { name: 'lane 8', id: 'lane8' },
          { name: 'marsh', id: 'marsh' }
        ],
        preferredGenres: ['edm', 'house', 'techno', 'melodic techno', 'progressive house'],
        preferredVenues: ['dprtmnt', 'rebel'],
        preferredVenueTypes: ['club'],
        venueTypeWeights: { club: 0.8 },
        recentGenreUps: ['edm', 'house'],
        savedEventIds: []
      };
      
      const scoring = computeFallbackScoreDetailed(holyPriest, mockUserPrefs);
      console.log('\\nComputed scoring:');
      console.log('- Final Score:', scoring.score);
      console.log('- Raw Score:', scoring.rawScore);
      console.log('- Hard Cap:', scoring.hardCap);
      console.log('- Breakdown:');
      scoring.breakdown.forEach(([key, value]) => {
        console.log(`  ${key}: ${value > 0 ? '+' : ''}${value}`);
      });
      console.log('- Classification:', scoring.classification);
    }
    
    console.log('\\n=== TESTING SCORING FOR MATHAME ===');
    if (mathame) {
      console.log('Event data:');
      console.log('- Name:', mathame.name);
      console.log('- Artists:', mathame.artists?.map(a => a.name || a));
      console.log('- Genres:', mathame.genres);
      console.log('- Normalized Genres:', mathame.normalizedGenres);
      console.log('- Source:', mathame.source);
      console.log('- Has Audio Profile:', !!(mathame.musicApiData?.audioProfile || mathame.soundProfile));
      
      const mockUserPrefs = {
        topArtists: [
          { name: 'mathame', id: 'mathame' },
          { name: 'lane 8', id: 'lane8' },
          { name: 'marsh', id: 'marsh' }
        ],
        preferredGenres: ['melodic techno', 'melodic house', 'techno', 'progressive house'],
        preferredVenues: ['dprtmnt'],
        preferredVenueTypes: ['club'],
        venueTypeWeights: { club: 0.8 },
        recentGenreUps: ['melodic techno', 'melodic house'],
        savedEventIds: []
      };
      
      const scoring = computeFallbackScoreDetailed(mathame, mockUserPrefs);
      console.log('\\nComputed scoring:');
      console.log('- Final Score:', scoring.score);
      console.log('- Raw Score:', scoring.rawScore);
      console.log('- Hard Cap:', scoring.hardCap);
      console.log('- Breakdown:');
      scoring.breakdown.forEach(([key, value]) => {
        console.log(`  ${key}: ${value > 0 ? '+' : ''}${value}`);
      });
      console.log('- Classification:', scoring.classification);
    }
    
    // Check if the enhanced API would update these scores
    console.log('\\n=== WHY SCORES ARE NOT UPDATING IN DB ===');
    console.log('1. The enhanced API only computes scores during live requests');
    console.log('2. Events in the DB keep their original scores unless refreshed');
    console.log('3. The dashboard calls the enhanced API which should apply new scoring');
    console.log('4. Score breakdown should show in the "Why?" popover we just added');
    
  } finally {
    await client.close();
  }
})().catch(console.error);