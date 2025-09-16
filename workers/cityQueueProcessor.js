const axios = require("axios");
const mongoose = require("mongoose");

// Import the city request queue utilities
const { 
  getPendingCityRequests, 
  markCityAsProcessing, 
  markCityAsCompleted, 
  markCityAsError,
  cleanupOldRequests,
  getQueueStats
} = require("../lib/cityRequestQueue");

// Environment variables
const TICKETMASTER_API_KEY = process.env.TICKETMASTER_API_KEY;
const MONGODB_URI = process.env.MONGODB_URI;
const BASE_URL = "https://app.ticketmaster.com/discovery/v2/events.json";

// Heartbeat utility
async function upsertHeartbeat(payload = {}) {
    try {
        const col = mongoose.connection.db.collection('worker_status');
        await col.updateOne(
            { worker: 'ticketmaster-population' },
            { $set: { 
                worker: 'ticketmaster-population',
                updatedAt: new Date(),
                dbName: process.env.MONGODB_DB || 'sonar',
                pid: process.pid,
                ...payload
            } },
            { upsert: true }
        );
    } catch (e) {
        console.error('⚠️ Heartbeat update failed:', e.message);
    }
}

function classifyErrorMeta(err) {
    const meta = { provider: 'ticketmaster', rateLimited: false };
    if (!err) return { ...meta, errorType: 'unknown' };
    const code = err.code || err?.response?.status;
    if (err.response && err.response.status) {
        if (err.response.status === 429) return { ...meta, errorType: 'rate_limit', rateLimited: true };
        if (err.response.status >= 500) return { ...meta, errorType: 'provider' };
        return { ...meta, errorType: 'provider' };
    }
    const netCodes = new Set(['ECONNABORTED','ENOTFOUND','ETIMEDOUT','EAI_AGAIN','ECONNRESET']);
    if (netCodes.has(code)) return { ...meta, errorType: 'network' };
    return { ...meta, errorType: 'unknown' };
}

// Database connection
async function connectDB() {
    if (!MONGODB_URI) {
        console.error("Error: MONGODB_URI is not defined");
        process.exit(1);
    }
    try {
        await mongoose.connect(MONGODB_URI);
        console.log("✅ MongoDB Connected");
    } catch (err) {
        console.error("❌ MongoDB connection error:", err.message);
        process.exit(1);
    }
}

async function disconnectDB() {
    try {
        await mongoose.disconnect();
        console.log("✅ MongoDB Disconnected");
    } catch (err) {
        console.error("❌ Error disconnecting MongoDB:", err.message);
    }
}

// Event schema for MongoDB
const eventSchema = new mongoose.Schema({
    eventKey: String,
    sourceId: String,
    name: String,
    date: Date,
    startTime: String,
    venue: {
        name: String,
        address: String,
        city: String,
        coordinates: [Number]
    },
    location: {
        type: { type: String, default: 'Point' },
        coordinates: [Number]
    },
    artists: [String],
    artistList: [String],
    genres: [String],
    url: String,
    priceRange: {
        min: Number,
        max: Number
    },
    source: String,
    country: String,
    status: String,
    createdAt: { type: Date, default: Date.now },
    updatedAt: { type: Date, default: Date.now }
});

eventSchema.index({ location: "2dsphere" });
eventSchema.index({ date: 1 });
eventSchema.index({ sourceId: 1 });

const UnifiedEvent = mongoose.model('UnifiedEvent', eventSchema, 'events_unified');

// Main worker function
async function processQueue() {
    console.log("🚀 City Queue Processor Starting...");
    console.log("📅 Timestamp:", new Date().toISOString());
    
    await connectDB();
    
    try {
        await upsertHeartbeat({ status: 'starting' });
        // Clean up old requests
        await cleanupOldRequests();
        const queueStats = await getQueueStats();
        console.log("📊 Queue Statistics:", queueStats);
        
        // Get pending requests
        const pendingRequests = await getPendingCityRequests();
        
        if (pendingRequests.length === 0) {
            console.log("📭 No pending city requests to process");
            await upsertHeartbeat({ status: 'idle', lastLoopDurationMs: 0 });
            return;
        }
        
        console.log(`📋 Processing ${pendingRequests.length} pending city requests:`);
        pendingRequests.forEach((req, index) => {
            console.log(`   ${index + 1}. ${req.city}, ${req.country} (${req.countryCode}) - Priority: ${req.priority}`);
        });
        
        let totalEvents = 0;
        let citiesProcessed = 0;
        
        const loopStart = Date.now();
        for (const cityRequest of pendingRequests) {
            try {
                console.log(`\n🔄 Processing: ${cityRequest.city}, ${cityRequest.country}`);
                
                // Mark as processing
                markCityAsProcessing(cityRequest.city, cityRequest.country);
                await upsertHeartbeat({ status: 'processing', lastCity: cityRequest.city, lastCitySuccess: null });
                
                // Fetch events for the city
                const cityEvents = await fetchEventsForCity(
                    cityRequest.city, 
                    cityRequest.countryCode,
                    cityRequest.latitude,
                    cityRequest.longitude
                );
                
                console.log(`✅ ${cityRequest.city}: ${cityEvents.length} events processed`);
                
                // Mark as completed
                markCityAsCompleted(cityRequest.city, cityRequest.country, cityEvents.length);
                await upsertHeartbeat({ lastCity: cityRequest.city, lastCitySuccess: true, lastCityFinishedAt: new Date() });
                
                totalEvents += cityEvents.length;
                citiesProcessed++;
                
                // Rate limiting between cities
                if (citiesProcessed < pendingRequests.length) {
                    console.log("⏳ Rate limiting delay (5 seconds)...");
                    await new Promise(resolve => setTimeout(resolve, 5000));
                }
                
            } catch (error) {
                console.error(`❌ Failed to process ${cityRequest.city}, ${cityRequest.country}:`, error.message);
                const meta = classifyErrorMeta(error);
                await upsertHeartbeat({ lastLoopError: String(error.message||error), crashed: false });
                markCityAsError(cityRequest.city, cityRequest.country, error.message, meta);
            }
        }
        
        console.log(`\n🎯 QUEUE PROCESSING COMPLETED`);
        console.log(`📊 Total events processed: ${totalEvents}`);
        console.log(`🏙️ Cities processed: ${citiesProcessed}`);
        await upsertHeartbeat({ status: 'completed', lastLoopDurationMs: Date.now() - loopStart });
        
    } catch (error) {
        console.error("🚨 Queue processor failed:", error);
        await upsertHeartbeat({ crashed: true, crashMessage: String(error?.message||error) });
    } finally {
        await disconnectDB();
    }
}

