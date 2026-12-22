# Round 3 — Independent Audit Corrections Report

## Scope

This round starts from `SMC-INSTITUTIONAL-UPGRADES-AUDIT-CORRECTED.zip` and addresses the 11 findings in the second independent audit. Existing application architecture and unrelated frontend components were left unchanged.

## Corrections made

1. **Undefined `engineGate` reference — corrected.** `backend/routes/analysis.js` now uses the actual `geminiGate.pass` result in the failure explanation. An architecture regression test asserts that the undefined identifier is absent.
2. **Gemini deterministic risk enforcement — strengthened.** `backend/engine/publicationQualification.js` now requires a confirmed same-direction Engine candidate, the minimum Engine score, an allowed regime, no directional/location gate, and valid Engine-owned entry/SL/TP geometry with correctly oriented levels and at least 2R. Gemini's proposed price levels are not used for publication. `backend/routes/analysis.js` uses Engine entry, stop, targets, RR and score for both analysis and scanner Gemini publication. Gemini remains the independent analysis/confirmation source.
3. **Higher-timeframe institutional location — strengthened.** `backend/engine/regime.js` detects a lower-timeframe retracement against the higher-timeframe trend and labels the phase `TREND_PULLBACK`. `backend/engine/index.js` requires a matching 4H institutional zone touch and completed directional rejection for pullback continuation and countertrend reversal qualification. The analysis and scanner paths now pass detected 4H institutional zones into the engine. Synthetic bearish-4H/bullish-1H and bullish-4H/bearish-1H tests verify that no entry is produced before the required higher-timeframe reaction.
4. **Breaker freshness — corrected.** `backend/engine/institutionalIntelligence.js` measures freshness from the retest candle, not the break candle. It records `retestIndex`, `barsSinceRetest` and `retestTime`.
5. **Breaker mitigation/invalidation — corrected.** Breakers now record `mitigated`, `mitigationIndex`, `invalidated`, `invalidationIndex` and lifecycle status (`RETESTED`, `MITIGATED`, `INVALIDATED`). The engine only considers fresh, retested, non-mitigated and non-invalidated breakers for a trigger.
6. **Liquidity targets — integrated into target construction.** `backend/engine/index.js` now selects the nearest valid directional liquidity target or opposing S/R obstacle and uses it in TP1 construction. A nearby obstacle that does not permit the required 2R causes the setup's geometry to fail rather than being ignored. TP2 is placed beyond TP1. A target-selection regression test was added.
7. **Scoring grades/unknown HTF — corrected.** `backend/engine/scoring.js` now uses A+ 18–20, A 15–17, B 12–14 and C below 12; the old D grade is removed. Unknown HTF alignment receives zero points, not an unearned point. Regression tests updated.
8. **Durable duplicate claims — strengthened and made explicit.** `backend/services/persist.js` no longer treats an anon key as sufficient for server-side durable publication claims. With a Supabase secret/service-role key, claims use atomic inserts into `smc_signal_publications` with a composite primary key and `resolution=ignore-duplicates`. Without those credentials, persistence reports `PROCESS_MEMORY_ONLY`; local duplicate suppression is process-local and is not represented as restart-safe or cross-instance-safe. `backend/supabase/v7_persistence_migration.sql` now creates the table and grants access only to `service_role`. The migration must be applied in the user's Supabase project before deployment to obtain durable cross-instance behaviour.
9. **Architecture test command — corrected.** Added the missing `backend/services/independence.test.js`; `npm run test:architecture` now runs successfully.
10. **Publication integration coverage — expanded.** A shared `backend/services/signalPublisher.js` now orchestrates one publication claim followed by history, Telegram and website broadcast. Engine and Gemini publication in `backend/routes/analysis.js` use this shared path. Tests cover duplicate suppression, claim failure, history/Telegram/website side effects and Gemini publication using Engine-owned risk levels. These are integration tests with mocked adapters, not live Telegram/Supabase/browser tests.
11. **Frontend production build — still unverified.** `npm ci --no-audit --no-fund` timed out during dependency installation. A subsequent `npm run build` failed with `vite: not found` because the install did not complete. No unrelated frontend component or chart-panel file was changed.

