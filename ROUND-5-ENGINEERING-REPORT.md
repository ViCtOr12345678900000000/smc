# Round 5 — Targeted Engineering Corrections and Verification

## Scope

Round 5 was applied to the supplied `SMC-INSTITUTIONAL-UPGRADES-ROUND4-FINAL.zip`. This is an additive correction round, not a rebuild. No frontend source files were modified and no existing files were removed.

## Corrections

### 1. Publication recovery and history idempotency

- `backend/services/signalPublisher.js` now treats trade-history recording as a required publication phase. A publication cannot be marked published when the history handler is missing or history recording fails.
- History writes use the stable opportunity ID as the trade row ID. The existing history writer upserts by `id`, so recovery after “history write succeeded, state update failed” can safely repeat the write without creating another history row.
- Recovery now processes `CLAIMED`, `HISTORY_FAILED`, `PUBLISHED` and `DELIVERY_PENDING` rows. It resumes history recording where needed and independently resumes incomplete notification channels.
- `backend/services/persist.js` adds recovery-lease acquisition and channel-specific leases. Fencing tokens prevent a stale worker from updating a publication or channel after a newer worker has taken ownership.
- `backend/supabase/v9_publication_recovery_fencing_migration.sql` adds the history state, publication lease, Telegram lease, website lease and atomic Postgres RPC functions. V7 and V8 migrations were not edited.

Key locations:
- `backend/services/signalPublisher.js`: lines 3–30 (fenced state updates and delivery); 34–54 (channel completion); 57–88 (claim/history/publish); 91–130 (recovery).
- `backend/services/persist.js`: lines 117–157 (claim and publication recovery lease); 159–195 (delivery lease and fenced update); 197–200 (recoverable-state query).
- `backend/supabase/v9_publication_recovery_fencing_migration.sql`: lines 3–20 (new columns and legacy state normalization); 22–35 (publication recovery claim); 37–65 (channel lease); 67–112 (fenced updates and grants).

### 2. Website duplicate-broadcast bypass

- The confirmed Gemini route now sends the signal through `publishConfirmedGeminiSignal()` and then the shared durable publisher.
- The separate `broadcastAlert(finalResult, symbol)` call was removed from the confirmed trade path.
- The existing `broadcastAlert` helper was retained; it was not used elsewhere as a confirmed trade publisher in this route.
- Website and Telegram dispatch remain in the shared publisher, after the durable opportunity claim.

Key locations:
- `backend/routes/analysis.js`: imports at line 25; recovery wiring around lines 171–184; confirmed Gemini publication around line 534.
- `backend/routes/confirmedPublication.js`: lines 1–6.
- `backend/routes/confirmedPublication.test.js`: route-path regression tests and source assertion.

### 3. Stable structural opportunity identity

- `stableOpportunityId()` no longer uses entry, stop-loss or changing market price in its identity fingerprint.
- Identity is based on normalized symbol, timeframe, direction, setup category, structural zone ID or deterministic zone bounds/type, zone origin timestamp, and trigger event timestamp/type when available.
- When trigger timestamps are absent, deterministic zone structure remains sufficient. When neither a stable zone nor trigger event is available, identity derivation throws and publication is suppressed rather than inventing a random or time-dependent key.
- `engineCandidate()` now derives identity from the active structural zone, setup category and trigger evidence. The current-price fallback was removed.
- Gemini carries the Engine opportunity identity into the shared publisher.

Key locations:
- `backend/services/persist.js`: lines 88–114.
- `backend/routes/analysis.js`: lines 128–137.
- Regression coverage: `backend/services/persist.test.js` and `backend/services/signalPublisher.test.js`.

### 4. Durable schema status and fail-closed behavior

- Persistence status distinguishes memory-only, configured-but-unverified, connected-without-publication-schema and operational publication persistence.
- `verifyPersistenceConnection()` checks the publication table and required columns, not only the unrelated key/value table.
- Publication claims fail closed when durable Supabase publication storage is not configured. Process-memory deduplication is not treated as cross-process protection.
- V9 migration is additive. Apply it after V8 before deploying this backend.

Key locations:
- `backend/services/persist.js`: lines 16–33 (status and schema verification); lines 117–144 (durable claim).
- Migration: `backend/supabase/v9_publication_recovery_fencing_migration.sql`.

## Round 5 file changes

### Modified existing files (7)

1. `backend/package.json`
2. `backend/routes/analysis.js`
3. `backend/services/persist.js`
4. `backend/services/persist.durable.test.js`
5. `backend/services/persist.test.js`
6. `backend/services/signalPublisher.js`
7. `backend/services/signalPublisher.test.js`

### New files (4)

1. `backend/routes/confirmedPublication.js`
2. `backend/routes/confirmedPublication.test.js`
3. `backend/supabase/v9_publication_recovery_fencing_migration.sql`
4. `ROUND-5-ENGINEERING-REPORT.md`

No files were removed. The original archive contained 131 files; Round 5 contains those 131 plus 4 new files (135 total).

## Test results

Executed against the Round 5 backend source:

| Command | Passed | Failed | Skipped |
|---|---:|---:|---:|
| `cd backend && npm test` | 113 | 0 | 1 |
| `npm run test:architecture` | 11 | 0 | 1 |
| `npm run test:upgrades` | 54 | 0 | 1 |

The one skipped test in each command is the Express HTTP route-level test. The backend dependency installation did not complete in this environment, so Express was not installed. The source-level assertion that the direct `broadcastAlert(finalResult, symbol)` call is absent did run. The Express route test is included in all three test scripts and will execute once backend dependencies are installed.

The 27-test core SMC regression suite also passed as part of `npm test`.

JavaScript syntax checks passed for all modified and new backend JavaScript files.

### Installation and frontend build

- Backend `npm ci --ignore-scripts --no-audit --no-fund` timed out.
- Backend offline install could not complete: npm reported `ENOTCACHED` for `ws-8.23.1.tgz`.
- Root `npm ci --ignore-scripts --no-audit --no-fund` timed out.
- `npm run build` was attempted and failed with `sh: 1: vite: not found` (exit code 127), because the root dependency installation did not complete.
- Vite remains declared in the existing root package configuration and lockfile. No frontend dependency files or source files were modified.

## Remaining limitations

1. **Live Supabase validation was not performed.** Database behavior was tested with mocked PostgREST responses. The V9 migration and its SQL functions have not been applied to a live Supabase project in this environment. Apply V9 after V8, then run a live schema and concurrency test before production deployment.
2. **Express route-level HTTP test was skipped** because backend dependency installation timed out and Express was unavailable. The test is present and wired into the test scripts.
3. **Live Gemini and Telegram delivery were not tested.** No production credentials were available.
4. **Exactly-once external notification delivery cannot be guaranteed.** Telegram's send-message API does not provide a transaction with the database publication record. If Telegram accepts a message and the backend crashes before recording success, a retry may send it again. The same acknowledgement gap exists for WebSocket clients: `DISPATCHED` means the server broadcast call completed, not that every browser received or displayed the alert. Durable claims, channel leases, fencing tokens and retries prevent concurrent duplicate workers, but cannot eliminate this external side-effect ambiguity.
5. **Frontend build remains unverified** until a clean root dependency installation succeeds.

## Production-readiness assessment

**CONDITIONAL PASS for the targeted backend corrections; not fully production-ready.** The automated backend tests passed with one dependency-related route test skipped. Live Supabase migration/connection, live external delivery and a successful clean frontend build remain necessary before production certification.
