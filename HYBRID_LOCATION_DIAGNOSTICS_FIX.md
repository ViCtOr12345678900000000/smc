# V9.2 Hybrid Location Validation and Evaluation Diagnostics

## Changes

- Hybrid location matching still prefers an entry inside the exact Engine-owned location.
- A post-reaction entry just outside that location is now eligible only when Gemini has at least two scored, direction-aligned completed-candle price-action evidence items.
- The permitted extension is capped at 50% of the Engine location's own width. Wider extensions remain blocked.
- The same bounded rule applies to confirmed Engine opportunity-family locations.
- Requested Engine zone/opportunity IDs, direction alignment, invalidation checks, opposing-location conflicts, score thresholds, stop/target geometry, configured minimum RR, and risk vetoes remain in force.

## Diagnostics

Every `evaluateHybridTrade()` result now includes:

- `locationValidation`: selected location, match method, price boundaries, entry, evidence count, and extension rule.
- `evaluationDiagnostics.stages`: ENGINE_OPPORTUNITY, GEMINI, ENGINE_LOCATION, TECHNICAL_HYBRID, MARKET_RISK, ACCOUNT_RISK, and PUBLICATION, each with a status and human-readable reason.

These fields are included in the existing `hybridDecision` object returned by the analysis/scanner API. They are diagnostic only and do not grant publication permission.

## Thresholds

No production threshold was lowered. The default Hybrid score threshold remains 60 and the configured minimum RR remains 2R (or the user's existing configured value). Gemini confirmation and risk vetoes remain mandatory.

## Verification

- `node --test backend/services/hybridTrader.test.js`: 27/27 passed.
- `npm test` in `backend`: passed (all configured backend suites).
- Frontend production build could not be run because Vite dependencies are not installed in this extracted workspace (`vite: not found`).
