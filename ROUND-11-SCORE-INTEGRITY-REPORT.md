# Round 11 — Score Integrity, Market Context and Regression Corrections

## Baseline and scope

Implemented directly on `SMC-INSTITUTIONAL-UPGRADES-ROUND10-SCORE-FIX.zip`. This is a targeted correction; no trading-engine redesign or publication-flow rewrite was performed.

## Corrections

1. **Gemini score/breakdown consistency**
   - Added `reconcileGeminiScoreBreakdown()` in `backend/services/gemini.js`.
   - When structural qualification caps a valid Gemini score, the original ten categories and 0–2 bounds are retained and excess points are deterministically removed until the breakdown sum equals the final capped score. No points are added.
   - The structural gate remains in place.

2. **Missing and invalid Gemini score handling**
   - Added `normalizeGeminiScore()`; valid zero remains `0`, while null, empty, nonnumeric, negative and over-20 values become `null`.
   - Gemini output no longer uses `parsed.score20 ?? 0` as its final score fallback.
   - An unavailable Gemini response remains `UNAVAILABLE` with a null score; it does not inherit Engine score.

3. **Independent frontend score selection**
   - Added `src/lib/scoreSelection.js` and tests.
   - Engine views select Engine-specific fields; Gemini views select Gemini-specific fields only. Gemini does not fall back to generic `score20` or Engine `score.total`.
   - Updated the Scanner cards, independent analysis panels and score comparison list.

4. **Market-context consistency**
   - `scoreMarketContext()` now returns `total`, `maxScore: 7`, `max: 7` (legacy compatibility), and the three required breakdown fields.
   - The analysis route carries the Engine market-context object in the individual response, Engine system result, waiting result, published candidate and scanner Engine result.
   - Market-context points remain separate from the 20-point setup score and are not passed to publication qualification.

5. **Regression tests**
   - Added bullish, bearish, neutral, conflicting HTF, unknown HTF, no-executable-setup, qualification-isolation and invalidated/mitigated-structure market-context tests.
   - Added Gemini score normalization and structural-cap breakdown consistency tests.
   - Added frontend score-selection scenarios for Engine 6/Gemini 17, Engine 15/Gemini unavailable, and Engine 12/Gemini 0.

## Exact Round 10 → Round 11 file comparison

### Modified existing files (8)

- `backend/engine/scoring.js`
- `backend/engine/scoring.test.js`
- `backend/routes/analysis.js`
- `backend/services/gemini.js`
- `backend/services/geminiQuality.test.js`
- `package.json`
- `src/components/QualityScore.jsx`
- `src/components/Scanner.jsx`

### New files (3)

- `src/lib/scoreSelection.js`
- `src/lib/scoreSelection.test.js`
- `ROUND-11-SCORE-INTEGRITY-REPORT.md`

### Removed files

- None.

Comparison was made against the Round 10 ZIP by SHA-256 hash of each archive entry. No existing Round 10 files were removed.

## Verification actually executed

- `node --test engine/scoring.test.js services/geminiQuality.test.js` — **20 passed, 0 failed**.
- `node --test src/lib/scoreSelection.test.js` — **7 passed, 0 failed**.
- `node --check` on changed backend JavaScript and new score-selection JavaScript files — **passed**.
- `cd backend && npm test` — **149 passed, 1 failed**. The remaining failure is `routes/analysis.route.integration.test.js`, which cannot load because the `express` package is absent (`ERR_MODULE_NOT_FOUND`).
- `cd backend && npm run test:architecture` — **12 passed, 1 failed**, same missing Express dependency.
- `cd backend && npm run test:upgrades` — **73 passed, 1 failed**, same missing Express dependency.
- Backend `npm ci --ignore-scripts --no-audit --no-fund` — **NOT COMPLETED**; command timed out. No dependency versions were changed.
- Root `npm ci --ignore-scripts --no-audit --no-fund` — **NOT COMPLETED**; command timed out.
- `npm run build` — **NOT PASSED**; Vite is unavailable (`vite: not found`) because root dependency installation did not complete.

The JSX files were not independently compiled because the frontend build dependencies were unavailable. Do not interpret the syntax checks of `.js` files as a successful frontend build.

## Safety invariants

- Engine 20-point scoring remains independent of market context.
- The route's existing minimum remains `Math.max(15, ...)`; no lower threshold was introduced.
- Market-context score is informational and is not used by `engineCandidate()` qualification.
- Gemini's score remains independent and cannot replace Engine score.
- Existing deterministic publication qualification and shared publication pathway were not modified.

## Limitations

This round has not been verified against live Gemini, Supabase, Telegram or production deployment. The actual Express route integration test and frontend production build remain unverified because dependency installation timed out and required packages were unavailable in the working environment.
