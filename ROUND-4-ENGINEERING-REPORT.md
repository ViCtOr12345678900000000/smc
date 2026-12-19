# SMC Institutional Upgrades — Round 4 Engineering Report

## Scope
Targeted corrections were applied to the Round 3 archive. Existing application architecture, SMC strategies, Gemini integration, APIs, scanner, trade history, backtesting, analytics, and frontend source were retained. No existing files were removed.

## Corrections

1. **HTF direction normalization**
   - Added `backend/engine/direction.js` to normalize BUY/BULLISH, SELL/BEARISH, neutral and unknown labels independent of case.
   - Integrated normalization into `backend/engine/index.js` and `backend/routes/analysis.js`.
   - Unknown/unavailable HTF values do not receive alignment credit and cannot be treated as an evidenced countertrend direction. Neutral remains a distinct neutral state.
   - Regression coverage: `backend/engine/direction.test.js`.

2. **Breaker mitigation classification**
   - `backend/engine/institutionalIntelligence.js` measures candle penetration into the breaker boundaries after the retest; boundary grazes of 5% or less are treated as non-meaningful.
   - Exposes `mitigationStatus` (`FRESH`, `PARTIALLY_MITIGATED`, `FULLY_MITIGATED`, `INVALIDATED`), `mitigationDepth`, `mitigationIndex`, and independent `retestFresh`.
   - `backend/engine/index.js` allows recent fresh/partial breakers to remain eligible, but excludes fully mitigated and invalidated breakers.
   - Regression coverage is in `backend/engine/institutionalIntelligence.test.js`.

3. **Cross-origin opportunity deduplication**
   - `backend/services/persist.js` derives a stable opportunity fingerprint from symbol, timeframe, side and either the Engine event identity or deterministic entry/SL fallback.
   - Both ENGINE and GEMINI use the same `opportunity_id`; the database unique index is independent of `signal_origin`.
   - Engine event identity is passed to Gemini analysis and scanner publication in `backend/routes/analysis.js`.

4. **Publication state and delivery recovery**
   - `backend/services/signalPublisher.js` separates claim/history publication from Telegram and website channel state.
   - Delivery channels use conditional leases; stale `SENDING` states can be recovered after a process restart. Retry does not re-record trade history.
   - `backend/routes/analysis.js` runs a 30-second recovery worker when durable persistence is available.
   - Website state is named `DISPATCHED`, not `DELIVERED`, because the current WebSocket protocol has no client acknowledgement.

5. **Supabase migration and status**
   - Added `backend/supabase/v8_opportunity_publication_migration.sql`. Apply this migration before deploying the new backend code.
   - The migration adds the opportunity unique index, payload and per-channel state columns while retaining existing V7 rows.
   - Persistence reports `SUPABASE_CONFIGURED_UNVERIFIED` until a successful database request; it does not infer connectivity from environment variables alone.

6. **Integration coverage**
   - Added mocked service-level Engine/Gemini/scanner-to-publication tests and failure/recovery tests.
   - Supabase HTTP behavior is mocked. No live Supabase, Gemini, Telegram or WebSocket provider integration was available in this environment.

7. **Frontend build**
   - Root `package.json` declares Vite as a dev dependency and `package-lock.json` contains the locked Vite package (5.4.21). The root package and lockfile dependency declarations match.
   - A clean `npm ci` attempt timed out in this environment. Consequently `npm run build` could not execute and returned `vite: not found` because `node_modules` was not installed. No frontend source or layout files were modified.

## Verification results

- `cd backend && npm test`: 27 core regression checks passed; 104 Node tests passed; 0 failed; 0 skipped.
- `cd backend && npm run test:architecture`: 10 passed; 0 failed; 0 skipped.
- `cd backend && npm run test:upgrades`: 48 passed; 0 failed; 0 skipped.
- `node --check` on all modified backend JavaScript files: passed.
- `npm ci --ignore-scripts --no-audit --no-fund`: timed out before dependencies were installed.
- `npm run build`: not completed; `vite: not found` due missing installed dependencies.

## Limitations and deployment notes

- Live Supabase validation was not performed; no Supabase URL/service-role credentials were available. The migration and PostgREST requests have mocked/static coverage only. Apply V8 and verify a real service-role connection before enabling live publication.
- Live Gemini, Telegram and website/WebSocket delivery were not executed.
- Telegram delivery is retryable with a durable channel lease, but Telegram's send-message API does not provide a transactional idempotency key. If Telegram accepts a message and the process dies before the success state is persisted, a later recovery attempt can theoretically send it again (at-least-once behavior in that ambiguous failure window).
- Website WebSocket delivery is tracked as `DISPATCHED`; client receipt is not confirmed because the existing WebSocket protocol has no acknowledgement.
- Therefore this archive is **not certified fully production-ready**. Backend automated tests pass, but production readiness remains conditional on applying and validating the V8 Supabase migration, live provider checks, and a clean frontend dependency install/build.
