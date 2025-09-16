# Genre, Enrichment, Dedup, and Scoring Flow

```mermaid
flowchart TD
  %% Ingestion lane (workers)
  A[Sources\nTM/TW, RA, Eventbrite, User] --> B[Workers: Parse + Normalize]
  B --> C{Artist in artistGenres?}
  C -- Yes --> D[Reuse cached genres + centroid]
  C -- No --> E[Fetch Spotify genres + tracks\nRun Essentia on tracks\nCompute artist centroid]
  E --> F[Upsert artistGenres]
  D --> G[Build enriched event]
  F --> G[Build enriched event]
  G --> H[Upsert into events_unified]
  H --> I[Dedup by eventKey\nUnion URLs/artists/genres\nKeep most complete]

  %% Request lane (API)
  I --> J[API: /api/events/enhanced]
  J --> K{normalizedGenres available?\n(musicApiData.dominantGenres)}
  K -- Yes --> L[Use dominantGenres]
  K -- No --> M{event.genres present?}
  M -- Yes --> N[Use event.genres]
  M -- No --> O[Lookup artistGenres by lineup\nAggregate genres]
  L --> P[Normalize: lowercase + dedupe]
  N --> P
  O --> P

  P --> Q[Derive audio profile\nPrefer musicApiData.audioProfile\nElse heuristic]
  Q --> R[Score + Classify]
  R --> S[(Safety caps, prefs, audio sim, saved/interested boosts)]
  S --> T[Response: personalizedScore, classification, normalizedGenres]

  %% Frontend
  T --> U[UI: Render sorted by personalizedScore\nLocal time display\nLight dedupe as guard]
```

Notes
- Ingestion precomputes artist centroids once, reuses on subsequent runs.
- API normalizes genres from best available source; artist fallback runs only when an event lacks genres.
- Scoring omits timing effects; uses genre specificity, user prefs, audio similarity, and user interactions.
