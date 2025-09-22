const { MongoClient } = require('mongodb');
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });

const uri = process.env.MONGODB_URI;
const dbName = process.env.MONGODB_DB || 'sonar';

(async () => {
  const client = new MongoClient(uri);
  try {
    await client.connect();
    const db = client.db(dbName);
    const events = db.collection('events_unified');
    
    console.log('=== SEARCHING FOR HOLY PRIEST ===');
    const holyPriest = await events.find({name: {$regex: 'holy priest', $options: 'i'}}).limit(3).toArray();
    holyPriest.forEach(event => {
      console.log('Event:', event.name);
      console.log('Artists:', event.artists?.map(a => a.name || a).join(', ') || 'None');
      console.log('Genres:', event.genres?.join(', ') || 'None');
      console.log('Normalized Genres:', event.normalizedGenres?.join(', ') || 'None');
      console.log('Source:', event.source);
      console.log('Venue:', typeof event.venue === 'object' ? event.venue?.name : event.venue);
      console.log('Date:', event.date || event.startUtc || event.startLocal);
      console.log('Has Audio Profile:', !!(event.musicApiData?.audioProfile || event.soundProfile));
      console.log('Audio Profile Keys:', Object.keys(event.musicApiData?.audioProfile || event.soundProfile || {}));
      console.log('Personalized Score:', event.personalizedScore);
      console.log('---');
    });
    
    console.log('=== SEARCHING FOR MATHAME ===');
    const mathame = await events.find({name: {$regex: 'mathame', $options: 'i'}}).limit(3).toArray();
    mathame.forEach(event => {
      console.log('Event:', event.name);
      console.log('Artists:', event.artists?.map(a => a.name || a).join(', ') || 'None');
      console.log('Genres:', event.genres?.join(', ') || 'None');
      console.log('Normalized Genres:', event.normalizedGenres?.join(', ') || 'None');
      console.log('Source:', event.source);
      console.log('Venue:', typeof event.venue === 'object' ? event.venue?.name : event.venue);
      console.log('Date:', event.date || event.startUtc || event.startLocal);
      console.log('Has Audio Profile:', !!(event.musicApiData?.audioProfile || event.soundProfile));
      console.log('Audio Profile Keys:', Object.keys(event.musicApiData?.audioProfile || event.soundProfile || {}));
      console.log('Personalized Score:', event.personalizedScore);
      console.log('---');
    });
    
    // Also search for events from the specific URL provided
    console.log('=== SEARCHING FOR TICKETWEB MATHAME EVENT ===');
    const ticketwebEvents = await events.find({
      $or: [
        {sourceUrl: {$regex: '13891774', $options: 'i'}},
        {url: {$regex: '13891774', $options: 'i'}},
        {ticketUrl: {$regex: '13891774', $options: 'i'}},
        {$and: [{source: {$regex: 'ticketweb', $options: 'i'}}, {name: {$regex: 'mathame', $options: 'i'}}]}
      ]
    }).limit(5).toArray();
    
    if (ticketwebEvents.length > 0) {
      ticketwebEvents.forEach(event => {
        console.log('Event:', event.name);
        console.log('URL:', event.sourceUrl || event.url || event.ticketUrl);
        console.log('Artists:', event.artists?.map(a => a.name || a).join(', ') || 'None');
        console.log('Genres:', event.genres?.join(', ') || 'None');
        console.log('Normalized Genres:', event.normalizedGenres?.join(', ') || 'None');
        console.log('Source:', event.source);
        console.log('Date:', event.date || event.startUtc || event.startLocal);
        console.log('---');
      });
    } else {
      console.log('No Mathame events found from ticketweb or with that URL ID');
    }
    
    // Search for any events in Toronto today
    console.log('=== RECENT EVENTS IN TORONTO ===');
    const today = new Date();
    const weekFromNow = new Date(today.getTime() + 7 * 24 * 60 * 60 * 1000);
    
    const recentToronto = await events.find({
      $or: [
        {'venue.city': {$regex: 'toronto', $options: 'i'}},
        {city: {$regex: 'toronto', $options: 'i'}}
      ],
      $or: [
        {date: {$gte: today, $lte: weekFromNow}},
        {startUtc: {$gte: today, $lte: weekFromNow}},
        {startLocal: {$gte: today, $lte: weekFromNow}}
      ]
    }).limit(5).toArray();
    
    console.log(`Found ${recentToronto.length} events in Toronto this week`);
    recentToronto.forEach(event => {
      console.log('Event:', event.name);
      console.log('Date:', event.date || event.startUtc || event.startLocal);
      console.log('Venue:', typeof event.venue === 'object' ? event.venue?.name : event.venue);
      console.log('Has NG:', !!event.normalizedGenres?.length);
      console.log('Has AP:', !!(event.musicApiData?.audioProfile || event.soundProfile));
      console.log('---');
    });
    
  } finally {
    await client.close();
  }
})().catch(console.error);