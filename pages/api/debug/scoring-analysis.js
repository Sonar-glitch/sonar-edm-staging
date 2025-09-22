// Debug endpoint to analyze scoring for specific events and user preferences
import { connectToDatabase } from '../../../lib/mongodb';
import { computeFallbackScoreDetailed } from '../events/enhanced';

export default async function handler(req, res) {
  if (req.method !== 'GET') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  try {
    const { db } = await connectToDatabase();
    
    // Get a sample of recent events
    const events = await db.collection('events').find({})
      .sort({ _id: -1 })
      .limit(10)
      .toArray();

    if (events.length === 0) {
      return res.status(404).json({ error: 'No events found' });
    }

    // Get user profile to extract preferences
    let userPrefs = {};
    try {
      const userProfile = await db.collection('userProfiles').findOne({
        userId: req.query.userId || 'test-user'
      });
      
      if (userProfile) {
        userPrefs = {
          topArtists: userProfile.topArtists || [],
          preferredGenres: userProfile.preferredGenres || [],
          preferredVenues: userProfile.preferredVenues || [],
          preferredVenueTypes: userProfile.preferredVenueTypes || [],
          venueTypeWeights: userProfile.venueTypeWeights || {},
          recentGenreUps: userProfile.weeklyDeltas?.genres 
            ? Object.keys(userProfile.weeklyDeltas.genres).filter(g => 
                userProfile.weeklyDeltas.genres[g].direction === 'up'
              )
            : [],
          savedEventIds: userProfile.savedEventIds || []
        };
      }
    } catch (e) {
      console.warn('Failed to load user preferences:', e.message);
    }

    // Analyze scoring for each event
    const analysis = events.map(event => {
      const scoreDetails = computeFallbackScoreDetailed(event, userPrefs);
      
      return {
        event: {
          id: event._id,
          name: event.name || event.title,
          artists: event.artists,
          genres: event.genres,
          normalizedGenres: event.normalizedGenres,
          source: event.source || event.provider,
          venue: typeof event.venue === 'object' ? event.venue?.name : event.venue
        },
        scoring: {
          finalScore: scoreDetails.score,
          rawScore: scoreDetails.rawScore,
          hardCap: scoreDetails.hardCap,
          breakdown: scoreDetails.breakdown,
          classification: scoreDetails.classification
        },
        userMatchFactors: {
          genreOverlap: scoreDetails.breakdown.find(([key]) => key === 'pref-genre-overlap')?.[1] || 0,
          artistOverlap: scoreDetails.breakdown.find(([key]) => key === 'artist-overlap')?.[1] || 0,
          recentGenreBoost: scoreDetails.breakdown.find(([key]) => key === 'recency-genre-boost')?.[1] || 0,
          venueBonus: scoreDetails.breakdown.find(([key]) => key.includes('venue'))?.[1] || 0,
          savedEventBoost: scoreDetails.breakdown.find(([key]) => key === 'saved-event')?.[1] || 0
        }
      };
    });

    // Calculate summary statistics
    const scores = analysis.map(a => a.scoring.finalScore);
    const userMatchPoints = analysis.map(a => 
      Object.values(a.userMatchFactors).reduce((sum, val) => sum + Math.abs(val), 0)
    );

    const summary = {
      averageScore: scores.reduce((a, b) => a + b, 0) / scores.length,
      scoreRange: [Math.min(...scores), Math.max(...scores)],
      averageUserMatchPoints: userMatchPoints.reduce((a, b) => a + b, 0) / userMatchPoints.length,
      userMatchRange: [Math.min(...userMatchPoints), Math.max(...userMatchPoints)],
      highScoringEvents: analysis.filter(a => a.scoring.finalScore > 80).length,
      lowUserMatchEvents: analysis.filter(a => 
        Object.values(a.userMatchFactors).reduce((sum, val) => sum + Math.abs(val), 0) < 5
      ).length
    };

    return res.status(200).json({
      userPrefs: {
        hasTopArtists: userPrefs.topArtists?.length > 0,
        topArtistsCount: userPrefs.topArtists?.length || 0,
        hasPreferredGenres: userPrefs.preferredGenres?.length > 0,
        preferredGenresCount: userPrefs.preferredGenres?.length || 0,
        hasRecentGenreUps: userPrefs.recentGenreUps?.length > 0,
        recentGenreUpsCount: userPrefs.recentGenreUps?.length || 0
      },
      analysis,
      summary,
      issues: {
        highScoresWithoutUserMatch: analysis.filter(a => 
          a.scoring.finalScore > 75 && 
          Object.values(a.userMatchFactors).reduce((sum, val) => sum + Math.abs(val), 0) < 10
        ).length,
        baseScoreTooHigh: analysis.filter(a => 
          a.scoring.breakdown.find(([key]) => key === 'base')?.[1] >= 35
        ).length,
        genericMusicBoosts: analysis.filter(a => 
          (a.scoring.breakdown.find(([key]) => key === 'music-signal')?.[1] || 0) >= 20
        ).length
      }
    });

  } catch (error) {
    console.error('Scoring analysis error:', error);
    return res.status(500).json({ 
      error: 'Failed to analyze scoring',
      details: error.message 
    });
  }
}