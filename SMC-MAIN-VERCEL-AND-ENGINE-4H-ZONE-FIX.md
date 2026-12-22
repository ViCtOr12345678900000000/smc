# SMC-MAIN — Vercel refresh and Engine 4H reaction-zone fix

## Vercel direct-refresh routing

- Explicitly declares the Vite framework, `npm run build`, and `dist` output directory.
- Retains a catch-all rewrite to `/index.html`, so extensionless client-side React Router routes are served by the SPA entry point on direct refresh.
- This file must be at the Vercel project's configured Root Directory. If Vercel Root Directory points at a nested folder, the settings must be aligned with the folder containing this `vercel.json` and `package.json`.

## Engine 4H reaction zones

- The main `/api/analysis` route now runs `detectInstitutional4HReactionZones` directly on the fetched `h4Candles`, independent of the selected entry timeframe and Gemini response.
- Adds `institutionalZones`, `institutionalReactionZones`, and detector diagnostics to the analysis response.
- Persists the Engine-owned institutional zones in the existing REACTION zone registry alongside Engine reaction zones.
- The chart's Engine source can now read the top-level `analysis.institutionalZones` payload and draw the bullish and bearish sides when each qualifies.
- Bumps the analysis cache namespace so old cached responses without these fields are not reused.

## Important detection behaviour

The detector intentionally does not invent a missing side. A side is returned only when its 4H candles meet the existing displacement, close-confirmed BOS, origin-candle, premium/discount, and unmitigated-by-later-close rules. `institutionalZones.diagnostics` now exposes `missingDirections`, `rejectedBySide`, and `noZoneReason` so an absent bullish or bearish zone can be diagnosed from the API response.

## Verification limits

- Source-level integration and syntax checks are required before deployment.
- This patch cannot change the Vercel dashboard's Root Directory setting. Verify it points to the directory containing this `vercel.json` and the root `package.json`.
- A successful build/deploy and a direct-refresh test on the live Vercel domain are still required to prove production behaviour.
