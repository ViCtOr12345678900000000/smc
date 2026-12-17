# Final Hybrid Publication, Opportunity-Family and Risk-Gate Audit

## Changes in this build

- Main analysis and multi-instrument scanner now share `isHybridPublicationApproved()` as the fail-closed publication predicate. A raw Gemini `CONFIRMED` status is insufficient: Hybrid final status, technical validation and risk approval must all explicitly pass before the scanner may persist, alert or broadcast a confirmed trade.
- The six opportunity families remain separately evaluated by the Engine: Reaction Zone, BOS Breakout Retest, FVG Retracement, Liquidity Sweep Reversal, Order Block / Breaker Retest, and Trend Continuation. Existing detector tests exercise each family independently and verify that incomplete/unconfirmed conditions remain WATCHING or NOT_PRESENT rather than trade confirmation.
- Hybrid market-risk validation remains mandatory: directional entry/stop/target geometry, finite prices, configured minimum R:R, exact direction-aligned Engine-owned location, no opposing-location conflict, and the minimum Hybrid score.
- Optional account-risk validation is now wired into `evaluateHybridTrade()` when a caller supplies verified account and instrument inputs. It calculates position size from equity, risk percentage, tick size/value and lot constraints, then checks aggregate open risk, maximum positions and duplicate-symbol exposure. Invalid supplied account data or failed account limits vetoes confirmation.

## Account-data boundary

The current application does not fetch live broker account equity, open positions, margin or per-instrument contract/tick specifications into the Hybrid analysis route. Therefore the normal scanner continues to report account sizing as NOT_ASSESSED and does not invent those values. Account-risk checks become active only when a trusted caller supplies the complete `accountRisk` object. This build does not place broker orders or claim live account-risk protection without that data.

## Verification

- `npm test` in `backend/`: passed (all configured backend test groups; 190 Node tests plus 38 SMC regression assertions).
- `node --check backend/services/hybridTrader.js`: passed.
- `node --check backend/routes/analysis.js`: passed.
- Added tests for fail-closed Hybrid publication, successful and blocked account-risk validation, and malformed account-risk inputs.
- No live broker/account integration test was possible because no account credentials or live account data are part of this project package.
