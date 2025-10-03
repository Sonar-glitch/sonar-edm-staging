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

  // Get formatted date
  const formattedDate = formatDate(event.date);
  
  // Get venue type
  const venueType = getVenueType();

  // Compute timing badges
  const computeTimingBadge = () => {
    if (!event?.date) return null;
    const now = new Date();
    const d = new Date(event.date);
    if (isNaN(d)) return null;
    const isToday = d.toDateString() === now.toDateString();
    if (isToday) return 'Tonight';
    const wd = d.getDay(); // 0 Sun .. 6 Sat
    const withinWeek = d - now <= 7 * 24 * 60 * 60 * 1000 && d >= now;
    if (withinWeek && (wd === 5 || wd === 6 || wd === 0)) return 'This Weekend';
    return null;
  };
  const timingBadge = computeTimingBadge();
  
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
  const isSoldOut = !!event.isSoldOut;
  const isEDM = !!event?.classification?.isEDM;

  return (
    <div className={styles.card}>
      <div style={{ display: 'flex', gap: 16, alignItems: 'stretch' }}>
        {/* Left: info stack */}
        <div style={{ flex: 1, minWidth: 0 }}>
          <div className={styles.header}>
            <h3 className={styles.title} title={event.name}>{event.name}</h3>
            <p className={styles.venue}>
              {typeof event.venue === 'object' ? (event.venue?.name || 'Venue TBA') : (event.venue || 'Venue TBA')} {venueType && <span className={styles.venueType}>• {venueType}</span>}
            </p>
          </div>

          {/* Genre chip */}
          <div className={styles.details}>
            <div className={styles.genreTag}>
              <FaMusic className={styles.icon} />
              <span>{primaryGenre}</span>
            </div>
            {timingBadge && (
              <div className={styles.priceTag}><span>{timingBadge}</span></div>
            )}
            {priceLabel && (
              <div className={styles.priceTag}><span>{priceLabel}</span></div>
            )}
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

          {/* Similar artists with % match (no platform badges) */}
          <div className={styles.artistsSection}>
            <p className={styles.featuring}>Similar artists you like:</p>
            {artists.map((artist, index) => (
              <div key={index} className={styles.artist}>
                <span className={styles.artistName}>{artist.name}</span>
                <span className={styles.artistMatch}>{artist.matchScore}%</span>
              </div>
            ))}
            {event.artists && event.artists.length > 3 && (
              <button className={styles.viewMore}>+{event.artists.length - 3} more</button>
            )}
          </div>

          {/* Middle-bottom: venue/event type flags (display-only; no score impact) */}
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 6 }}>
            {venueType && <span className={styles.badge}>{venueType}</span>}
            {event?.eventType && <span className={styles.badge}>{String(event.eventType)}</span>}
          </div>

          {/* Buttons */}
          <div style={{ display: 'flex', gap: 10, marginTop: 12 }}>
            <button
              className={styles.interestedButton}
              onClick={async () => {
                try {
                  await fetch('/api/user/interested-events', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ eventId: event.id || event._id || event.sourceId, eventData: { name: event.name, date: event.date, venue: event.venue } })
                  });
                } catch {}
              }}
            >
              Interested
            </button>
            <button
              className={styles.ticketsButton}
              onClick={() => {
                if (event.ticketUrl) window.open(event.ticketUrl, '_blank');
              }}
              disabled={!event.ticketUrl}
            >
              Tickets
            </button>
          </div>
        </div>

        {/* Right: circular match ring */}
        <div className={styles.matchPercentage} style={{ alignSelf: 'center' }}>
          <MatchPercentage percentage={effectiveMatch} size="large" />
        </div>
      </div>
    </div>
  );
}
