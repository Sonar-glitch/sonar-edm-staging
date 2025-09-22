#!/usr/bin/env node

const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });

const { MongoClient } = require('mongodb');

const MONGODB_URI = process.env.MONGODB_URI;
const DB_NAME = process.env.MONGODB_DB || 'sonar';

if (!MONGODB_URI) {
  console.error('Missing MONGODB_URI in environment.');
  process.exit(1);
}

(async () => {
  const client = new MongoClient(MONGODB_URI, { useNewUrlParser: true, useUnifiedTopology: true });
  try {
    await client.connect();
    const db = client.db(DB_NAME);
    const events = db.collection('events_unified');
    
    console.log('=== SEARCHING FOR HOLY PRIEST ===');
    const holyPriest = await events.find({name: {$regex: 'holy priest', $options: 'i'}}).toArray();
    console.log(`Found ${holyPriest.length} Holy Priest events`);
    
    if (holyPriest.length > 0) {
      holyPriest.forEach((event, index) => {
        console.log(`\n--- Holy Priest Event ${index + 1} ---`);
        console.log('Event:', event.name);
        console.log('Artists:', event.artists?.map(a => a.name || a).join(', ') || 'None');
        console.log('Genres:', event.genres?.join(', ') || 'None');
        console.log('Normalized Genres:', event.normalizedGenres?.join(', ') || 'None');
        console.log('Source:', event.source);
        console.log('Venue:', typeof event.venue === 'object' ? event.venue?.name : event.venue);
        console.log('Date:', event.date || event.startUtc || event.startLocal);
        console.log('Has Audio Profile:', !!(event.musicApiData?.audioProfile || event.soundProfile));
        if (event.musicApiData?.audioProfile) {
          console.log('Audio Profile Keys:', Object.keys(event.musicApiData.audioProfile));
        }
        if (event.soundProfile) {
          console.log('Sound Profile Keys:', Object.keys(event.soundProfile));
        }
        console.log('Personalized Score:', event.personalizedScore);
        console.log('Score Breakdown:', event.personalizedScoreBreakdown);
      });
    }
    
    console.log('\n=== SEARCHING FOR MATHAME ===');
    const mathame = await events.find({
      $or: [
        {name: {$regex: 'mathame', $options: 'i'}},
        {'artists.name': {$regex: 'mathame', $options: 'i'}},
        {artists: {$regex: 'mathame', $options: 'i'}}
      ]
    }).toArray();
    console.log(`Found ${mathame.length} Mathame events`);
    
    if (mathame.length > 0) {
      mathame.forEach((event, index) => {
        console.log(`\n--- Mathame Event ${index + 1} ---`);
        console.log('Event:', event.name);
        console.log('Artists:', event.artists?.map(a => a.name || a).join(', ') || 'None');
        console.log('Genres:', event.genres?.join(', ') || 'None');
        console.log('Normalized Genres:', event.normalizedGenres?.join(', ') || 'None');
        console.log('Source:', event.source);
        console.log('Venue:', typeof event.venue === 'object' ? event.venue?.name : event.venue);
        console.log('Date:', event.date || event.startUtc || event.startLocal);
        console.log('URL:', event.sourceUrl || event.url || event.ticketUrl);
        console.log('Has Audio Profile:', !!(event.musicApiData?.audioProfile || event.soundProfile));
        console.log('Personalized Score:', event.personalizedScore);
      });
    }
    
    // Search specifically for the TicketWeb URL
    console.log('\n=== SEARCHING FOR TICKETWEB MATHAME (Event ID 13891774) ===');
    const ticketwebMathame = await events.find({
      $or: [
        {sourceUrl: {$regex: '13891774'}},
        {url: {$regex: '13891774'}},
        {ticketUrl: {$regex: '13891774'}},
        {externalId: '13891774'},
        {ticketwebId: '13891774'}
      ]
    }).toArray();
    
    console.log(`Found ${ticketwebMathame.length} events with TicketWeb ID 13891774`);
    
    if (ticketwebMathame.length > 0) {
      ticketwebMathame.forEach((event, index) => {
        console.log(`\n--- TicketWeb Event ${index + 1} ---`);
        console.log('Event:', event.name);
        console.log('URL:', event.sourceUrl || event.url || event.ticketUrl);
        console.log('Artists:', event.artists?.map(a => a.name || a).join(', ') || 'None');
        console.log('Genres:', event.genres?.join(', ') || 'None');
        console.log('Normalized Genres:', event.normalizedGenres?.join(', ') || 'None');
        console.log('Source:', event.source);
        console.log('Date:', event.date || event.startUtc || event.startLocal);
      });
    }
    
    // Also check recent events from TicketWeb source
    console.log('\n=== RECENT TICKETWEB EVENTS ===');
    const recentTicketweb = await events.find({
      source: {$regex: 'ticketweb', $options: 'i'}
    }).sort({_id: -1}).limit(10).toArray();
    
    console.log(`Found ${recentTicketweb.length} recent TicketWeb events`);
    recentTicketweb.forEach((event, index) => {
      console.log(`${index + 1}. ${event.name} - ${event.date || event.startUtc} - ${event.source}`);
    });
    
  } finally {
    await client.close();
  }
})().catch(console.error);