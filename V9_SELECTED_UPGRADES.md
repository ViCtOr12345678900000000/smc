# V9 selected upgrades

This build implements the requested items 1, 2, 4, 6, 7 and 8 while preserving the existing Engine → Gemini → Hybrid → risk-veto → manual-execution architecture.

## 1. Multi-timeframe market regime intelligence
- Reworked `backend/engine/regime.js` to classify 1H, 4H and 1D independently.
- Adds directional consensus, alignment, higher-timeframe conflict, trend efficiency, ATR-normalized movement, volatility state and a contextual playbook.
- The 4H regime remains the primary execution context; the output is advisory and cannot authorize a trade.

## 2. Adaptive opportunity evaluation
- `backend/engine/opportunityDetectors.js` now attaches a contextual priority score and transparent reasons to each of the six opportunity families.
- Evaluates alignment with the 4H regime and HTF bias, trend/range suitability and timeframe conflict.
- It only changes ranking/priority; it does not turn WATCHING into CONFIRMED or bypass Hybrid/risk gates.

## 4. Probability calibration research layer
- `backend/services/probabilityCalibration.js` now supports stratified reports by setup family and market regime.
- Adds a historical-rate accessor that requires resolved, explicitly out-of-sample observations and a minimum sample size.
- It does not manufacture live probabilities or infer win rates from the Hybrid quality score.
- Existing calibration utilities remain intact.

## 6. Liquidity intelligence
- `backend/engine/liquidity.js` now reports nearest external buy-side and sell-side liquidity pools, distance in price/ATR, ranked target lists, sweep recency and completed-candle sweep evidence.
- `backend/engine/index.js` now builds swing pools and feeds the liquidity map into opportunity detection and Engine output.
- A liquidity raid alone is not a reversal; directional reversal classification requires the subsequent completed-candle confirmation.

## 7. Gemini independent verification
- Updated the Gemini system prompt in `backend/services/gemini.js` with mandatory regime interpretation, liquidity-target audit and counter-thesis requirements.
- Gemini is instructed to use only Engine-provided locations/liquidity, lower qualitative confidence on regime conflict, and avoid treating regime or a sweep as an entry trigger.
- Existing zone ownership and Hybrid confirmation rules are retained.

## 8. Trade lifecycle monitoring
- `backend/services/hybridLifecycleMonitor.js` now monitors validated setups anchored by either a selected Engine zone or selected Engine opportunity.
- Adds one-time `SETUP_INVALIDATED` notifications when a supplied invalidation price/level is crossed.
- Existing TP/SL/entry notifications remain informational only; no broker action is performed.

## Validation performed
- Added regression tests for regime intelligence, liquidity targets, context-aware opportunity ranking, stratified calibration and opportunity-anchored lifecycle invalidation.
- All backend JavaScript files passed `node --check`.
- Passed the standalone Node test suites for regime, liquidity, opportunity detection, probability calibration and Hybrid lifecycle monitoring (18 tests), plus the Engine regression harness (38 checks).
- A full `npm ci` did not complete within the available execution window, so the complete package-level test command could not be run in this environment. Install backend dependencies and run `npm test` before production deployment.

## Not included
- No broker account connector, live account equity, open-position exposure, broker-native execution simulation or automatic order placement was added.
- No claim of profitability or professional-trader outperformance is made. The statistical layer needs real, resolved, out-of-sample trade records before any edge can be established.
