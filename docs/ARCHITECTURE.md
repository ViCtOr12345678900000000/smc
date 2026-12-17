# Architecture and authority boundaries

## Operating model: Option A

A background orchestrator will continuously scan enabled instruments. It will publish qualified analytical setups when the configured strategy's required evidence is present. There is no requirement for a user to press Scan. The first evaluation phase is signal-only/paper trading.

## Service boundaries

1. **Market data** — provider adapters, timestamp normalization, spread and freshness checks, candle completion, gap/duplicate detection.
2. **Market structure** — deterministic calculations from verified candles: swings, BOS/CHoCH, liquidity, displacement, FVG and institutional locations.
3. **Regime classification** — trend/range/volatility regime, with explicit confidence and unknown state.
4. **Opportunity discovery** — independent strategy-family detectors. A location alone is not a setup.
5. **Probability research** — historical cohort retrieval, sample adequacy, confidence intervals, out-of-sample validation and calibration. Setup quality is not win probability.
6. **Gemini analyst** — contextual interpretation and adversarial thesis challenge. It cannot invent prices, candles, zones or probabilities and cannot override deterministic data-integrity/risk vetoes.
7. **Risk and publication** — validates geometry, costs, invalidation and evidence before publishing. No broker order placement in the initial project.
8. **Evaluation** — immutable signal snapshots and outcome tracking, including MFE/MAE and R-multiple.

## Hard rules

- Only completed candles are eligible for structural confirmation.
- Live price and candle close are distinct fields.
- Missing, stale, malformed or contradictory data blocks new actionable publication.
- Bullish and bearish reaction zones are derived independently; neither is automatically a trade.
- Every detector returns evidence, diagnostics and rejection reasons.
- No fabricated probability. If evidence is inadequate, return `NOT_ESTIMABLE`.
- Gemini is an analyst, not the source of truth for market data or statistical outcomes.
- All signals are paper/simulation records until explicitly approved for a separately designed execution phase.

## Initial instrument universe

XAU/USD, XAG/USD, BTC/USD, ETH/USD, GBP/USD and EUR/USD are the proposed initial set. Provider symbol mapping must be configured per feed before live scanning.

## Timeframe roles

- Context: 1D and 4H
- Intermediate: 1H and 30M
- Setup: 15M and 5M
- Optional execution observation: 1M

The strategy definition, not a global rule, determines which timeframes are required.


## Institutional structure implementation (V0.3)

The deterministic structure service emits swing points, close-based BOS candidates, CHoCH candidates relative to recent swing bias, ATR-relative displacement, three-candle FVG candidates, equal-high/low liquidity pools, wick-through/close-back liquidity sweep events, and a conservative last-opposing-candle order-block candidate. Bullish and bearish reaction-zone candidates are assembled independently. These are descriptive locations/events only; opportunity detectors and risk authorization are separate future services.
