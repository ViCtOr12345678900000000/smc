# Round 8 — Targeted Corrections Report

This is a targeted correction of the Round 7 archive. No frontend files, trading thresholds, strategy modules, or Supabase migrations were changed.

## Corrections

1. `backend/engine/zoneIdentity.js`
   - Added canonical validation for numeric epoch seconds, epoch milliseconds, and parseable date strings.
   - Malformed, negative, empty, and out-of-range timestamps are no longer accepted as reliable event timestamps.
   - `stableCandleIdentity` falls back to contextual identity only when the timestamp is not valid and the existing context uniqueness rules pass.
   - `stableZoneId` applies the same validation to `originTime`.

2. `backend/services/persist.js`
   - `stableOpportunityId` now canonicalizes and validates zone-origin and trigger timestamps.
   - Boundary-only zones are rejected unless accompanied by a valid structural origin or valid trigger event.
   - A zone ID without a valid origin or trigger is also rejected rather than treated as sufficient proof of an event.
   - Invalid trigger timestamps no longer qualify as event identity.
   - Distinct origin times remain distinct even when symbol, timeframe, direction, category, and zone boundaries match.

3. `backend/engine/zoneIdentity.test.js`
   - Added malformed timestamp rejection, timestamp normalization, distinct-origin, and identical-OHLCV/different-timestamp regression tests.

4. `backend/services/persist.test.js`
   - Replaced the old boundary-only identity expectation with fail-closed behaviour.
   - Added malformed trigger and distinct structural-origin regression tests.

5. `backend/services/persist.durable.test.js`
   - Updated the durable-claim fixture to include a valid structural origin, matching the stricter production identity contract.

6. `backend/routes/analysis.route.integration.test.js`
   - Expanded the actual Express route test to exercise same-opportunity Engine/Gemini deduplication, a genuinely different opportunity, fail-closed behaviour when durable persistence is unavailable, and Telegram failure/recovery without repeating successful website delivery or trade history.
   - The test imports the real `analysis.js` router, uses the real `stableOpportunityId` implementation and the real shared publication pipeline. Persistence and external delivery boundaries remain mocked.

## Verification

- SMC regression suite: 27/27 passed.
- Backend automated tests excluding the Express route integration test: 131 passed, 0 failed, 0 skipped.
- Architecture tests excluding the Express route integration test: 12 passed, 0 failed, 0 skipped.
- Upgrade tests excluding the Express route integration test: 71 passed, 0 failed, 0 skipped.
- Targeted zone identity and persistence tests: 19 passed, 0 failed.
- Syntax checks for all six modified JavaScript files: 6/6 passed.

The following could not be completed in this environment:

- Backend `npm ci --ignore-scripts --no-audit --no-fund`: timed out after 300 seconds.
- Root `npm ci --ignore-scripts --no-audit --no-fund`: timed out after 300 seconds.
- Full `npm test`, `npm run test:architecture`, and `npm run test:upgrades`: each fails when loading `backend/routes/analysis.route.integration.test.js` because Express is not installed (`ERR_MODULE_NOT_FOUND`). The route test is no longer silently skipped; it fails explicitly.
- Root `npm run build`: failed with `vite: not found` (exit 127).

Therefore the expanded actual Express route test is implemented but has NOT been executed successfully. No live Supabase, Telegram, or Gemini integration was performed. This archive should not be described as fully production-verified until dependency installation succeeds and the Express route test passes.

## Scope preservation

- No frontend files changed.
- No trading score threshold, RR requirement, HTF requirement, regime restriction, or Engine/Gemini authority logic changed.
- No publication recovery implementation or Supabase migration changed.
- No files removed.
