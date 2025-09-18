import React, { useState } from 'react';
import styles from '@/styles/ScoreBreakdownPopover.module.css';

const LABELS = {
  'base': 'Base',
  'music-signal': 'Music signal',
  'genres': 'Genres',
  'artists': 'Artists',
  'artist-overlap': 'Artist overlap',
  'venue-type': 'Venue type',
  'venue-bonus': 'Venue bonus',
  'venue-penalty': 'Venue penalty',
  'pref-genre-overlap': 'Preferred genres',
  'recency-genre-boost': 'Recent genre ups',
  'timing-0-7d': 'Timing (0–7d)',
  'timing-8-30d': 'Timing (8–30d)',
  'timing-30d+': 'Timing (30+d)',
  'saved-event': 'Saved/interested',
  'edm-preference': 'EDM preference',
  'mixed-genre-penalty': 'Mixed-genre penalty',
  'non-edm-penalty': 'Non-EDM penalty',
  'unknown-minor-penalty': 'Unknown penalty',
  'sparse-metadata-penalty': 'Sparse metadata penalty',
  'cap-non-edm': 'Cap (non-EDM)',
  'cap-unknown-genre': 'Cap (unknown)',
  'cap-mixed-genre': 'Cap (mixed)',
  'soft-cap-non-edm': 'Soft cap (non-EDM)',
  'cap-venue-mismatch': 'Cap (venue mismatch)'
};

export default function ScoreBreakdownPopover({ score, hardCap, breakdown }) {
  const [open, setOpen] = useState(false);
  const items = Array.isArray(breakdown) ? breakdown : [];
  const total = Number.isFinite(score) ? score : undefined;
  return (
    <div className={styles.wrapper}>
      <button className={styles.toggle} onClick={() => setOpen(v => !v)} title="Why this score?">Why?</button>
      {open && (
        <div className={styles.popover}>
          <div className={styles.header}>
            <div className={styles.row}><span className={styles.key}>Score</span><span className={styles.val}>{total ?? '—'}</span></div>
            {Number.isFinite(hardCap) && (
              <div className={styles.row}><span className={styles.key}>Hard cap</span><span className={styles.val}>{hardCap}</span></div>
            )}
          </div>
          <div className={styles.body}>
            {items.length === 0 ? (
              <div className={styles.empty}>No breakdown available</div>
            ) : (
              items.map(([key, val], idx) => (
                <div className={styles.row} key={idx}>
                  <span className={styles.key}>{LABELS[key] || key}</span>
                  <span className={styles.val}>{val > 0 ? `+${val}` : `${val}`}</span>
                </div>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
}
