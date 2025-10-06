## Adaptive Scoring v1 (Authoritative Snapshot)

Components (pre-adaptive base weights):
- music_similarity 0.35
- manual_adjustments 0.25
- interaction_similarity 0.20
- practical_constraints 0.15
- discovery_potential 0.05

Adaptive Rules:
1. confidence < 0.10 -> weight = 0
2. 0.10 ≤ confidence < 0.50 -> weight scaled by confidence
3. Mid-band anti-bubble: if 0.4 ≤ component score ≤ 0.7 and confidence > 0.8 -> weight × 1.2
4. Normalize remaining weights to sum = 1

Negative Signals:
- Hard exclusion: blocked_artists OR excluded_genres -> final=0
- Soft penalties: disliked_artists (×0.3), disliked_genres (×0.2) aggregated & capped at 0.8; factor applied to music_similarity & manual_adjustments components.

Niche / Discovery Boost:
- Trigger: nicheFactor ≥ 0.5 (rare genres intersecting NICHE_GENRES not already in user baseline)
- Boost: 10% base + scaled portion + 5% explorer bonus when explorer_score > 0.6
- Cap final boosted score at 0.95

Confidence Heuristics (v1):
- music_similarity: min(1, (genrePrefsCount + artistPrefsCount) / 50)
- manual_adjustments: matched adjustments / 10
- interaction_similarity: evidence entries / 40
- practical_constraints: fixed 0.5–1 band based on heuristics
- discovery_potential: 0.2 baseline rising with nicheFactor

Response Schema (adaptive mode event):
{
  adaptiveScore: 0-100,
  adaptiveMeta: {
    final_score: 0-1,
    components: { component: { overall, confidence, ...subparts } },
    adaptiveWeights: { component: weight },
    penaltiesApplied: { total_penalty, artist_penalties[], genre_penalties[] },
    exclusion: { should_exclude, excluded_artists[], excluded_genres[] },
    niche: { is_niche, nicheFactor, reasons[] },
    explanation: "Base:0.53 nicheBoost→0.60"
  }
}

Deferred Enhancements:
- Popularity/trending signals
- Artist embedding similarity (vector cache)
- Geographic distance penalty (distance calc) – placeholder city match now
- Temporal preference calibration (deep hour/day modeling)
- Explorer score dynamic updates (currently seeded)
- Weekly deltas / historical movement integration

Mobile Breakdown UI:
- Tap score ring or A badge -> bottom sheet with per-component scores, weights, confidence, penalties, niche info.
- Replaces desktop hover tooltips to prioritize touch ergonomics.

This document is auto-generated/updated alongside dashboard adaptive scoring changes. Keep modifications additive; do not mutate historical sections without version note.
