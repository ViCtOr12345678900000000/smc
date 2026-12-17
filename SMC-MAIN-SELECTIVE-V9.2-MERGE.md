# SMC-MAIN selective V9.2 integration

SMC-MAIN remains the baseline. V9.2 is used only as a source for the capabilities specifically requested.

## Preserved from SMC-MAIN
- Gemini remains an independent analyst/trader and retains its own location discovery and active-zone selection.
- The deterministic SMC Engine keeps its existing role and implementation.
- Engine and Gemini scores remain on the original 0-20 scale; the existing 15/20 Engine threshold is unchanged.
- Countertrend opportunities and their existing rules are untouched.
- Scanner output remains independent for Engine and Gemini; no V9.2 hybrid publication gate or forced agreement layer was imported.

## Selective V9.2 capabilities added

### Phase 1 — Institutional reaction zones and S/R
- Added `backend/engine/institutionalReactionZones.js`.
- The analysis pipeline calculates an independent 4H institutional-zone map and exposes it as `institutionalZones` / `institutionalReactionZones`.
- The V9.2 evidence-weighted structural S/R implementation replaces `backend/engine/srLevels.js`.
- 4H S/R levels are included in the static S/R map and chart overlays.
- Institutional zones are supplemental map data only. They do not gate Gemini's selected location, alter Engine scoring, or suppress countertrend setups.

### Phase 2 — Candlestick patterns
- Added `backend/services/candlestickPatterns.js` and tests.
- Existing price-action analysis now uses the richer deterministic pattern detector while retaining SMC-MAIN's session/time handling and existing score/decision framework.

### Phase 3 — Gemini model manager
- Added `backend/services/geminiModelManager.js` and tests.
- Gemini analysis and scanner workloads have separate model/key routing and can rotate through configured key pools.
- Existing legacy key fallbacks remain supported.
- Optional environment variables:
  - Analysis: `GEMINI_API_KEY_ANALYSIS`, `GEMINI_API_KEYS_ANALYSIS`, `GEMINI_MODEL_ANALYSIS`, `GEMINI_MODELS_ANALYSIS`
  - Scanner: `GEMINI_API_KEY_SCANNER`, `GEMINI_API_KEYS_SCANNER`, `GEMINI_MODEL_SCANNER`, `GEMINI_MODELS_SCANNER`

### Phase 4 — Daily Gemini market map
- Added `backend/services/dailyGeminiMarketMap.js` and tests.
- Gemini's own 4H bullish/bearish reaction-zone selections are saved as a separate daily pair.
- Valid zone boundaries remain locked for the UTC day; a broken side can be replaced without replacing the opposite valid side.
- The daily pair is exposed on the analysis response and drawn as a separate Gemini chart layer. It does not replace Gemini's live active-zone selection.
- Durable persistence across restarts requires the existing Supabase persistence environment/table (`smc_kv`). Without Supabase, the existing persistence adapter falls back to process memory.

## Deliberately not imported
- V9.2 hybrid publication/confirmation gate.
- V9.2 Engine 0-100 score migration or threshold changes.
- V9.2 forced Engine-owned Gemini location selection.
- V9.2 mandatory HTF location gate and expanded trade authorization restrictions.
- V9.2 scanner coupling or forced Engine/Gemini agreement.

## Verification
- Backend `npm test`: passed (27 Engine regression assertions plus 28 Node tests).
- Frontend build was not verified because frontend dependencies were not installed (`vite: not found`). Run `npm ci` and `npm run build` before deployment.
- Live Gemini model availability, API-key quotas, chart rendering with live feed, and Supabase persistence still require deployed-environment verification.
