# Reaction-zone coverage fix

## What changed
- The 4H detector now checks for a close-confirmed BOS anywhere inside a multi-candle displacement leg, not only on the final candle. This prevents later continuation candles from hiding an earlier valid BOS.
- Historical displacement is measured against ATR from immediately before that impulse, reducing false negatives when an instrument's volatility changes over the lookback window.
- The Engine always returns a 4H map object when history is short, with explicit diagnostics, rather than returning `null` and making the chart appear broken.
- Engine intelligence carries the detector diagnostics to the Market Workbench.
- The chart explains when no bullish/bearish zone qualifies and shows which side is missing. It does not fabricate zones or substitute S/R.
- Support/resistance remains a separate optional chart layer; reaction zones remain the primary default layer.

## Files modified
- `backend/engine/institutionalReactionZones.js`
- `backend/engine/institutionalReactionZones.test.js`
- `backend/engine/index.js`
- `backend/services/hybridTrader.js`
- `src/components/ChartPanel.jsx`

## Verification
- Backend test suite passed.
- Frontend production build was not run because root `node_modules` are not present in this archive.