## Files modified

1. `backend/engine/index.js` — higher-timeframe institutional reaction gate, retracement wait gate, active breaker filtering, directional liquidity target selection and target-based TP geometry, additional diagnostics.
2. `backend/engine/institutionalIntelligence.js` — breaker freshness, mitigation and invalidation lifecycle.
3. `backend/engine/institutionalIntelligence.test.js` — breaker lifecycle, target selection and both HTF retracement guard tests.
4. `backend/engine/publicationQualification.js` — Engine-owned risk geometry and confirmed Engine candidate enforcement for Gemini publication.
5. `backend/engine/publicationQualification.test.js` — deterministic risk geometry and Gemini bypass regression tests.
6. `backend/engine/regime.js` — lower-timeframe retracement detection and pullback phase classification; ATR now uses the requested recent period.
7. `backend/engine/scoring.js` — consistent C grade below 12 and zero points for unknown HTF alignment.
8. `backend/engine/scoring.test.js` — unknown HTF and grade regression tests.
9. `backend/engine/test.js` — grade expectation updated to C below 8.
10. `backend/package.json` — test suite includes architecture, persistence and signal-publication tests.
11. `backend/routes/analysis.js` — fixed undefined gate reference, passed 4H zones into Engine, made Engine risk levels authoritative for Gemini in analysis and scanner, shared publisher integration.
12. `backend/services/persist.js` — service-role-only durable claim configuration, atomic composite-key publication claims and explicit persistence status.
13. `backend/services/persist.test.js` — memory-only persistence status assertion.
14. `backend/supabase/v7_persistence_migration.sql` — atomic signal-publication table and service-role-only grants.

## New files

1. `backend/services/independence.test.js` — architecture regression checks; fixes `test:architecture`.
2. `backend/services/persist.durable.test.js` — mocked PostgREST atomic claim behaviour.
3. `backend/services/signalPublisher.js` — shared deduplicated publication orchestrator.
4. `backend/services/signalPublisher.test.js` — history, Telegram, website broadcast, duplicate and Engine-owned Gemini risk tests.

## Test results

- `cd backend && npm test` — **27 engine regression checks passed**, plus **88 Node tests passed**, zero failures. **115 total checks passed.**
- `cd backend && npm run test:architecture` — **6 passed, 0 failed**.
- `find backend -type f -name '*.js' ... | xargs node --check` — all backend JavaScript syntax checks passed.
- Mocked durable publication test verifies the composite-key endpoint and ignore-duplicates header. It does not replace a live Supabase concurrency test.

## Remaining limitations / deployment requirements

- Apply `backend/supabase/v7_persistence_migration.sql` in the actual Supabase project and configure `SUPABASE_URL` plus `SUPABASE_SECRET_KEY` or `SUPABASE_SERVICE_ROLE_KEY`. Until then, publication deduplication is process-memory-only and does not survive restarts or coordinate multiple instances.
- Live Supabase concurrency, real Gemini API, real market-data provider, Telegram delivery and browser/WebSocket alert delivery were not exercised because credentials/services were not available in this environment.
- Full Express route import/runtime testing could not be run because backend dependencies (including `express`) were not installed; `npm ci` timed out. Syntax and isolated/integration-adapter tests passed.
- Frontend production build remains unverified because frontend dependency installation timed out and Vite was unavailable.
- Synthetic higher-timeframe tests verify the no-entry-before-location guard. Live market replay should still verify positive entries after actual 4H institutional zone reactions.

## Verdict

**CONDITIONAL PASS.** The code-level defects and deterministic qualification gaps in this round have been addressed and covered by automated tests. Production sign-off is withheld until the Supabase migration/credentials are configured, dependency installation and frontend build succeed, and live provider/Telegram/website integration is exercised.
