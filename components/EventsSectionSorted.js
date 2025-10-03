import { useState, useEffect, useMemo } from 'react';
import styles from '../styles/EventsSection.module.css'; // Styles for container, list
import NewEventCardRevised from './NewEventCardRevised'; // Import the revised card component
import EnhancedFilterPanel from './EnhancedFilterPanel'; // Import the filter panel

export default function EventsSection({ location }) {
  const [events, setEvents] = useState([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState(null);
  const [filters, setFilters] = useState({ matchScore: 70 });

  useEffect(() => {
    if (!location) return;

    const fetchEvents = async () => {
      setIsLoading(true);
      setError(null);

      try {
        const timeoutPromise = new Promise((_, reject) => {
          setTimeout(() => reject(new Error('Request timed out')), 10000);
        });

        const queryParams = new URLSearchParams({
          lat: location.lat,
          lon: location.lon,
          city: location.city,
          scoring: 'v2',
          edmFocus: 'true'
        });

  const fetchPromise = fetch(`/api/events/enhanced?${queryParams.toString()}`);
        const response = await Promise.race([fetchPromise, timeoutPromise]);

        if (!response.ok) {
          throw new Error(`API returned ${response.status}`);
        }

        const data = await response.json();

        if (data.events && data.events.length > 0) {
          const now = new Date();
          const eventsWithScore = data.events.map(event => {
            const d = event.date ? new Date(event.date) : null;
            const daysAway = d ? Math.ceil((d - now) / (1000 * 60 * 60 * 24)) : null;
            return {
              ...event,
              matchScore: typeof event.matchScore === 'number' ? event.matchScore : 0,
              daysAway,
            };
          });
          setEvents(eventsWithScore);
        } else {
          setError('No events found for your location');
        }
      } catch (err) {
        console.error('Error fetching events:', err);
        setError('Failed to load events. Please try again later.');
      } finally {
        setIsLoading(false);
      }
    };

    fetchEvents();
  }, [location]);

  const handleFilterChange = (newFilters) => {
    setFilters(prevFilters => ({ ...prevFilters, ...newFilters }));
  };

  // Filter and Sort events
  const processedEvents = useMemo(() => {
    return events
      .filter(event => {
        const scoreMatch = event.matchScore >= filters.matchScore;
        return scoreMatch;
      })
      .sort((a, b) => b.matchScore - a.matchScore);
  }, [events, filters]);

  // Section helpers
  const isWeekend = (d) => {
    if (!d) return false;
    const wd = d.getDay(); // 0 Sun .. 6 Sat
    return wd === 5 || wd === 6 || wd === 0;
  };

  const groups = useMemo(() => {
    const now = new Date();
    const tonight = [];
    const thisWeekend = [];
    const comingSoon = [];
    const mustSeePool = [];
    processedEvents.forEach(e => {
      const d = e.date ? new Date(e.date) : null;
      const isTonight = d && d.toDateString() === now.toDateString();
      const weekend = d && isWeekend(d) && (d - now <= 7 * 24 * 60 * 60 * 1000) && (d >= now);
      if (isTonight) tonight.push(e);
      else if (weekend) thisWeekend.push(e);
      else comingSoon.push(e);
      mustSeePool.push(e);
    });
    const mustSee = mustSeePool.slice(0, 6); // top 6 overall by score already sorted
    return { mustSee, tonight, thisWeekend, comingSoon };
  }, [processedEvents]);

  return (
    <div className={styles.container}> {/* Use existing container style */}
      {/* Use EnhancedFilterPanel */}
      <EnhancedFilterPanel
        initialMatchScore={filters.matchScore}
        onFilterChange={handleFilterChange}
      />

      <h2 className={styles.title}>Events Matching Your Vibe</h2>

      {isLoading ? (
        <div className={styles.loading}>Loading events...</div>
      ) : error ? (
        <div className={styles.error}>{error}</div>
      ) : processedEvents.length === 0 ? (
        <div className={styles.noEvents}>No events match your current filters. Try adjusting the filters.</div>
      ) : (
        <>
          {/* Must See */}
          {groups.mustSee.length > 0 && (
            <section className={styles.section}>
              <h3 className={styles.sectionTitle}>Must See</h3>
              <div className={styles.eventsList}>
                {groups.mustSee.map((event, index) => (
                  <NewEventCardRevised key={`must-${index}`} event={event} />
                ))}
              </div>
            </section>
          )}
          {/* Tonight */}
          {groups.tonight.length > 0 && (
            <section className={styles.section}>
              <h3 className={styles.sectionTitle}>Tonight</h3>
              <div className={styles.eventsList}>
                {groups.tonight.map((event, index) => (
                  <NewEventCardRevised key={`tonight-${index}`} event={event} />
                ))}
              </div>
            </section>
          )}
          {/* This Weekend */}
          {groups.thisWeekend.length > 0 && (
            <section className={styles.section}>
              <h3 className={styles.sectionTitle}>This Weekend</h3>
              <div className={styles.eventsList}>
                {groups.thisWeekend.map((event, index) => (
                  <NewEventCardRevised key={`weekend-${index}`} event={event} />
                ))}
              </div>
            </section>
          )}
          {/* Coming Soon */}
          {groups.comingSoon.length > 0 && (
            <section className={styles.section}>
              <h3 className={styles.sectionTitle}>Coming Soon</h3>
              <div className={styles.eventsList}>
                {groups.comingSoon.map((event, index) => (
                  <NewEventCardRevised key={`soon-${index}`} event={event} />
                ))}
              </div>
            </section>
          )}
        </>
      )}
    </div>
  );
}

