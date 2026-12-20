# Gemini Professional Trader Upgrade — Round 1

## Completed

- Replaced Gemini's legacy ten-category equal-weight score prompt with the deterministic Engine's weighted institutional 20-point rubric.
- Shared the exact category names and maxima: HTF alignment (3), regime suitability (2), structure (2), liquidity sweep (2), zone quality (2), FVG confluence (2), displacement (2), entry confirmation (2), target space (1), and risk/reward (2).
- Added a canonical score normalizer in `backend/engine/scoring.js` so category values are clamped and the total is calculated from the breakdown.
- Updated Gemini score reconciliation to use the same category keys and maxima.
- Gemini now requires a canonical score breakdown. A headline score without the shared breakdown is rejected and a purported confirmed setup is downgraded to TESTING.
- Structural-gate score reductions are reflected in the breakdown; invalidated setups are zeroed.
- Kept the existing independent Gemini setup discovery and Engine zone registry architecture intact.

## Verification

Passed:

- `node --check backend/services/gemini.js`
- `node --check backend/engine/scoring.js`
- `node --test backend/services/geminiQuality.test.js backend/engine/scoring.test.js`

The complete backend suite was not run because dependencies are not installed in this extracted project directory.

## Next engineering round

Upgrade Gemini's setup lifecycle and candidate evaluation so each discovered pullback, trend-continuation, sweep-reversal, breakout/retest, OB and FVG setup is separately assessed against the same shared score, with explicit evidence, missing trigger, invalidation, and execution geometry. Keep publication and risk gates authoritative.
