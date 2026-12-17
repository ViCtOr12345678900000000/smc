# V9.1 — 4H zone display coverage and chart overlay persistence

## Changes
- The Engine continues to detect strict institutional 4H reaction zones using its existing displacement, close-confirmed BOS, premium/discount and mitigation rules.
- If a direction has no qualifying institutional zone, the Engine now supplies a clearly labelled provisional structural reference band based on the recent completed 4H extreme and a 0.25 ATR width.
- Provisional bands are exposed for chart/context display only (`candidateOnly: true`, `quality: PROVISIONAL_STRUCTURAL`). They are not added to the Engine's strict `reactionZones` list or `activeZone`, and the Hybrid trade-location eligibility filter excludes `candidateOnly` zones.
- ChartPanel reads the display-only zone collection and labels provisional zones as `PROVISIONAL · NOT TRADE-ELIGIBLE`.
- Chart overlay visibility is persisted in localStorage across timeframe changes and reloads. Reaction zones are on by default and cannot be accidentally disabled by the chart's individual toggle or bulk-hide action.

## Files changed
- `backend/engine/index.js`
- `backend/services/hybridTrader.js`
- `src/components/ChartPanel.jsx`
- `backend/engine/engine4hZoneMap.test.js`

## Validation
- 34 targeted backend tests passed, covering the 4H map, institutional zone detector and Hybrid trade governance.
- Frontend production build was not run because Vite dependencies are not installed in this environment (`vite: not found`).

## Important limitation
A provisional structural band is not evidence of an institutional order block or confirmed reaction. If the API has fewer than two usable completed 4H candles, or no usable ATR can be derived, a reliable two-sided 4H band cannot be calculated until more data arrives.
