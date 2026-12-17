# V0.5 Opportunity Discovery

## Contract
`POST /api/opportunities/discover` accepts `{symbol, timeframe, candles, options?, regime?}`. If `regime` is omitted, the endpoint computes a rule-based regime from the same candle series. Candles are normalized; unfinished and malformed candles are excluded. The detector additionally requires strictly increasing timestamps and a configurable minimum candle count.

## Eight candidate families
1. Liquidity sweep reversal — wick breaches a confirmed swing and the completed candle closes back inside.
2. BOS retest — a prior completed close breaks a confirmed swing and the latest candle retests/holds that level.
3. CHoCH/MSS reversal — a close-based break opposes the recent swing-sequence bias.
4. FVG retracement — price revisits a recent three-candle imbalance.
5. Order-block retest — price revisits the last opposing candle identified before ATR-relative displacement.
6. Breaker-block retest — a prior broken swing level is reclaimed/lost on a completed close.
7. Trend continuation — regime directional bias, pullback proxy and directional close agree.
8. Range breakout — completed close breaks the prior lookback range with minimum ATR-relative body.

## Critical limitations
These are initial candidate heuristics, not institutionally verified patterns and not trade instructions. Some families are deliberately conservative and may return no candidates. The first implementation does not yet maintain full historical zone mitigation state, multi-timeframe confluence, volume/order-flow, news, spread, execution costs, or strategy-specific lifecycle. It must not be interpreted as validated edge. Each family needs independent chronological backtesting and parameter sensitivity analysis. No win probability, entry, stop or target is emitted.
