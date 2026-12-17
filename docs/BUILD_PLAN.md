# Build plan

## Phase 1 — foundation (started)
- Clean repository and service boundaries.
- Candle integrity primitives and tests.
- Initial statistical estimator and tests.
- Health/diagnostic API.

## Phase 2 — market data
- Choose and configure provider(s) for each asset class.
- Implement historical backfill, streaming/polling, candle aggregation and feed-health monitoring.
- Verify timestamps, market sessions, spread, gaps and duplicate handling.

## Phase 3 — deterministic market intelligence
- Structure, liquidity, displacement, FVG, OB, supply/demand and independently derived 4H bullish/bearish reaction zones.
- Regression fixtures and visual spot checks.

## Phase 4 — regimes and setup families
- Regime classifier with an explicit unknown state.
- Build each setup family independently, beginning with liquidity-sweep reversal, BOS retest, MSS reversal and trend continuation.
- Record every candidate and every rejection reason.

## Phase 5 — probability research
- Historical cohort matching and leakage-safe labels.
- Chronological train/validation/test splits and walk-forward tests.
- Costs/slippage and calibration checks.
- Do not publish numeric probability until validation gates pass.

## Phase 6 — Gemini and authorization
- Structured, bounded analyst input/output.
- Adversarial thesis challenge.
- Deterministic risk/publication vetoes.

## Phase 7 — continuous scanner, dashboard and paper evaluation
- Background scheduler, deduplication and rate limits.
- Signal journal, lifecycle tracking, Telegram notifications.
- One-week paper evaluation with daily diagnostics.

No phase is considered complete merely because the UI renders. Each phase requires tests and observable runtime diagnostics.

## Phase 2 — market data intelligence (provider-neutral foundation complete)
Implemented:
- Provider adapter contract and explicitly offline fixture provider.
- UTC timeframe definitions and lower-to-higher timeframe aggregation.
- Completed-candle filtering before analysis.
- Feed-health checks for stale data, gaps, duplicates, and insufficient history.
- Bid/ask spread validation.
- UTC session classification.
- Market-data snapshot service and a status endpoint that reports provider-not-configured.
- Tests for aggregation, candle completion, feed health, spread checks, sessions and fail-closed publication gating.

Still required before Phase 2 is operationally complete:
- Select providers for FX/metals and crypto (may be different providers).
- Implement provider-specific REST history and live quote/stream adapters.
- Confirm provider timestamp units, candle semantics, symbol mapping, rate limits and licensing.
- Add reconnect/backoff, persistent candle storage, backfill and provider failover policy.
- Validate live snapshots against independent chart/feed references.

No live provider credentials have been assumed or embedded. Fixture data is explicitly non-live and cannot authorize trading signals.

## Phase 4 — regime classifier foundation (V0.4 delivered)
- Deterministic slope/ATR and directional-efficiency classification.
- Separate volatility expansion/compression assessment.
- Explicit insufficient-data and invalid-data states.
- Optional comparison of previous/current windows for transition detection.
- Tests for directional regimes, insufficient data and transition validity.

Remaining: replay validation across real historical instruments/timeframes, parameter sensitivity analysis, and richer regime labels only when the required evidence (including reliable volume/order-flow where applicable) is available.
