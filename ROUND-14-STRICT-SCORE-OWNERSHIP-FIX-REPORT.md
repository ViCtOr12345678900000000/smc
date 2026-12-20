# Round 14 — Strict Score Ownership Fix

## Scope
This correction addresses the remaining Round 13 score-attribution defects. It is limited to frontend score ownership, score breakdown attribution, and regression tests. No backend trading, qualification, risk, publication, persistence, or opportunity-identity files were changed.

## Changes

1. `src/lib/scoreSelection.js`
   - Removed the legacy Engine generic-score fallback. Generic `score20` and `score.total` now require positive, unambiguous ownership.
   - Requires positive matching ownership before accepting Engine/Gemini-specific aliases.
   - Includes `source`-derived ownership in conflict detection, so a record claiming Engine while its source identifies Gemini is rejected.
   - Rejects records with contradictory ownership markers.
   - Rejects parent/child ownership contradictions while retaining independently-owned child records in unowned aggregate containers.
   - Keeps valid zero scores as zero and rejects invalid, missing, non-finite, boolean, whitespace-only, negative and over-20 values.
   - Adds `selectSystemBreakdown()` so evidence breakdowns are also ownership-scoped. Gemini breakdowns require `geminiScoreBreakdown`; a generic Engine `scoreBreakdown` is not shown as Gemini evidence.

2. `src/lib/scoreSelection.test.js`
   - Expanded coverage for unowned generic scores, unknown owners, the exact conflicting marker example, cross-system aliases, nested ownership conflicts, source conflicts, aggregate child records, genuine zero, and breakdown ownership.

3. `src/pages/DualSystemDashboard.jsx`
   - Replaced independent `originOf()` heuristics (including ID-prefix guessing) with the shared `identifyScoreSystem()` function. Ambiguous or unknown trade ownership is now UNKNOWN rather than guessed.

4. `src/components/QualityScore.jsx`
   - Routes evidence breakdown selection through `selectSystemBreakdown()` to prevent cross-system breakdown display.

## Verification actually performed

- `node --test src/lib/scoreSelection.test.js`: 25 passed, 0 failed.
- `node --test src/lib/scoreSelection.test.js backend/services/geminiQuality.test.js backend/engine/scoring.test.js`: 46 passed, 0 failed.
- `cd backend && npm test`: 150 passed, 1 failed. The analysis route integration test could not load the missing `express` package (`ERR_MODULE_NOT_FOUND`). The remaining backend tests completed; the suite is not a full pass.
- `npm run build`: NOT VERIFIED; Vite is not installed (`sh: 1: vite: not found`).

No dependency installation, package-manifest change, or lockfile change was made.

## Preserved boundaries

No backend trading or publication source files were changed. The Engine's 20-point scoring, 15/20 qualification threshold, deterministic qualification, Gemini publication gate, risk controls, structural gates, countertrend restrictions, and publication/opportunity identity implementations were not modified by this correction.

## Limitations

The frontend production build and analysis-route integration test remain unverified because required dependencies are absent. This archive is a targeted source correction, not production certification. Review the full test/build status before deployment.
