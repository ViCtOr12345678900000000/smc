# Probability Trading Intelligence (PTI)

Current release: **V2.3**.

PTI is a signal-research and paper-evaluation system. It does not execute broker orders. Market-data availability depends on provider configuration and instrument coverage; unconfigured feeds must remain visibly unavailable rather than being simulated.

## V1.6 additions
- Strategy-specific evidence definitions for all eight opportunity families.
- Tri-state evidence evaluation (`true`, `false`, missing/unknown).
- `WAITING`, `REJECTED`, and `VALIDATED_FOR_FURTHER_REVIEW` outcomes.
- Hard rejection for invalidated setups, failed evidence, and directional conflicts.
- No invented probability, entry, stop-loss, or take-profit levels.

See `docs/V1.6-STRATEGY-CONFIRMATION.md` for the methodology and API contract.

## Backend
```bash
cd backend
npm install
cp .env.example .env
npm test
npm run dev
```

API endpoints include `/api/strategies/definitions` and `/api/strategies/validate`.

## Operating boundaries
- Statistical probability remains separate from deterministic strategy validation.
- Strategy validation does not authorize a trade.
- Trade authorization remains a separate downstream paper-only gate.
- No live broker execution is enabled.


V1.9 adds Gemini independent thesis challenge and deterministic evidence-reference auditing. See `docs/V1.9-GEMINI-INDEPENDENT-THESIS-CHALLENGE.md`.


## V2.0 system integration
See [V2.0 integration and deployment readiness](docs/V2.0-SYSTEM-INTEGRATION-READINESS.md). The system exposes `/api/system/readiness`, `/api/system/diagnostics`, and `/api/system/evaluate-candidate`. Production readiness remains blocked pending database, lifecycle, provider, deployment, and operational validation.

## V2.1 — Trade lifecycle and scanner integration

The scanner now records newly discovered candidates as `DISCOVERED`, then moves them to `WAITING_FOR_CONFIRMATION` until strategy evidence and explicit trade levels are supplied. The lifecycle evaluator tracks entry activation and TP/SL/expiry outcomes from completed candles only. It never creates entry, stop-loss, take-profit, or probability values. If stop and target are both touched within one OHLC candle, the evaluator resolves conservatively as stop-first.

Lifecycle evaluation endpoint: `POST /api/scanner/opportunities/:id/evaluate-lifecycle` with `{ "tradeLevels": { "entry": 100, "stopLoss": 95, "takeProfit": 110 }, "candles": [...] }`. The example levels are illustrative only; use verified levels for the relevant instrument. Optional `expiresAt` accepts an ISO timestamp. This endpoint records paper-evaluation state only; it does not place broker orders.


## V2.2 PostgreSQL persistence

PTI now supports a PostgreSQL-backed opportunity store, including Supabase PostgreSQL. JSON remains the default for local development. To switch, set `PTI_STORAGE_DRIVER=postgres` and provide `DATABASE_URL`; the backend initializes the versioned schema in `backend/migrations/001_initial_persistence.sql` at startup. Opportunity records and lifecycle events are committed transactionally. Keep the connection string in the deployment secret manager and never commit it. This migration does not automatically migrate an existing JSON file: export/import must be performed deliberately before switching storage. Broker execution remains disabled. See `docs/V2.2-POSTGRES-PERSISTENCE.md`.

Current release: **V2.2**. PostgreSQL persistence is optional and is not activated until `PTI_STORAGE_DRIVER=postgres` and a valid `DATABASE_URL` are supplied to the backend.


## V2.3 — Frontend integration

The React/Vite dashboard now consumes the backend API and provides Command Centre, Market Data Explorer, Opportunity Register and lifecycle events, Probability Lab, Gemini status, and System Readiness views. Scanner start/stop/manual-cycle controls are connected to the backend. Dashboard data refreshes every 15 seconds. The frontend uses relative `/api` paths by default so a same-origin deployment requires no new environment variables; Vite proxies API calls to `http://localhost:4000` during local development. A separate API origin can be supplied at build time using `VITE_API_BASE_URL`. See `frontend/README.md`.

The dashboard does not invent prices, trade levels, probabilities, or records. It exposes no broker execution controls. PostgreSQL remains optional; the existing JSON default and all current Render environment variables remain unchanged by this release.


## V2.4 Telegram notifications

Set `TELEGRAM_BOT_TOKEN` and `TELEGRAM_CHAT_ID` to enable Telegram event notifications. Both are optional; without both values notifications are safely skipped. Check configuration and delivery metrics at `GET /api/notifications/status`. Discovery and waiting-for-confirmation events are emitted by the scanner; lifecycle evaluations emit state-change notifications. Duplicate events are suppressed in-process for 24 hours. Delivery is best-effort and does not affect scanner decisions or trade authorization. No broker execution is performed.

## V2.5 — Render deployment readiness

V2.5 adds Render-friendly runtime binding, liveness/readiness endpoints, sanitized deployment diagnostics, startup environment validation, HTTP timeouts and graceful shutdown. It does not deploy or modify any hosted service.

For a Render Web Service using the repository root:

- Build: `cd frontend && npm install && npm run build && cd ../backend && npm install`
- Start: `cd backend && npm start`
- Health check path: `/api/health/ready`

Render supplies `PORT` automatically. The default storage driver remains `json`; this is single-instance storage and may not persist across ephemeral instance replacement. PostgreSQL remains an explicit opt-in. Existing Render variables, including `SUPABASE_SERVICE_ROLE_KEY`, are not renamed or changed by this release.

See `docs/V2.5-RENDER-DEPLOYMENT-READINESS.md` before deployment.


## V2.6 — Live Market Connectivity

Adds provider health and real-candle connectivity probes. See `docs/V2.6-LIVE-MARKET-CONNECTIVITY.md`. Connectivity diagnostics do not authorize trading or establish tradability.

## V2.7 — Historical Evaluation & Paper-Trading Assessment

V2.7 adds `POST /api/paper-trading/observations` and `GET /api/paper-trading/summary`. Paper observations are validated for chronology, unique IDs, resolved outcomes, probability range and non-negative transaction costs. The journal is atomic local JSON (`PTI_PAPER_JOURNAL_PATH`, default `./data/paper-trades.json`); it is single-instance and not yet migrated into PostgreSQL. Research results never authorize forward probabilities or live execution. See `docs/V2.7-HISTORICAL-EVALUATION-PAPER-ASSESSMENT.md`.
