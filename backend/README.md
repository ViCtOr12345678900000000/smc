
## V0.5 — Opportunity Discovery Engine

Implemented eight independent deterministic candidate detectors: liquidity-sweep reversal, BOS retest, CHoCH/MSS reversal, FVG retracement, order-block retest, breaker-block retest, trend continuation and range breakout. The endpoint `POST /api/opportunities/discover` accepts completed OHLC candles and optionally a supplied regime; by default it classifies the supplied candles first. Every output is explicitly `CANDIDATE_NOT_AUTHORIZED`; this phase does not create entry/SL/TP levels or probabilities. Candidate heuristics are discovery rules only and must be researched with chronological backtests, out-of-sample testing and execution-cost assumptions before use.

## V0.5 — Opportunity Discovery Engine

Implemented eight independent deterministic candidate detectors: liquidity-sweep reversal, BOS retest, CHoCH/MSS reversal, FVG retracement, order-block retest, breaker-block retest, trend continuation and range breakout. The endpoint `POST /api/opportunities/discover` accepts completed OHLC candles and optionally a supplied regime; by default it classifies the supplied candles first. Every output is explicitly `CANDIDATE_NOT_AUTHORIZED`; this phase does not create entry/SL/TP levels or probabilities. Candidate heuristics are discovery rules only and require chronological backtests, out-of-sample testing and execution-cost assumptions before use.


## Gemini (V0.7)
Set `GEMINI_API_KEY` and optionally `GEMINI_MODEL`. Check `GET /api/gemini/status`; submit verified evidence to `POST /api/gemini/analyse`. Gemini is an analyst only, never probability authority or trade authorization. See `../../docs/GEMINI_INTELLIGENCE.md`.


## V1.4 Multi-timeframe synchronization

`GET /api/market-data/multi-timeframe/sync?symbol=BTCUSD&timeframes=5m,15m,1h,4h`

Returns completed-candle snapshots for the requested timeframes, a common as-of timestamp, per-timeframe freshness and integrity diagnostics, missing required timeframes, and a fail-closed `publicationAllowed` flag. By default, all requested timeframes are required and data older than two timeframe intervals is stale. Override the required set with `required=...`. This endpoint provides synchronization diagnostics; it does not yet change scanner strategy evaluation to consume a synchronized multi-timeframe context.


## V1.4 Multi-timeframe synchronization

`GET /api/market-data/multi-timeframe/sync?symbol=BTCUSD&timeframes=5m,15m,1h,4h`

Returns completed-candle snapshots for requested timeframes, a common as-of timestamp, per-timeframe freshness and integrity diagnostics, missing required timeframes, and a fail-closed `publicationAllowed` flag. By default, all requested timeframes are required and data older than two timeframe intervals is stale. Override the required set with `required=...`. This endpoint provides synchronization diagnostics; scanner strategy evaluation is not yet wired to consume a synchronized multi-timeframe context.


## V1.7 Backtesting & calibration research

`POST /api/backtesting/evaluate` accepts chronologically timestamped resolved trade observations. Each record must include `timestamp`, `outcome` (`WIN` or `LOSS`), `grossR`, `riskDistance`, and optional non-negative `spreadCost`, `slippageCost`, and `commissionCost` expressed in the same price units as `riskDistance`. It returns a chronological train/holdout evaluation, net-of-cost holdout statistics, cohort breakdowns, calibration diagnostics, and expanding-window walk-forward folds.

This is a research evaluator, not a strategy optimizer or live probability publisher. It does not create historical predictions or infer missing costs. Supply genuinely point-in-time predictions and independently resolved trades.


## V1.8 Gemini independent thesis challenge

See `../docs/V1.8-GEMINI-INDEPENDENT-THESIS-CHALLENGE.md`. Use `POST /api/gemini/challenge` for the independent review workflow. Gemini remains non-authorizing and has no probability authority.


## V1.9 scanner optimization

- Scanner skips structural/opportunity analysis when a market's latest completed candle has not changed. It still obtains a fresh provider snapshot to verify that no new completed candle arrived.
- Periodic scanning uses a bounded, round-robin market batch (`PTI_MAX_MARKETS_PER_CYCLE`, default `6`) so a large configured universe does not starve later symbols/timeframes.
- Completed stream candles enqueue only their matching configured symbol/timeframe; duplicate queued events are coalesced and debounced per market.
- Scanner status exposes snapshot counts, unchanged skips, analyses, event coalescing, errors, latency, queued markets and cached markets.
- Gemini endpoints deduplicate identical successful context for `PTI_GEMINI_CACHE_TTL_MS` (default 300000 ms) and rate-limit changed context per instrument/timeframe using `PTI_GEMINI_COOLDOWN_MS` (default 60000 ms). Set `forceAnalysis: true` in the request body only when an intentional override is required.
- Gemini gating is in-memory and per backend process. It is not a distributed rate limiter; multi-instance deployment requires shared persistence.

V1.9 remains signal-only/paper-evaluation. Scanner analysis is still dependent on configured providers and valid feed/quote health. No broker execution was added.

## Render runtime

The server binds to `0.0.0.0` and honors Render's injected `PORT`. Health endpoints: `/api/health/live` (liveness) and `/api/health/ready` (startup/shutdown readiness). `/api/deployment/diagnostics` reports sanitized configuration only. Configure the Render health check as `/api/health/ready`.

The service remains paper-only. The default `PTI_STORAGE_DRIVER` is `json`; JSON storage is single-instance and may be ephemeral on Render. PostgreSQL is opt-in and requires `DATABASE_URL` only if explicitly selected. Never paste credentials into logs or source files.
