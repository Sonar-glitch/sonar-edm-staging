# Scoring Architecture and Data Flow

This document explains how event scoring works end-to-end, how user-event matching is computed, and how source ingestion (e.g., EDMtrain) feeds the unified model.

## Overview
- Objective: Rank upcoming events for a user by musical relevance and context fit.
- Inputs:
  - Event metadata: artists, genres, provider source, venue, date.
  - Enrichment: music API audio profiles (energy, danceability, valence), normalized genres, contributors, URLs.
  - User profile: preferred genres, top artists, venue-type preferences, recent genre deltas, saved (interested) events, optional sound profile.

## Core Score (Rule-Based)
Final score s' is the rule-based sum clamped by a hard cap (to keep non-EDM or unknown from dominating):
- Base: +35.
- Music signal: +20 if text/venue/provider indicates music (keywords, known provider).
- Genres: +3 per genre up to +15 (uses normalized/artist-derived genres first).
- Artists: +4 per artist up to +15.
- Artist overlap: +6 to +18 if user top artists overlap names (case-insensitive includes match).
- Venue-type: +6 for music-centric hints; additional +/- via user venue-type weights; may introduce a cap on mismatch.
- Preferred-genre overlap: up to +10 based on overlap count (weighting informed by user taste).
- Recency (7d): up to +8 if recent genre-ups match event genres.
- Timing: +7 (0–7d), +4 (8–30d), +2 (30+d).
- Saved/Interested: +15 if event in `savedEventIds`.
- EDM preference: +6 for clean EDM; +2 when mixed EDM+non-EDM (with −12 mixed penalty and cap 85).
- Non-EDM penalty/cap: −30 and cap 52 for clear non-EDM if user doesn't prefer non-EDM.
- Unknown/safety: −5 and cap 58 if unknown and no music signal; extra safety cap 57 if still high without signals.
- Sparse metadata: −10 when no artists and no genres and not EDM.
- Final clamp: `s' = min(hardCap, max(10, round(sum)))`.

Notes:
- Enhanced mode: Music APIs may return an `enhancedScore`; we recompute classification/caps and clamp to `hardCap` before using.
- Breakdown: Returned as `scoreBreakdown` for transparency in `/api/events/enhanced`.

## EDM Classification
- Specific EDM subgenres (house/techno/trance/dnb/dubstep/etc.) mark an event EDM.
- We derive umbrella `edm` when any EDM subgenre exists.
- Ticketmaster generic “Dance/Electronic” is a fallback only when lineup is empty.
- Mixed (EDM+non-EDM) receives a penalty and tightened cap.

## Vibe Match (3D Sound Similarity)
- Dimensions: energy, danceability, valence.
- Presence-based normalization: only use dimensions present in both user and event; re-normalize the similarity to 0–100.
- Method: cosine similarity across shared dims, mapped from [−1, 1] to [0, 100].
- Display: Exposed as `event.vibeMatch` and shown in the UI with a “3D Vibe Match” tooltip.
- Independence: Not directly added to the rule-based score unless incorporated via music API enhancement; `hardCap` still applies.

## Artist/Genre Weighting and Similar-Artist Tiers
- User genre weighting: derived from profile (`preferredGenres`, `topGenres`, recent `weekly_deltas`) to bias genre overlap contributions.
- Artist matching tiers:
  1) Direct artist overlap (strongest)
  2) Event-artist vs user similar-artists
  3) User artists vs event similar-artists (weakest)
- Data sources for similarity:
  - Spotify related artists, saved in `artistGenres`/`user_sound_profiles` when available.
  - EDMtrain and Ticketmaster links/IDs allow correlating artists to provider pages; we enrich Spotify IDs for more accurate similarity.

Planned enhancement:
- Persist `similarArtists` arrays on both user profile and enriched event artist nodes; compute a tiered overlap score and incorporate into `artists`/`artist-overlap` components with bounded weights.

## Data Model and Collections
- `events_unified` (primary feed):
  - Key fields: `name`, `date`, `venue{ name, city }`, `artists[]`, `genres[]`, `normalizedGenres[]`, `soundProfile{ energy, danceability, valence, acousticness }`, `musicApiData{ dominantGenres, audioProfile }`, `contributors[]`, `urls[]`, `source`.
  - Scoring fields: `personalizedScore`, `classification`, `scoreBreakdown`, `hardCap`, `vibeMatch` (response-time add-on).
- `events_ticketmaster`, `events_edmtrain`: raw source collections used for ingestion before merging.
- `userProfiles`: preferences, saved events, venue type weights, etc.
- `user_sound_profiles`: `audioProfile`, `topGenres`, `topArtists`, `weekly_deltas` cache for recent trends.
- `artistGenres`: artist documents with `spotifyId`, `genres`, and potential `related/links` for similarity computation.

## EDMtrain Ingestion and Use Flow
- Input: EDMtrain API events including artist names, links (Spotify/SoundCloud if present), and source URLs.
- Ingestion steps:
  1) Map EDMtrain event → internal event with `contributors += ['edmtrain']` and `urls += [edmtrainEvent.url, artist links]`.
  2) Persist artist identifiers where provided (e.g., `spotifyId`, `soundcloudUrl`), store in `artists[]` and update `artistGenres` as needed.
  3) Upsert into `events_unified` via link/URL correlation and date+city+name heuristics to merge with Ticketmaster where appropriate.
  4) Normalize genres; derive umbrella `edm` tag from EDM subgenres.
  5) Enrich `soundProfile` from music APIs when available.
- Scoring use:
  - Artist presence boosts; if Spotify IDs exist, similarity to user top/related artists can add nuanced boosts.
  - Normalized genres flow into genre overlap and EDM classification.
  - Sound profile feeds vibe match for the UI.

## Diagnostics
- API: `/api/events/enhanced` returns `scoreBreakdown`, `classification`, `hardCap`, `vibeMatch`, `userProfile`, `userSoundProfile`.
- Admin QA: endpoints exist for EDMtrain/TM checks and backfills; pipeline health exposes per-source status and worker versions.

## Roadmap
- Persist `similarArtists` on events and user profiles; implement tiered artist similarity scoring.
- Make genre overlap weights proportional to user taste distribution rather than simple counts.
- Add a UI “Why this score?” popover that renders `scoreBreakdown` items with human-friendly labels.
