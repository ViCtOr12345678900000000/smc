# Institutional SMC upgrades — implementation report

Base: `smc-main 2.zip` (latest project archive supplied before implementation)

## Phase 1 — core intelligence

### Breaker Block execution
- Added deterministic failed-order-block detection: the source OB must be broken by a completed close, price must return to the broken zone, and the retest must close on the new directional side.
- Tracks source OB, break index, retest time, freshness, and invalidation. A decisive close back through the invalidation edge removes the breaker.
- Integrated retested breakers into the live SMC engine's setup selection, entry/SL/TP geometry, score inputs, diagnostics, candidate map, and API result.
- Updated the public `findBreakerBlocks()` API to use the same integrated detector.

### Institutional market regime
- Added trend strength, directional bias, pullback/continuation phase, potential reversal, volatility expansion, consolidation, and accumulation/distribution candidate labels.
- The live analysis and scanner paths pass actual higher-timeframe candles and use the higher-timeframe engine's regime bias when its direct setup direction is neutral.
- Added continuation-first directional gating: countertrend candidates are not promoted unless sweep plus displacement reversal evidence is present. Regime and HTF suitability affect the institutional score.

### Advanced liquidity
- Added ATR-tolerant swing liquidity pools, equal-high/equal-low clustering, internal/external pools, previous-day/week high/low levels, sweep-vs-close-through breakout classification, inducement candidates, and nearest opposing liquidity targets.
- Analysis and scanner paths pass previous day/week levels into the engine.
- Backtesting builds historical prior-day/week levels per candle and resamples only completed higher-timeframe bars, avoiding future-bar leakage.

## Phase 2 — scoring and validation

### Institutional entry scoring
- Added a weighted 20-point rubric: HTF alignment (3), regime suitability (2), structure (2), liquidity sweep (2), zone quality (2), FVG confluence (2), displacement (2), entry confirmation (2), target space (1), and risk/reward (2).
- Qualification threshold is 15/20. Countertrend without independent reversal evidence remains a hard rejection.
- Retains the prior heuristic score as `legacyHeuristicScore` for side-by-side comparison in backtest trade records and the trade table.

### Performance analytics and validation
- Backtest now reports profit factor, expectancy, average win/loss, streaks, recovery factor, setup/regime breakdowns, instrument/timeframe summaries, chronological 70/30 holdout results, and three expanding-window replay folds.
- Added configurable round-trip spread/slippage/commission assumptions expressed in R; defaults are 0.03R spread, 0.02R slippage, and 0R commission.
- Corrected minimum-RR filtering to use the actual TP1 exit R:R.
- Corrected entry-candle simulation: once entry is touched, that candle is evaluated; if SL and TP are both touched, SL is counted first conservatively.
- Expanded Backtest and Analytics views with these diagnostics and cross-run instrument/timeframe comparisons.
- Aligned the backtest route timeframe allowlist with the actual supported setup timeframes: 1H, 4H, 1D, 1W.

## Files changed / added

- `backend/engine/index.js` — integrates breakers, regime, liquidity, continuation gate, weighted score, diagnostics.
- `backend/engine/zones.js` — routes public breaker detection through integrated breaker logic.
- `backend/engine/regime.js` — regime phases, strength and directional classification.
- `backend/engine/scoring.js` — weighted institutional scoring function.
- `backend/engine/institutionalIntelligence.js` — breaker and advanced liquidity algorithms (new).
- `backend/engine/historicalLiquidity.js` — historical prior-period levels and completed HTF resampling (new).
- `backend/engine/performanceMetrics.js` — performance aggregation helpers (new).
- `backend/engine/backtestSimulation.js` — conservative candle-level fill/exit simulation (new).
- `backend/routes/analysis.js` — supplies HTF regime and prior-period liquidity context.
- `backend/services/signalEngine.js` — supplies HTF regime and prior-period liquidity context to scanner engine.
- `backend/services/backtest.js` — score, HTF, historical liquidity, costs, execution simulation, analytics and validation.
- `backend/routes/backtest.js` — setup timeframe and cost validation.
- `backend/package.json` — includes new regression test files in the backend test script.
- `src/pages/BacktestPage.jsx` — performance, validation and legacy/new score presentation.
- `src/components/Analytics.jsx` — expanded backtest and cross-run analytics.
- New tests: `backend/engine/institutionalIntelligence.test.js`, `historicalLiquidity.test.js`, `performanceMetrics.test.js`, `backtestSimulation.test.js`, `scoring.test.js`.

## Verification

- Backend test suite: **53 passed, 0 failed**.
- `node --check` passed for all modified backend JavaScript files.
- TypeScript parser syntax checks passed for `BacktestPage.jsx` and `Analytics.jsx`.
- Live provider/API end-to-end tests were not run because they require the user's provider credentials and external market-data services.
- A Vite production build could not be run in this environment: frontend dependencies were not installed, and dependency installation timed out. JSX syntax was checked, but a production bundle still needs to be confirmed in an environment with the project's npm dependencies installed.

## Interpretation limits

- A holdout and walk-forward replay are validation diagnostics, not proof of profitability. The walk-forward folds do not optimize parameters.
- Default costs are transparent R-based placeholders and should be calibrated to the user's broker, instrument, and execution conditions.
- No real-market profitability claim is made. Historical replay quality depends on the available candle history and its timestamp/completeness quality.
