# Round 12 — Targeted score integrity corrections

Baseline: `SMC-INSTITUTIONAL-UPGRADES-ROUND11-CORRECTED.zip`

## Corrections

1. `src/lib/scoreSelection.js`
   - Accepts `score20` / `score.total` for Gemini only when the record explicitly identifies itself as Gemini.
   - Supports the actual detailed-analysis API shape (`system: GEMINI`, `signalOrigin: GEMINI`, `score20`).
   - Supports nested `systems` and `systemResults` records.
   - Never falls back from a missing Gemini score to an Engine score.
   - Rejects whitespace-only strings, booleans, non-finite values and scores outside 0–20.
   - Adds `identifyScoreSystem()` for ownership-aware application displays.

2. `backend/services/gemini.js`
   - Rejects whitespace-only strings and coercible non-number types in `normalizeGeminiScore()`.
   - Preserves genuine numeric zero and numeric-string zero.

3. `src/App.jsx`
   - Routes score labels through the ownership-aware selector.
   - Unknown system ownership displays unavailable rather than guessing Engine/Gemini.
   - Uses independent Engine/Gemini scores for overview ranking.

4. `src/components/QualityScore.jsx`
   - Uses the corrected selector for both panels.
   - Displays the Engine evidence breakdown as well as Gemini's evidence breakdown.

5. `src/pages/DualSystemDashboard.jsx`
   - Uses system-specific score selection for evaluation averages, latest snapshots, evaluation rows and trade ledger rows.
   - Unknown trade origin no longer receives a guessed score.

6. `src/pages/HistoryPage.jsx`
   - Uses identified system ownership for score values; does not silently substitute a generic zero or the other system's score.

7. `src/components/AlertBell.jsx`
   - Maps alert scores using the identified owning system.

8. Tests
   - Added detailed-analysis Gemini API-shape, missing-score, genuine-zero, invalid-value and nested-response independence cases.
   - Added Gemini normalization tests for whitespace and boolean values.

## Safety invariants

- No Engine scoring categories or weights changed.
- No Gemini scoring categories or weights changed.
- No market-context points were added to executable setup scoring.
- The 15/20 Engine qualification threshold was not changed.
- No publication qualification, risk validation, deduplication, fencing or recovery code was modified.

## Verification

Passed:
- `npm run test:score-integrity` — 12 passed, 0 failed.
- `node --test src/lib/scoreSelection.test.js backend/services/geminiQuality.test.js backend/engine/scoring.test.js` — 33 passed, 0 failed.
- `cd backend && node --test services/geminiQuality.test.js` — 9 passed, 0 failed.
- `cd backend && npm test` — 150 passed, 1 failed. The only failure is `routes/analysis.route.integration.test.js`, which cannot resolve `backend/node_modules/express/index.js` because the supplied dependency directory is incomplete.
- `node --check backend/services/gemini.js` — passed.
- `node --check src/lib/scoreSelection.js` — passed.

Not verified:
- Frontend production build: NOT RUN successfully; Vite is absent. Root `npm ci --offline` failed with `ENOTCACHED` for `react-router-dom@6.30.1`. An online backend `npm ci` attempt timed out. No dependency versions or lockfiles were changed.
- Analysis route integration: NOT RUN successfully because Express is missing from the supplied backend dependency directory.

No live Gemini, Supabase, Telegram or production deployment test was performed.
