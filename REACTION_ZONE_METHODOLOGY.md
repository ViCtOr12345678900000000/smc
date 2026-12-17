# 4H Institutional Reaction-Zone Methodology

The SMC Engine's 4H reaction map is generated from completed 4H OHLC candles only. Gemini is not a zone source and cannot create or move these locations.

For each direction, the detector:

1. Scans up to the latest 180 completed 4H candles.
2. Groups up to three consecutive directional candles into a displacement leg and checks net movement, directional body and efficiency against ATR.
3. Requires the displacement close to break a fully formed prior swing high (bullish) or swing low (bearish), with the preceding close on the other side of that swing.
4. Locates the final opposing origin candle immediately before the displacement leg.
5. Uses the origin candle's high/low as the base zone and merges only a nearby FVG formed within the same displacement leg.
6. Measures Premium/Discount against the 50-candle dealing range ending before the displacement began. Bullish origins must be in Discount; bearish origins must be in Premium.
7. Rejects the zone if any later completed 4H candle closes inside it or closes through its distal boundary. Wick-only tests do not count as close-based mitigation.
8. Publishes the newest valid unmitigated bullish zone and newest valid unmitigated bearish zone independently. Neither is a trade signal by itself.

The Engine zone object is the sole geometry source for the chart and Hybrid authoritative-location panel. The chart renders the full low-to-high price band and its boundaries; Hybrid and Gemini consume the same zone ID and boundaries. Price touching a zone is not trade confirmation; completed lower-timeframe price action and all risk gates are still required.

Diagnostics include candidate counts and rejection reasons so a missing zone can be explained rather than silently fabricated.