// Fetch events for a specific city
async function fetchEventsForCity(city, countryCode, latitude, longitude) {
    try {
        console.log(`🎫 Fetching Ticketmaster events for ${city}, ${countryCode}...`);
        
        const params = {
            apikey: TICKETMASTER_API_KEY,
            city: city,
            countryCode: countryCode,
            classificationName: 'music',
            size: 200,
            sort: 'date,asc'
        };
        
        const response = await axios.get(BASE_URL, { params, timeout: 30000 });
        
        if (!response.data._embedded?.events) {
            console.log(`📭 No events found for ${city}`);
            return [];
        }
        
        const events = response.data._embedded.events;
        console.log(`📥 Fetched ${events.length} raw events from Ticketmaster`);
        
        // Transform and save events
        const transformedEvents = [];
        
        for (const event of events) {
            try {
                const transformedEvent = transformTicketmasterEvent(event, city, countryCode, latitude, longitude);
                
                // Save to MongoDB
                await UnifiedEvent.findOneAndUpdate(
                    { sourceId: transformedEvent.sourceId },
                    transformedEvent,
                    { upsert: true, new: true }
                );
                
                transformedEvents.push(transformedEvent);
                
            } catch (transformError) {
                console.error(`⚠️ Error transforming event:`, transformError.message);
            }
        }
        
        console.log(`💾 Saved ${transformedEvents.length} events to MongoDB`);
        return transformedEvents;
        
    } catch (error) {
        console.error(`❌ Error fetching events for ${city}:`, error.message);
        throw error;
    }
}

// Transform Ticketmaster event to unified format
function transformTicketmasterEvent(event, city, countryCode, latitude, longitude) {
    const venue = event._embedded?.venues?.[0];
    const attractions = event._embedded?.attractions || [];
    
    // Extract coordinates
    let coordinates = [longitude, latitude]; // Default to city coordinates
    if (venue?.location?.longitude && venue?.location?.latitude) {
        coordinates = [parseFloat(venue.location.longitude), parseFloat(venue.location.latitude)];
    }
    
    // Extract artists
    const artists = attractions.map(attraction => attraction.name).filter(Boolean);
    
    // Extract genres
    const genres = [];
    if (event.classifications) {
        event.classifications.forEach(classification => {
            if (classification.genre?.name) genres.push(classification.genre.name);
            if (classification.subGenre?.name) genres.push(classification.subGenre.name);
        });
    }
    
    // Extract price range
    let priceRange = null;
    if (event.priceRanges && event.priceRanges.length > 0) {
        const price = event.priceRanges[0];
        priceRange = {
            min: price.min || 0,
            max: price.max || 0
        };
    }
    
    // Build deterministic eventKey (fallback-safe)
    const src = 'ticketmaster';
    const srcId = event.id || 'unknown';
    const day = event.dates?.start?.localDate ? new Date(event.dates.start.localDate).toISOString().slice(0,10) : 'unknown-date';
    // Conservative key using source + sourceId + day to avoid cross-source collisions
    const eventKey = `${src}:${srcId}:${day}`;

    return {
        eventKey,
        sourceId: event.id,
        name: event.name,
        date: event.dates?.start?.localDate ? new Date(event.dates.start.localDate) : null,
        startTime: event.dates?.start?.localTime || null,
        venue: {
            name: venue?.name || 'Venue TBA',
            address: venue?.address?.line1 || venue?.city?.name || 'Address TBA',
            city: venue?.city?.name || city,
            coordinates: coordinates
        },
        location: {
            type: 'Point',
            coordinates: coordinates
        },
        artists: artists,
        artistList: artists,
        genres: genres,
        url: event.url || null,
        priceRange: priceRange,
        source: 'ticketmaster',
        country: countryCode,
        status: event.dates?.status?.code || 'onsale',
        createdAt: new Date(),
        updatedAt: new Date()
    };
}

// Run the queue processor
if (require.main === module) {
    processQueue()
        .then(() => {
            console.log("✅ Queue processing completed successfully");
            process.exit(0);
        })
        .catch((error) => {
            console.error("❌ Queue processing failed:", error);
            process.exit(1);
        });
}

module.exports = { processQueue };
