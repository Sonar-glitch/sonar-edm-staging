import React, { useState } from 'react';
import styles from '@/styles/EnhancedEventCard.module.css';
import MatchPercentage from './MatchPercentage';
import { FaCalendarAlt, FaMapMarkerAlt, FaMusic } from 'react-icons/fa';
import ScoreBreakdownPopover from './ScoreBreakdownPopover';

// Helper function to format price safely (supports number | string | {min,max,currency})
const formatPrice = (price) => {
  if (!price) return null;

  // Currency formatter (defaults to USD, no cents for ranges)
  const fmt = (amount, currency = 'USD') => {
    try {
      return new Intl.NumberFormat('en-US', {
        style: 'currency',
        currency,
        maximumFractionDigits: 0
      }).format(amount);
    } catch {
      // Fallback safe formatting
      return `$${amount}`;
    }
  };

  // If it's already a number, format it as USD
  if (typeof price === 'number') return fmt(price, 'USD');
  
  // If it's a string, return it
  if (typeof price === 'string') return price;
  
  // If it's an object with min/max/currency (e.g., priceRange)
  if (typeof price === 'object' && price.min !== undefined) {
    const { min = 0, max = 0, currency = 'USD' } = price;
    if (min === 0 && max === 0) return 'Free';
    if (min === max) return fmt(min, currency);
    return `${fmt(min, currency)} - ${fmt(max, currency)}`;
  }
  
  return null;
};

