# SMC 4H Institutional Reaction-Zone Update

## What changed

1. The existing live 60/40 market-analysis score is preserved. It remains an evidence score, not win probability or trade permission.
2. The 4H Engine reaction-zone detector now requires a completed-candle structure break, a strong directional displacement candle, and the final opposing origin candle before that displacement.
3. A nearby, directionally aligned three-candle FVG is included in the zone boundaries when it is adjacent to the origin.
4. Bullish zones must be in Discount and bearish zones must be in Premium relative to the 50-candle dealing range at the displacement event.
5. A later completed 4H close entering the zone or closing through its distal boundary marks the origin as mitigated; wick-only contact does not consume the zone under this rule.
6. The Engine no longer promotes generic support/resistance or swing candidates into reaction zones when the institutional-origin criteria are not met. S/R remains a separate category.
7. Chart rendering now uses a translucent filled price band with explicit upper and lower boundaries. It no longer represents the reaction zone only with a midpoint line.
8. The Hybrid Intelligence authoritative-location card receives the exact same Engine zone object and boundaries used by the chart. Gemini is instructed to treat the boundaries and Engine evidence as immutable.

## Important behaviour

A symbol may legitimately show no bullish or bearish reaction zone if no qualifying, fresh 4H origin exists. This is intentional; the Engine must not invent a zone to keep the dashboard populated. Support/resistance can still appear separately as S/R, but it is not relabelled as a reaction zone.

The score continues to update from the nearest valid Engine reaction zone when one exists; otherwise it can use a valid Engine S/R location as the informational reference. Signal authorization remains subject to location, completed-candle confirmation, geometry, R:R, Hybrid validation and risk vetoes.
