# V0.9 — Autonomous Scanner & Opportunity Monitoring

## Scope

V0.9 adds a continuous scanner orchestrator, per-symbol/timeframe cycle execution, fail-closed market-data checks, opportunity deduplication, persistent candidate tracking, event history, scanner health/status and start/stop/manual-cycle API controls.

The scanner operates in `OPTION_A_SIGNAL_ONLY_PAPER_EVALUATION`. It does not place broker orders and does not turn discovered candidates into confirmed trades. A candidate remains a discovery record until later probability, Gemini and authorization stages supply valid evidence.

## API

- `GET /api/scanner/status` — scheduler state, configured universe, last cycle and recent errors.
- `POST /api/scanner/start` — start interval scanning; returns HTTP 503 if a real market-data service or instrument universe is not configured.
- `POST /api/scanner/stop` — stop scheduled scanning.
- `POST /api/scanner/cycle` — request one cycle for diagnostics.
- `GET /api/scanner/opportunities?state=DEVELOPING&limit=100` — list tracked opportunities.
- `GET /api/scanner/events?limit=100` — recent discovery/lifecycle events.

## Configuration

See `backend/.env.example`: `PTI_INSTRUMENTS`, `PTI_TIMEFRAMES`, `PTI_SCAN_INTERVAL_MS`, and `PTI_STATE_PATH`.

A real provider adapter is intentionally not configured in this release. The server therefore refuses to start the autonomous scheduler. Fixture data is test-only and must never be represented as live market data.

## Persistence and deployment limits

The initial `OpportunityStore` uses atomic JSON-file replacement and is suitable for a single backend process. It deduplicates repeated detections by candidate ID and records observation counts and events. Before multi-instance or production deployment, replace it with PostgreSQL transactions and enforce unique candidate IDs at the database layer.

## Current limitations

- No production market-data provider is wired in.
- No automatic lifecycle invalidation model is enabled yet; the store supports state transitions, but robust invalidation requires strategy-specific rules and price-path monitoring.
- Scanner discovery is not the same as trade authorization.
- No calibrated forward probability is created by the scanner.
- No broker execution is implemented.