export default function EnhancedEventCard({ event }) {
  const [showFullLineup, setShowFullLineup] = useState(false);
  // Use provided scores, normalize to 0-100 if given in 0-1 range, clamp, and round to 1-decimal
  // Prefer backend-provided vibeMatch if available; else use personalizedScore
  const base = Number.isFinite(event?.vibeMatch)
    ? event.vibeMatch
    : (Number.isFinite(event?.personalizedScore)
      ? event.personalizedScore
      : (Number.isFinite(event?.matchScore) ? event.matchScore : 0));
  const normalized = base <= 1 && base >= 0 ? base * 100 : base; // handle 0-1 inputs
  const effectiveMatch = Number(Math.max(0, Math.min(100, Math.round(normalized * 10) / 10)));
  const matchLabel = Number.isFinite(event?.vibeMatch)
    ? '3D Vibe Match (energy • danceability • valence)'
    : 'Match Score';
  // Format date to display as "Thu, May 1"
  const formatDate = (dateString) => {
    if (!dateString) return '';
    const date = new Date(dateString);
    const options = { weekday: 'short', month: 'short', day: 'numeric' };
    return date.toLocaleDateString('en-US', options);
  };

  // Extract venue type from event data
  const getVenueType = () => {
    const venueTypes = {
      'club': 'Club',
      'warehouse': 'Warehouse',
      'bar': 'Bar',
      'festival': 'Festival',
      'venue': 'Venue'
    };
    
    // Try to determine venue type from venue name or type property
    const venueName = typeof event.venue === 'object' ? (event.venue?.name || '') : (event.venue || '');
    const venueLower = venueName.toLowerCase();
    
    for (const [key, value] of Object.entries(venueTypes)) {
      if (venueLower.includes(key)) {
        return value;
      }
    }
    
    // Default to "Venue" if no match
    return event.venueType || 'Venue';
  };

  // Format artists with match percentages and headliner flag
  const formatArtists = () => {
    if (!event.artists || !Array.isArray(event.artists) || event.artists.length === 0) {
      // If no artists array, try to extract from name or use default
      return [{ name: (event.name || '').split(' - ')[0] || 'TBA', matchScore: Math.round((effectiveMatch || 0) * 0.9), headliner: true }];
    }
    // Map all artists with match scores
    return event.artists.map(artist => {
      const name = typeof artist === 'string' ? artist : (artist?.name || 'Artist');
      const aScore = typeof artist === 'object' && Number.isFinite(artist.matchScore)
        ? Math.round(artist.matchScore)
        : Math.round((effectiveMatch || 0) * 0.9);
      const headliner = !!(artist && typeof artist === 'object' && artist.headliner);
      return { name, matchScore: aScore, headliner };
    });
  };

  // Get formatted date
  const formattedDate = formatDate(event.date);
  
  // Get venue type
  const venueType = getVenueType();
  
  // Get artists
  const artists = formatArtists();
  const visibleArtists = showFullLineup ? artists : artists.slice(0, 3);
  
  // Get primary genre
  const primaryGenre = Array.isArray(event.genres) && event.genres.length > 0 
    ? String(event.genres[0]) 
    : 'Electronic';

  // City label
  const city = (typeof event.venue === 'object' ? event.venue?.city : event.city) || '';
  // Price label (support priceRange)
  const priceLabel = formatPrice(event.priceRange || event.price);

  return (
    <div className={styles.card}>
      {/* Event header with name and venue */}
      <div className={styles.header}>
        <h3 className={styles.title} title={event.name}>{event.name}</h3>
        <p className={styles.venue}>
          {typeof event.venue === 'object' ? (event.venue?.name || 'Venue TBA') : (event.venue || 'Venue TBA')} {venueType && <span className={styles.venueType}>• {venueType}</span>}
        </p>
      </div>
      
      {/* Artists (Lineup) section */}
      <div className={styles.artistsSection}>
        <p className={styles.featuring}>Featuring:</p>
        {visibleArtists.map((artist, index) => (
          <div key={`${artist.name}-${index}`} className={styles.artist}>
            <span className={artist.headliner ? styles.artistNameHeadliner : styles.artistName}>
              {artist.name}
              {artist.headliner && <span className={styles.headlinerBadge}>Headliner</span>}
            </span>
            <span className={styles.artistMatch}>{artist.matchScore}%</span>
          </div>
        ))}
        {artists.length > 3 && (
          <button
            className={styles.expandButton}
            onClick={() => setShowFullLineup(v => !v)}
            aria-expanded={showFullLineup}
          >
            {showFullLineup ? 'Hide lineup' : `+${artists.length - 3} more`}
          </button>
        )}
      </div>

      {/* Similar Artists section (separate from lineup) */}
      {(() => {
        try {
          const rec = event.musicApiData?.recommendations?.similarArtists;
          if (Array.isArray(rec) && rec.length) {
            // Filter out any that are already in lineup, and show up to 3
            const lineupNames = new Set(artists.map(a => (a.name || '').toLowerCase()));
            const sims = rec
              .map(r => (typeof r === 'string' ? { name: r } : r))
              .filter(r => r && r.name && !lineupNames.has(String(r.name).toLowerCase()))
              .slice(0, 3)
              .map(r => ({
                name: r.name,
                match: Number.isFinite(r.matchScore) ? Math.round(r.matchScore) : (Number.isFinite(r.correlationScore) ? Math.round(r.correlationScore) : Math.round(effectiveMatch * 0.8))
              }));
            if (sims.length) {
              return (
                <div className={styles.similarSection}>
                  <p className={styles.sectionLabel}>Similar to</p>
                  {sims.map((s, idx) => (
                    <div key={`${s.name}-${idx}`} className={styles.similarItem}>
                      <span className={styles.similarName}>{s.name}</span>
                      <span className={styles.similarMatch}>{s.match}%</span>
                    </div>
                  ))}
                </div>
              );
            }
          }
        } catch {}
        return null;
      })()}
      
      {/* Event details */}
      <div className={styles.details}>
        {/* Genre tag */}
        <div className={styles.genreTag}>
          <FaMusic className={styles.icon} />
          <span>{primaryGenre}</span>
        </div>
        
        {/* Price tag if available */}
        {priceLabel && (
          <div className={styles.priceTag}>
            <span>{priceLabel}</span>
          </div>
        )}
        
        {/* Date and City row */}
        <div className={styles.dateTag} title={event.date}>
          <FaCalendarAlt className={styles.icon} />
          <span>{formattedDate}</span>
        </div>
        {city && (
          <div className={styles.cityTag}>
            <FaMapMarkerAlt className={styles.icon} />
            <span>{city}</span>
          </div>
        )}
      </div>
      
      {/* Bottom section with details button, score breakdown popover, and match percentage */}
      <div className={styles.bottomSection}>
  <button className={styles.detailsButton}>Details</button>
        <div className={styles.breakdownWrapper}>
          <ScoreBreakdownPopover 
            score={Number.isFinite(event?.personalizedScore) ? event.personalizedScore : (Number.isFinite(event?.matchScore)? event.matchScore : undefined)}
            hardCap={event?.hardCap}
            breakdown={Array.isArray(event?.scoreBreakdown) ? event.scoreBreakdown : []}
          />
        </div>
        <div className={styles.matchPercentage} title={matchLabel}>
          <MatchPercentage percentage={effectiveMatch} />
        </div>
      </div>
    </div>
  );
}
