# Round 17 — Targeted AI Trader Authority Corrections

Baseline: `SMC-ROUND16-AI-TRADER-AUTHORITY-INTEGRATION.zip`

## Implemented

1. The shared publisher now rejects any origin other than GEMINI and requires a confirmed Gemini status, an explicit qualification/risk approval marker, valid directional entry/SL/TP geometry, and a consistent R:R before it can claim, persist, record history, or deliver a signal.
2. Recovery now applies the same eligibility check before history repair or Telegram/website delivery. Legacy Engine-originated, WAIT, unqualified, malformed, or origin-mismatched recovery rows are marked REJECTED and skipped.
3. Qualification is setup-family-specific. Reaction/SR/OB/FVG/breaker setups require an exact Engine-owned zone of the matching category. Liquidity sweep, trend continuation, pullback continuation, failed-breakout reversal, and breakout-retest can qualify without a reaction-zone reference, but require completed-candle evidence; liquidity reversal additionally requires sweep/reversal evidence.
4. Engine zone compaction now excludes fully mitigated zones even if their general lifecycle still says ACTIVE.
5. The main analysis route and scanner now hard-block publication when daily trade count, maximum open positions, or maximum daily realized loss in R is breached. Risk-data lookup failures fail closed.
6. Tests that previously expected Engine-originated publication were replaced with Engine rejection and Gemini-only publication/recovery tests.

## Files changed

- `backend/engine/publicationQualification.js`
- `backend/engine/publicationQualification.test.js`
- `backend/routes/analysis.js`
- `backend/services/engineZoneMap.test.js`
- `backend/services/gemini.js`
- `backend/services/history.js`
- `backend/services/publicationFlow.integration.test.js`
- `backend/services/settings.js`
- `backend/services/signalPublisher.js`
- `backend/services/signalPublisher.test.js`

No files were added or removed. No frontend files were changed.

## Verification

- Focused authority, publication, and zone-map tests: 30 passed, 0 failed.
- Engine regression script: 27 passed, 0 failed.
- Full backend command: 152 tests; 151 passed, 1 blocked because `backend/node_modules/express` was unavailable/incomplete (`ERR_MODULE_NOT_FOUND`). An `npm ci` attempt timed out; no test is claimed for the blocked route integration test.
- Syntax checks passed for the changed runtime JavaScript modules.
- Frontend build was not verified because Vite dependencies were not installed in the environment.

## Remaining limitation — account-level risk

The project does not contain a broker/account equity or position-sizing interface from which actual percentage account exposure can be calculated. This correction enforces the available history-derived controls (daily trade count, open-position count, and realized daily loss in R), but it does **not** claim to enforce percentage account risk, aggregate correlated-symbol exposure, broker margin, or broker-side restrictions. Those require authoritative account/position data and must be integrated before production approval. The history-derived limits also need a transactional server-side reservation if concurrent distinct opportunities must be guaranteed not to race past a shared account limit.

Paper-trading and live Gemini/Supabase/Telegram/broker validation remain outstanding.
