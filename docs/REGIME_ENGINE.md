# Market Regime Intelligence — V0.4

## Purpose
Classify completed-candle price behaviour into directional trend, directional consolidation, or sideways conditions, and separately characterize recent volatility as normal, expansion, or compression.

## Classifications
- `BULLISH_TREND`, `BEARISH_TREND`: regression slope normalized by ATR and directional efficiency both clear configured thresholds.
- `BULLISH_CONSOLIDATION`, `BEARISH_CONSOLIDATION`: trend criteria are not met, but the second half of the observation window has a directional mean-price drift relative to ATR.
- `SIDEWAYS`: neither trend nor directional consolidation criteria are met.
- Volatility is independently labelled `EXPANSION`, `COMPRESSION`, or `NORMAL` by comparing recent true range with a rolling ATR baseline.

## Important limitations
This is a deterministic, price-derived regime classifier. It does not establish institutional accumulation or distribution. Those labels require additional evidence (for example, reliable volume/order-flow context and validated methodology) and are intentionally not asserted in V0.4. `confidence` is a bounded heuristic classification-strength field, not a win probability and not a calibrated statistical confidence interval. It must never be displayed as trade probability.

The classifier requires a minimum completed-candle sample and returns `INSUFFICIENT_DATA` rather than guessing. It does not use unfinished candles after normalization. Regime transitions are calculated by comparing two separately classified windows; a single current snapshot cannot establish a transition.

## API
`POST /api/regime/analyze`

```json
{
  "symbol": "XAUUSD",
  "timeframe": "1H",
  "candles": [{"time": 0, "open": 1, "high": 2, "low": 0.5, "close": 1.5}],
  "previousCandles": []
}
```

`candles` must contain enough completed OHLC bars (default 40). Optional `options`: `lookback`, `atrPeriod`, `trendSlopeThreshold`, `trendEfficiencyThreshold`, `expansionThreshold`, `compressionThreshold`.

The response includes status, regime, directional bias, volatility, metrics, reasons, and an optional transition object. Metrics are descriptive inputs, not probabilities.

## Validation
Synthetic tests cover insufficient data, persistent bullish/bearish trends, and transition validity. These are unit tests only; live-market classification quality still requires replay/backtesting across instruments and regimes.
