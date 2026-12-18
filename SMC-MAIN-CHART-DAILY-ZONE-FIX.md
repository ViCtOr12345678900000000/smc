# SMC-MAIN Chart & Daily Reaction-Zone Fix

- Instrument selection (including scanner/open-signal navigation) resets the chart to 4H.
- The duplicate page-level timeframe control is removed; the chart toolbar is the single timeframe selector.
- The unsupported 15m chart button is removed. Supported chart frames are 30m, 1H and 4H.
- On instrument/timeframe load, the chart fits the full fetched candle history instead of showing only the latest 150 candles.
- Gemini chart reaction overlay shows at most one bullish and one bearish 4H reaction zone. If a daily map is returned, only its saved pair is drawn; raw intraday candidates and duplicate registry zones are not stacked on top.
- Gemini returns a complete valid saved Supabase daily pair unchanged. It still performs its independent signal analysis; only the daily map is locked.
- Gemini analysis remains anchored to 4H through the existing App hook. Chart zoom is a display setting and does not change Gemini's backend candle input.

## Important verification
The existing daily-map break detector is not wired to a live completed-4H-candle monitor in this codebase. This update therefore does not automatically replace a saved zone after a market break. That requires a separate monitored invalidation workflow.

## Daily-zone invalidation monitor (added)
- Each backend analysis/scanner pass now checks the saved daily map against the latest 4H candles before any existing-signal early return.
- A bullish side is marked BROKEN only after the two latest fresh, completed 4H closes are below the zone's lower boundary by the ATR/price buffer. A bearish side uses the mirrored rule above the upper boundary.
- Stale fallback candles and unfinished candles are ignored.
- Only the broken side becomes eligible for replacement. The opposite valid side remains locked for the UTC day.
- If a side breaks, the current pass bypasses the prior-confirmed fast return and requests a fresh Gemini analysis so the broken side can be reassessed.
- This is scan-triggered monitoring: it runs whenever the backend analysis/scanner invokes `generateSignal`; it is not a standalone background timer and does not guarantee detection if no scan runs after the 4H candles close.
- Durable zone state still requires the Supabase `smc_kv` migration and valid Supabase environment variables. Without them, the existing persistence layer falls back to process memory.
