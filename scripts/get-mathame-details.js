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
    
    console.log('=== FULL MATHAME EVENT DATA ===');
    const mathame = await events.findOne({sourceUrl: {$regex: '13891774'}});
    
    if (mathame) {
      console.log('Found Mathame event:');
      console.log('ID:', mathame._id);
      console.log('Name:', mathame.name);
      console.log('Artists:', JSON.stringify(mathame.artists, null, 2));
      console.log('Genres:', JSON.stringify(mathame.genres, null, 2));
      console.log('Normalized Genres:', JSON.stringify(mathame.normalizedGenres, null, 2));
      console.log('Source:', mathame.source);
      console.log('Venue:', JSON.stringify(mathame.venue, null, 2));
      console.log('Date:', mathame.date);
      console.log('URL:', mathame.sourceUrl);
      console.log('Music API Data:', JSON.stringify(mathame.musicApiData, null, 2));
      console.log('Sound Profile:', JSON.stringify(mathame.soundProfile, null, 2));
      console.log('Personalized Score:', mathame.personalizedScore);
      console.log('Score Breakdown:', JSON.stringify(mathame.personalizedScoreBreakdown, null, 2));
      console.log('Updated At:', mathame.updatedAt);
    } else {
      console.log('Mathame event not found!');
    }
    
  } finally {
    await client.close();
  }
})().catch(console.error);