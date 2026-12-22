# Gemini Pro Trader Upgrade — Round 3

## Scope

Round 3 adds deterministic candidate lifecycle monitoring and qualified-candidate ranking. It does not place orders and does not weaken the shared Engine 20-point scoring or publication safeguards.

## Changes

- Added `backend/services/geminiCandidateLifecycle.js`.
- Candidate lifecycle is explicitly monitored as WATCHING → TESTING → CONFIRMED, or INVALIDATED.
- A zone touch can move a candidate to TESTING but cannot confirm it.
- A wick/tick through invalidation does not invalidate the thesis; a supplied completed candle close beyond the numeric invalidation price does.
- Expired candidates are invalidated; terminal INVALIDATED/NO_TRADE candidates cannot be revived automatically.
- Confirmation requires a completed candle, a shared score of at least 15/20, and validated execution geometry.
- Added deterministic ranking of already-confirmed candidates only. Ranking never promotes a WATCHING or TESTING candidate.
- Gemini prompt now requires explicit numeric invalidation, separate lifecycle events, trend-weakening evidence, and no automatic order execution.
- Gemini response audit exposes `bestGeminiCandidateId` and a ranked list of qualified confirmed candidates.
- Added six lifecycle/ranking tests and included them in the backend test script.

## Validation

- New lifecycle tests, Gemini quality tests and scoring tests: passed.
- Broad backend test discovery: 158 passed; one integration test could not load because the environment has no installed `express` package (`ERR_MODULE_NOT_FOUND`). This is an environment/dependency limitation, not a test assertion failure.
- Live Gemini API, broker execution, and persistent multi-candle lifecycle operation have not been exercised in this environment.

## Important integration note

The lifecycle monitor is a deterministic service function and the Gemini audit produces ranking metadata. A production scheduler/market-data loop must call `monitorGeminiCandidate` with persisted prior candidate state and each new candle snapshot to maintain state across scans. This round does not claim that cross-scan persistence or live order execution is enabled.
