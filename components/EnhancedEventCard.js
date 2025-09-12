import React from 'react';
import styles from '@/styles/EnhancedEventCard.module.css';
import MatchPercentage from './MatchPercentage';
import { FaCalendarAlt, FaMapMarkerAlt, FaMusic } from 'react-icons/fa';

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
  // Use provided scores, normalize to 0-100 if given in 0-1 range, clamp, and round to 1-decimal
  const base = Number.isFinite(event?.personalizedScore)
    ? event.personalizedScore
    : (Number.isFinite(event?.matchScore) ? event.matchScore : 0);
  const normalized = base <= 1 && base >= 0 ? base * 100 : base; // handle 0-1 inputs
  const effectiveMatch = Number(Math.max(0, Math.min(100, Math.round(normalized * 10) / 10)));
  // Determine IANA timezone from event fields (best-effort)
  const resolveTimeZone = () => {
    const tz = event.timeZone || event.timezone || event?.venue?.timezone || event?.venue?.timeZone;
    if (tz) return tz;
    const city = (typeof event.venue === 'object' ? event.venue?.city : event.city) || '';
    const map = {
      'toronto': 'America/Toronto',
      'montreal': 'America/Toronto',
      'ottawa': 'America/Toronto',
      'vancouver': 'America/Vancouver',
      'calgary': 'America/Edmonton',
      'edmonton': 'America/Edmonton',
      'winnipeg': 'America/Winnipeg',
      'new york': 'America/New_York',
      'los angeles': 'America/Los_Angeles',
      'san francisco': 'America/Los_Angeles',
      'chicago': 'America/Chicago',
      'london': 'Europe/London'
    };
    const key = String(city).toLowerCase();
    return map[key] || Intl.DateTimeFormat().resolvedOptions().timeZone;
  };

  // Format date/time in event local time
  const formatDateTime = (isoOrDate) => {
    if (!isoOrDate) return { date: '', time: '' };
    const tz = resolveTimeZone();
    const d = new Date(isoOrDate);
    const date = new Intl.DateTimeFormat('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: tz }).format(d);
    const time = new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit', hour12: true, timeZone: tz }).format(d);
    return { date, time };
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

  // Format artists with match percentages
  const formatArtists = () => {
    if (!event.artists || !Array.isArray(event.artists) || event.artists.length === 0) {
      // If no artists array, try to extract from name or use default
      return [{ name: (event.name || '').split(' - ')[0] || 'TBA', matchScore: Math.round((effectiveMatch || 0) * 0.9) }];
    }
    
    // Return up to 3 artists with match scores
    return event.artists.slice(0, 3).map(artist => {
      const name = typeof artist === 'string' ? artist : (artist?.name || 'Artist');
      const aScore = typeof artist === 'object' && Number.isFinite(artist.matchScore)
        ? Math.round(artist.matchScore)
        : Math.round((effectiveMatch || 0) * 0.9);
      return { name, matchScore: aScore };
    });
  };

  // Choose best datetime source: startLocal > date > startUtc
  const dtSource = event.startLocal || event.date || event.startUtc;
  const { date: formattedDate, time: formattedTime } = formatDateTime(dtSource);
  
  // Get venue type
  const venueType = getVenueType();
  
  // Get artists
  const artists = formatArtists();
  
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
      
      {/* Artists section */}
      <div className={styles.artistsSection}>
        <p className={styles.featuring}>Featuring:</p>
        {artists.map((artist, index) => (
          <div key={index} className={styles.artist}>
            <span className={styles.artistName}>{artist.name}</span>
            <span className={styles.artistMatch}>{artist.matchScore}%</span>
          </div>
        ))}
        
        {/* View more artists link if needed */}
        {event.artists && event.artists.length > 3 && (
          <button className={styles.viewMore}>
            +{event.artists.length - 3} more
          </button>
        )}
      </div>
      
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
        <div className={styles.dateTag} title={dtSource}>
          <FaCalendarAlt className={styles.icon} />
          <span>{formattedDate}{formattedTime ? `, ${formattedTime}` : ''}</span>
        </div>
        {city && (
          <div className={styles.cityTag}>
            <FaMapMarkerAlt className={styles.icon} />
            <span>{city}</span>
          </div>
        )}
      </div>
      
      {/* Bottom section with details button and match percentage */}
      <div className={styles.bottomSection}>
  <button className={styles.detailsButton}>Details</button>
        <div className={styles.matchPercentage}>
          <MatchPercentage percentage={effectiveMatch} />
        </div>
      </div>
    </div>
  );
}
