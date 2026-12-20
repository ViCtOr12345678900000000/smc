# ROUND 19 — GEMINI AUTHORITY AND PUBLICATION SECURITY REPAIR

## Scope

This round hardens the existing Round 18 implementation. It does not change the SMC Engine's market-analysis architecture, introduce broker execution, or redesign the UI. Signals remain Telegram/website information for manual execution by the user.

## Security changes

1. Removed the caller-driven `attachTrustedGeminiApproval()` signing path. The publication signing key is now exclusively `SMC_PUBLICATION_AUTHORITY_SECRET`; there is no fallback to the Supabase service-role key.
2. Gemini responses are marked in a module-private `WeakSet` only after a successful Gemini API response has been parsed and all Gemini post-processing has completed. The approval issuer refuses ordinary objects, clones, route metadata, Engine records, and unavailable/error responses.
3. Before signing, the issuer re-runs deterministic qualification against the Engine zone map and trusted market candles retained by the Gemini service. It compares the proposal's trade levels, direction, setup family, Engine zone, trigger evidence, invalidation evidence, symbol, timeframe and derived opportunity identity against the original Gemini result.
4. The issuer independently reads current settings and the platform trade ledger. It fails closed if the risk snapshot/settings cannot be read, if daily trades/open positions/daily loss limits are exceeded, if the entry is too far from a fresh reference price, or if the RR/geometry/HTF target checks fail.
5. HMAC v2 covers the signal origin/system, symbol, entry and signal timeframes, both direction fields, entry/SL/TP1/TP2, RR, setup family fields, selected Engine zone ID/category/timeframe, Engine ownership/category/boundaries/timeframe/lifecycle/mitigation/expiry, trigger/confirmation/price-action evidence, invalidation conditions, opportunity identity/event, reference price, entry distance, order type, approval timestamp/expiry, minimum RR, risk checks, risk snapshot and risk limits.
6. The shared publisher verifies the signature and expiry, rejects missing/malformed signatures and invalid risk attestations, snapshots and deep-freezes the signal before its first asynchronous operation, and fails closed if durable capacity reservation is unavailable.
7. Recovery validates the persisted original approval. It does not issue or replace approvals. Recovery of a missing history record must obtain a recovery capacity reservation before recording it; already-recorded history is not re-counted as a new trade.
8. Engine zone qualification now requires an explicit Engine-owned record, exact ID/category/boundaries, matching instrument and material timeframe, active lifecycle, non-expired status and non-mitigated state. Gemini cannot promote its own string metadata into an Engine zone.
9. Every setup family requires a real completed confirmation candle from the trusted confirmation-timeframe candle set. A Gemini Boolean alone is insufficient. Continuation additionally requires at least 24 fresh, completed candles from the correct higher timeframe relative to the entry timeframe, sequential candle timestamps, two rising swing highs and lows for bullish continuation or two falling swing highs and lows for bearish continuation, plus an independently verified lower-timeframe corrective retracement that does not break the prior swing. Conflicting reversal evidence vetoes continuation.
10. Added V11 atomic capacity reservations. The SQL RPC serializes capacity checks with a transaction advisory lock and counts both actual platform trade-ledger rows and active reservations for daily trade, open-position and daily-loss limits. Reservation leases expire and can be reused by recovery.

## Database deployment requirement

Apply `backend/supabase/v11_atomic_trade_capacity_reservations.sql` after the existing V9/V10 publication migrations and before deploying this round. The migration uses the existing `public.trades` ledger table. The V11 tests in this archive are static migration-contract tests; they do not substitute for executing the migration and concurrency tests against the target Supabase project.

## Required backend environment

Set `SMC_PUBLICATION_AUTHORITY_SECRET` to a high-entropy random secret generated on the backend only, with at least 32 bytes of entropy (for example, `openssl rand -hex 32`). Use the same value across backend instances. Never expose it through frontend variables, API responses, logs or Telegram messages. If it is absent, publication is intentionally disabled.

Supabase service-role/secret credentials must remain backend-only because the atomic reservation RPCs require service-role access. No broker credentials or broker execution are added.

## Tests added/updated

- HMAC tampering tests for all signed fields, origin, opportunity identity, expiry and malformed/missing signatures.
- Shared-publisher rejection tests for fabricated Gemini metadata, Engine impersonation, WAIT/unconfirmed signals and missing reservation service.
- Recovery rejection tests for legacy, missing-origin and missing-signature rows.
- Engine zone ownership/category/boundary/lifecycle tests.
- Bullish and bearish HTF continuation tests, including stale/missing candle and reversal-veto cases.
- Trusted completed-confirmation-candle tests.
- V11 migration-contract tests for transaction locking, ledger counts, active reservations, expiry and recovery.

## Remaining environment-dependent verification

The full backend suite cannot be certified in this build environment because `npm ci` did not complete and the archive runtime has no installed `express` or `@supabase/supabase-js` packages. The five affected suites fail at module resolution, before their assertions execute. The frontend build is likewise blocked because Vite is not installed. No live Supabase database was available to execute V11 or perform real multi-instance database concurrency tests.

Maximum account-risk percentage and broker/account restrictions remain outside the platform's verified scope: the system is deliberately manual-execution-only and has no authoritative broker balance, margin, exposure or open-order feed. The daily trade/open-position/loss reservations protect the platform's own trade ledger, not an external broker account.

## Execution results in this workspace

- Targeted authority/qualification/publisher/recovery/V11 tests: **36 passed, 0 failed, 0 skipped**.
- Engine regression command `node backend/engine/test.js`: **27 passed**.
- Full backend command `cd backend && npm test`: **146 total; 141 passed; 5 failed at module resolution; 0 skipped**. The blocked files are `routes/analysis.route.integration.test.js` (missing `express`) and `services/engineZoneMap.test.js`, `services/geminiConfirmation.test.js`, `services/geminiQuality.test.js`, `services/locationTaxonomy.test.js` (missing `@supabase/supabase-js`). Their test assertions did not execute.
- Frontend command `npm run build`: **blocked** (`vite: not found`).
- `npm ci --ignore-scripts --no-audit --no-fund` was attempted twice but timed out; dependencies were not installed.
- The V11 migration was inspected and its static contract tests passed, but it was not executed against PostgreSQL/Supabase in this environment.
