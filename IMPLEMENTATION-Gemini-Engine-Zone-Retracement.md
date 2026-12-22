# Gemini 4H Trend Alignment & Engine-Zone Execution

## Implemented
- The analysis and scanner routes pass the Engine-owned structural zone registry to Gemini as read-only location data.
- Gemini receives Engine reaction zones, support/resistance, order blocks and FVGs, including higher-timeframe static S/R levels.
- Gemini's prompt now prioritises verified 4H structure, trend-aligned retracements, confirmation on the configured confirmation timeframe, and fresh reassessment when a selected zone fails or flips.
- Countertrend setups remain possible but require exceptional evidence; Engine and Gemini verdicts remain independent.
- Gemini-generated reaction-zone/SR maps are suppressed. Gemini must select an exact Engine zone ID and cannot substitute its own boundaries.
- The scanner also builds/passes the Engine registry.
- The chart defaults to Engine zones and colours bullish zones blue (#2563EB) and bearish zones red (#DC2626), including directional S/R, reaction, OB and FVG overlays.
- The Engine score threshold and scoring logic were not changed; the 15/20 threshold remains intact.

## Verification
- `node --check backend/routes/analysis.js` — passed.
- `node --check backend/services/gemini.js` — passed.
- Engine regression suite — 27/27 passed.
- Backend Node test suite, including new Engine-zone-map tests — 31/31 passed.
- Full Vite production build was not verified: dependency installation did not complete in this environment, so `vite` was unavailable. No production/live Gemini, Render, Supabase or Vercel test was performed.

## Deployment note
This is a source ZIP only. It has not been pushed to GitHub or deployed to Render/Vercel. Keep existing production environment secrets in Render/Vercel; no `.env` file is included.
