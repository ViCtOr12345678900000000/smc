# Independent Audit Corrections — SMC Institutional Upgrades

## Scope and baseline

Corrections were applied to the delivered `SMC-INSTITUTIONAL-UPGRADES-FINAL.zip` project. Existing SMC strategies, Gemini integration, market-data paths, Telegram paths, and unrelated chart/UI components were retained. The chart panel and unrelated UI files were not changed.

## Findings addressed

### 1. Breaker Block live publication — corrected
- Added `BREAKER_BLOCK_RETEST` to the deterministic independent-trigger allowlist via `backend/engine/publicationQualification.js`.
- The route now accepts a confirmed breaker retest as independent trigger evidence, subject to the same score, directional, regime, risk/reward, and freshness-distance checks as other engine candidates.

### 2. Gemini deterministic risk control — corrected in the publication paths
- Gemini remains active as the AI confirmation and signal source; it was not removed or replaced.
- Both analysis and scanner publication paths now require a same-direction, confirmed deterministic Engine candidate.
- The deterministic gate checks the Engine's institutional score threshold, Gemini's finite entry/SL/TP1, positive risk/reward, minimum 2R, blocked market regimes, and continuation/direction restrictions.
- Gemini candidates failing the deterministic gate are downgraded to `TESTING` and are not added to trade history or sent to Telegram as confirmed trades.

### 3. Institutional regime restrictions — strengthened
- The main SMC engine now hard-rejects executable entries in `RANGING`, `CONSOLIDATING`, and `UNKNOWN` regimes instead of merely deducting score.
- Countertrend qualification is additionally constrained at the publication gate. A countertrend candidate must have reversal evidence and a reversal regime; a simple 1H retracement against the 4H trend cannot pass.
- Scanner engine evaluation now receives the computed 4H bias, 4H/1D candles, and previous-day/week liquidity levels rather than running its 1H engine with a neutral context.
- Added tests for bearish-HTF/bullish-pullback and bullish-HTF/bearish-pullback rejection.

### 4. Recovery factor — corrected
- Maximum drawdown is now tracked in both percent and account-currency terms.
- Recovery factor is calculated as net monetary profit divided by maximum monetary drawdown. It no longer divides currency profit by percentage drawdown.
- Added unit tests for consistent units and zero/invalid drawdown.

### 5. Backtest execution model — strengthened
- Added explicit `MARKET`, `BUY/SELL LIMIT`, and `BUY/SELL STOP` handling.
- Market orders fill at the next candle open; limit orders require a retracement touch; stop orders require a breakout through the stop price.
- Gap-aware fill prices are recorded. Trade R is calculated using actual fill-to-stop risk, not just the planned entry.
- Ambiguous same-candle SL/TP cases remain conservatively stop-first.

### 6. Backtest outcome reporting — corrected
- Reports now distinguish gross execution outcome from net outcome after costs.
- The `outcome` used by win rate and grade/group breakdowns is derived from net P&L after costs, so a gross TP that becomes negative after costs is consistently reported as a net loss.
- `grossOutcome` is retained separately for transparency.

### 7. Duplicate publication — strengthened
- Added durable publication claims through the existing `smc_kv` Supabase store using insert/ignore-duplicate semantics and a primary-key identity.
- Both Engine and Gemini publication paths use stable signal identities; repeated scanner/analysis evaluations should not re-publish the same event.
- In-memory claim fallback remains for local development when Supabase is not configured.

## Files modified

1. `backend/routes/analysis.js` — breaker allowlist; shared Gemini deterministic gate in analysis and scanner; stable publication IDs; durable dedupe calls; scanner passes higher-timeframe context.
2. `backend/engine/index.js` — hard regime no-trade gate and diagnostics.
3. `backend/engine/backtestSimulation.js` — explicit market/limit/stop execution and fill-price handling.
4. `backend/engine/backtestSimulation.test.js` — replaced/expanded tests for all entry order types and conservative exits.
5. `backend/services/backtest.js` — monetary drawdown/recovery factor, actual-fill R, and net outcome classification.
6. `backend/engine/performanceMetrics.js` — shared recovery-factor calculation.
7. `backend/services/persist.js` — durable once-only signal publication claim.
8. `backend/services/persist.test.js` — duplicate claim regression test.
9. `backend/package.json` — includes new regression suites in the backend test command.

## New files

1. `backend/engine/publicationQualification.js` — reusable breaker trigger and Gemini deterministic qualification checks.
2. `backend/engine/publicationQualification.test.js` — breaker, Gemini gate, regime and countertrend tests.
3. `backend/services/backtest.test.js` — recovery-factor unit tests.

## Verification performed

- `node --check routes/analysis.js` — passed.
- `node --check engine/index.js` — passed.
- `node --check services/persist.js` — passed.
- `node --check services/backtest.js` — passed.
- `npm test` from `backend/` — passed: 27 core regression checks plus 65 Node tests; 92 total, 0 failures.
- Frontend build attempted with `npm run build` from project root — not completed: `vite: not found`.
- `npm ci --ignore-scripts --no-audit --no-fund` was attempted but timed out in this environment; frontend dependencies were therefore not available for a build.

## Remaining limitations — do not interpret as fully production verified

1. Full HTTP-level end-to-end tests of the live Express analysis route, scanner, websocket/browser alerts, and Telegram delivery were not run. The new tests exercise the shared qualification and execution logic, not live external services.
2. Supabase was not configured in the test environment. The duplicate-claim test verifies the in-memory fallback only. Cross-instance durability depends on the production `smc_kv` table having `key` as its primary key and the service credentials being permitted to insert. This must be verified against the deployed Supabase project.
3. Gemini and market-data provider calls were not made with production credentials; no live market session or Telegram delivery was tested.
4. Frontend production build remains unverified because Vite dependencies could not be installed in this environment.
5. Historical backtest metrics are simulations, not evidence of profitability. Slippage/spread assumptions remain configurable approximations, and OHLC bars cannot reveal true intrabar order sequence.

## Verdict

**CONDITIONAL PASS for the audited code corrections and backend regression suite. NOT a production sign-off.** The identified code paths were corrected and the available backend suite passes, but deployed Supabase atomic-claim behavior, live provider/Telegram flows, full route-level integration, and the frontend build still require environment-backed verification.
