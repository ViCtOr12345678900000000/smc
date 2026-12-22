# Round 6 Engineering Correction Report

## Scope

Round 6 is a targeted correction based on the Round 5 archive. No application rebuild or frontend redesign was performed.

## 1. Stable structural reaction-zone identity

Added `backend/engine/zoneIdentity.js`.

- Lines 12-23: `stableCandleIdentity()` uses provider timestamps where available; otherwise it uses a deterministic OHLCV signature. Array position is never used.
- Lines 26-34: `stableZoneId()` hashes symbol, timeframe, direction, zone type, candle identity and structural boundaries/anchor. It returns `null` when no structural identity can be established.

Updated zone generation:

- `backend/engine/marketLocations.js` lines 30-49: support/resistance cluster IDs use a structural anchor candle and anchor price, not cluster array indexes.
- `backend/engine/marketLocations.js` lines 67-99: bullish/bearish reaction-zone IDs use symbol, timeframe, direction, zone type, origin candle identity and zone boundaries. `originIndex` remains diagnostic metadata only; it is not part of the ID.
- `backend/engine/marketLocations.js` lines 123-134: symbol is passed into market-location identity generation.
- `backend/engine/srLevels.js` lines 111-115 and 131-136: static S/R cluster IDs now use stable pivot-candle identity and structural anchor information.
- `backend/engine/institutionalReactionZones.js` lines 123 and 178-188: institutional 4H reaction-zone IDs now use origin and BOS candle identities plus structural boundaries, not `originIndex` or `breakIndex`.
- `backend/engine/reactionZone.js` lines 1 and 32-47: generic fallback reaction-zone IDs are structural; the old array-index fallback was removed. Zones with insufficient structural information are safely omitted.
- `backend/engine/index.js` line 166 and `backend/services/signalEngine.js` lines 278-283: symbol is passed to zone builders.
- `backend/routes/analysis.js` lines 317, 328, 347, 369, 575, 585, 588 and 620: symbol/timeframe context is passed in both analysis and scanner paths.

Opportunity fingerprints continue to be built by the existing `stableOpportunityId()` in `backend/services/persist.js`. They now consume the stable structural zone identifiers. No source-specific ENGINE/GEMINI namespace was introduced, and changing live price or execution prices does not change the fingerprint.

## 2. Legacy V8/V9 SENDING lease migration

Added `backend/supabase/v10_legacy_delivery_lease_recovery_migration.sql`.

- Lines 5-11: idempotently ensures channel lease columns exist.
- Lines 16-20: marks only Telegram `SENDING` rows with a NULL lease expiry as expired.
- Lines 22-26: performs the equivalent backfill for website `SENDING` rows.
- Lines 28-29: adds a recovery index.

The migration preserves opportunity IDs, delivery state, lease owners/tokens, error details and other history. A non-NULL lease expiry is not overwritten, so a potentially active lease remains intact. Running V10 again is safe: already-backfilled rows no longer match the `IS NULL` condition. V7, V8 and V9 files are unchanged. Apply V10 after V9.

## 3. Route test improvement

Added `backend/routes/analysis.route.integration.test.js`. It imports and mounts the actual `backend/routes/analysis.js` router in Express and mocks provider/database boundaries while retaining the real route and shared publication implementation. The test checks Engine publication, Gemini's subsequent same-opportunity attempt, website and Telegram counts, and trade-history count.

The actual route test is included in `npm test`, `test:architecture` and `test:upgrades`. It could not execute in this environment because Express dependencies could not be installed; it is reported as skipped, not passed. The previous imitation Express test in `confirmedPublication.test.js` was removed and replaced with direct gate/source assertions.

## 4. Test results

Executed against the Round 6 working tree:

| Command | Passed | Failed | Skipped |
|---|---:|---:|---:|
| `cd backend && npm test` | 127 | 0 | 1 |
| `npm run test:architecture` | 12 | 0 | 1 |
| `npm run test:upgrades` | 68 | 0 | 1 |

The core SMC regression suite separately reported 27/27 passed. The command totals overlap and must not be added together.

The one skipped test in each command is the actual Express analysis-route integration test. Exact skip reason: Express was unavailable because backend dependency installation timed out. No other tests were skipped.

JavaScript syntax checks passed for all 12 modified/new backend JavaScript files.

## 5. Dependency and frontend build results

- Backend `npm ci --ignore-scripts --no-audit --no-fund` timed out in the environment.
- An offline retry failed with `ENOTCACHED` for `ws-8.23.1.tgz`, confirming the required package was not available in the local npm cache.
- Root `npm ci --ignore-scripts --no-audit --no-fund` also timed out.
- Root `npm run build` was attempted and failed with `sh: 1: vite: not found` because installation did not complete.
- Root `package.json` declares Vite (`^5.4.8`) and root `package-lock.json` locks Vite `5.4.21`. Neither root dependency file was changed.

## 6. Supabase validation limitations

The V10 SQL was checked by regression tests for additive/idempotent DDL and representative legacy-row backfill behavior. It was not executed against a live Supabase/PostgreSQL database because credentials and a database connection were unavailable. Live migration compatibility remains unverified.

## 7. File change inventory

### Modified existing files (9)

1. `backend/engine/index.js`
2. `backend/engine/institutionalReactionZones.js`
3. `backend/engine/marketLocations.js`
4. `backend/engine/reactionZone.js`
5. `backend/engine/srLevels.js`
6. `backend/package.json`
7. `backend/routes/analysis.js`
8. `backend/routes/confirmedPublication.test.js`
9. `backend/services/signalEngine.js`

### Newly created files (7)

1. `backend/engine/reactionZone.test.js`
2. `backend/engine/zoneIdentity.js`
3. `backend/engine/zoneIdentity.test.js`
4. `backend/routes/analysis.route.integration.test.js`
5. `backend/supabase/v10_legacy_delivery_lease_recovery.test.js`
6. `backend/supabase/v10_legacy_delivery_lease_recovery_migration.sql`
7. `ROUND-6-ENGINEERING-REPORT.md`

### Removed files

None.

### Unrelated modifications

None identified. No frontend files were modified.

## 8. Remaining limitations and verdict

The Round 6 code corrections address the unstable index-based reaction-zone/SR identifiers and the legacy NULL delivery-lease recovery defect. Existing recovery/fencing implementation was not redesigned. Deterministic Engine qualification thresholds and Gemini's supporting role were not changed.

However, the real Express route integration test remains unexecuted due missing dependencies, V10 has not been applied to a live database, and the frontend build remains unverified due installation timeout.

**Verdict: CONDITIONAL PASS for the targeted code corrections; not a full production-readiness certification.**
