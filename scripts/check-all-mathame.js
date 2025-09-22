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
    
    console.log('=== ALL MATHAME EVENTS ===');
    const mathameEvents = await events.find({
      $or: [
        {name: {$regex: 'mathame', $options: 'i'}},
        {'artists.name': {$regex: 'mathame', $options: 'i'}},
        {artists: {$regex: 'mathame', $options: 'i'}}
      ]
    }).toArray();
    
    console.log(`Found ${mathameEvents.length} Mathame events total`);
    
    mathameEvents.forEach((event, index) => {
      console.log(`\\n--- Mathame Event ${index + 1} ---`);
      console.log('Name:', event.name);
      console.log('Artists:', event.artists);
      console.log('Genres:', event.genres);
      console.log('Normalized Genres:', event.normalizedGenres);
      console.log('Source:', event.source);
      console.log('Venue:', typeof event.venue === 'object' ? event.venue?.name : event.venue);
      console.log('Date:', event.date || event.startUtc || event.startLocal);
      console.log('URL:', event.sourceUrl || event.url || event.ticketUrl);
      console.log('Has Audio Profile:', !!(event.musicApiData?.audioProfile || event.soundProfile));
      console.log('Personalized Score:', event.personalizedScore);
      console.log('Updated:', event.updatedAt);
      
      // Look for the specific URL pattern
      const url = event.sourceUrl || event.url || event.ticketUrl || '';
      if (url.includes('13891774')) {
        console.log('*** THIS IS THE TICKETWEB MATHAME EVENT! ***');
        console.log('Full event data:', JSON.stringify(event, null, 2));
      }
    });
    
  } finally {
    await client.close();
  }
})().catch(console.error);