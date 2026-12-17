# Multi-setup SMC Engine implementation

## Opportunity families

The deterministic Engine now evaluates six families on every scan:

1. **Reaction-zone reversal** — interaction with an Engine-owned bullish/bearish reaction-zone band; a touch remains WATCHING until completed-candle rejection.
2. **BOS / breakout retest** — structural break and retest; failed breaks are retained as reversal context.
3. **FVG retracement** — retest of an Engine-detected, unmitigated fair-value gap; only a directional completed-candle close confirms it.
4. **Liquidity-sweep reversal** — a prior swing liquidity raid followed by a reclaim/rejection; the existing exceptional-sweep score/displacement gate remains in force.
5. **Order-block / breaker retest** — a fresh Engine order block rejection, or a previously broken order block that is retested and held from the opposite side.
6. **Trend continuation** — higher-timeframe-aligned trend plus pullback into a fresh Engine OB/FVG and a strong completed candle closing away from the POI in trend direction.

Every family returns `NOT_PRESENT`, `WATCHING`, or `CONFIRMED`, with Engine-owned location/evidence where available. A candidate is not a trade permission.

## Governance and trade flow

- The SMC Engine owns structure, location geometry, OB/FVG/reaction-zone identification and opportunity-family candidates.
- Gemini receives the same Engine opportunity map and may confirm completed-candle price action only at exact Engine-provided locations. It cannot create or alter a location.
- The Hybrid layer can validate a Gemini proposal at either a reaction zone or a confirmed/watching Engine opportunity location, provided the proposed entry is inside the exact Engine band and the selected opportunity ID matches.
- The deterministic Engine's independent release gate requires a completed trigger, a real Engine location and higher-timeframe directional alignment for non-reaction setups. Breakout/retest families additionally require displacement. A sweep reversal retains its existing exceptional score/displacement rule.
- All trade proposals still require valid entry/stop/target geometry, configured minimum R:R (default 2R), Hybrid score threshold, completed-candle evidence and risk approval. No broker order execution is enabled.
- Multiple detectors describing the same move are evidence overlap, not independent confirmations.

## UI

The Unified Hybrid Intelligence panel now displays the six-family opportunity scanner, each family's direction, state, Engine band and evidence. The selected-location check accepts either an Engine zone ID or Engine opportunity ID.

## Modified files

- `backend/engine/opportunityDetectors.js` (new)
- `backend/engine/opportunityDetectors.test.js` (new)
- `backend/engine/index.js`
- `backend/engine/htfLocationGate.js`
- `backend/engine/htfLocationGate.test.js`
- `backend/services/hybridTrader.js`
- `backend/services/hybridTrader.test.js`
- `backend/services/gemini.js`
- `backend/routes/analysis.js`
- `backend/package.json`
- `src/components/QualityScore.jsx`
- `src/App.jsx`

## Verification

- `backend/npm test`: 201 tests passed, zero failures (includes the new opportunity-detector tests).
- Engine regression suite: 38 tests passed.
- `node --check` passed for modified backend JavaScript modules.
- Frontend production build was not run because the source archive has no installed frontend dependencies in this workspace. JSX changes were reviewed but not build-verified here.
