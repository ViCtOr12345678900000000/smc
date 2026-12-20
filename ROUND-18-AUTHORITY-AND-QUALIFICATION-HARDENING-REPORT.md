# Round 18 — Authority and Qualification Hardening

Baseline: `SMC-ROUND17-AI-TRADER-AUTHORITY-CORRECTED.zip`

## Implemented

1. Shared publisher eligibility now requires a server-generated HMAC approval signature over the trade's critical fields. Plain caller-supplied `authority`, `qualificationPassed`, and `riskApproved` booleans are no longer accepted.
2. The HMAC is checked with constant-time comparison. The signing secret is read from `SMC_PUBLICATION_AUTHORITY_SECRET`, falling back to `SUPABASE_SERVICE_ROLE_KEY`. If neither exists, publication fails closed.
3. Recovery now requires an explicit persisted `signal_origin=GEMINI` (or legacy `origin=GEMINI`) as well as a valid signed payload. Missing origin metadata is rejected.
4. Engine zone ownership must be explicitly `owner: ENGINE`; missing ownership no longer defaults to Engine.
5. Zone-dependent setup qualification checks exact category and, when Gemini supplies boundaries, compares them with the authoritative Engine boundaries. Invalid, expired, broken and fully mitigated zones remain rejected.
6. Trend/pullback continuation now requires completed-candle evidence plus explicitly verified, direction-aligned higher-timeframe trend evidence. Gemini's response contract now asks for `htfBias`, `htfVerified`, and `trendEvidence` based on completed 4H candles.
7. Added adversarial tests for forged approval flags, missing persisted origin, implicit zone ownership, category/boundary substitution and missing/conflicting HTF trend evidence.

## Tests actually run

Command:
`node --test backend/engine/publicationQualification.test.js backend/services/signalPublisher.test.js`

Result: **29 passed, 0 failed, 0 skipped**.

The extracted environment does not contain backend or root `node_modules`. Full backend suite and frontend production build were not run. Live Gemini, Supabase, Telegram and broker/account integrations were not exercised.

## Remaining limitation — atomic account risk reservations

The route still obtains daily trade/open-position/loss counts from trade history. This is fail-closed when the snapshot cannot be read, but the read/check is not an atomic cross-instance reservation. No authoritative broker account/positions interface is present in this project snapshot. Therefore concurrent distinct signals could still race a daily/open-position limit, and actual account percentage risk, aggregate exposure and margin cannot be certified. This is not represented as fixed in Round 18. Do not enable live trading until an atomic Supabase reservation procedure and authoritative broker account data are integrated and tested.

## Deployment configuration

Set a high-entropy `SMC_PUBLICATION_AUTHORITY_SECRET` in the backend environment (recommended), or ensure the Supabase service-role key is available server-side. Never expose either secret to the frontend. Without a signing secret, publication intentionally fails closed.

## Verdict

Targeted authority, recovery, zone ownership and continuation qualification defects are corrected in source and covered by the executed tests. Round 18 is **not production-ready** because atomic account-level risk reservation and broker-authoritative exposure controls remain outstanding, and full suite/build/live integrations were not verified.
