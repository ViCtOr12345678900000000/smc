# Round 7 audit corrections

## Scope
This round addresses the Round 6 independent audit findings concerning ambiguous timestamp-less candle identities and the Express route integration test's silent skip.

## Corrections

1. `backend/engine/zoneIdentity.js`
   - Timestamp identity remains the preferred path.
   - A timestamp-less candle no longer receives an identity from its OHLCV tuple alone.
   - Contextual fallback requires a complete five-candle OHLCV sequence, a unique matching candle in the supplied history, distinct sequence members, and exactly one occurrence of that sequence in the history.
   - Ambiguous/repeated sequences return `null`.
   - `stableZoneId` now returns `null` unless a timestamp or sufficiently distinctive contextual candle identity is available. Zone boundaries and anchor labels alone are no longer accepted as event identity.

2. `backend/engine/marketLocations.js`, `backend/engine/srLevels.js`, `backend/engine/institutionalReactionZones.js`
   - Pass the full available candle history to contextual identity generation so repeated sequences can be detected, while the generated fingerprint itself uses only the local five-candle sequence and is not based on array position.

3. `backend/engine/reactionZone.test.js`
   - The structural fallback fixture now supplies explicit origin timestamps. A zone without stable origin information remains rejected by the existing safety test.

4. `backend/engine/zoneIdentity.test.js`
   - Added checks for OHLCV-only ambiguity, repeated contextual sequences, insufficient context, boundary-only identity rejection, and contextual identity success.

5. `backend/routes/analysis.route.integration.test.js`
   - Removed the `try/catch` around Express import and removed the conditional test skip. Missing Express now causes an explicit test failure rather than a false-green skipped test.
   - The test now imports the real `stableOpportunityId` implementation and uses it for Engine/Gemini identity equality and distinct-opportunity assertions instead of a fixed custom ID function.

## Files changed

- `backend/engine/zoneIdentity.js`
- `backend/engine/zoneIdentity.test.js`
- `backend/engine/marketLocations.js`
- `backend/engine/srLevels.js`
- `backend/engine/institutionalReactionZones.js`
- `backend/engine/reactionZone.test.js`
- `backend/routes/analysis.route.integration.test.js`

No files were intentionally removed. No frontend files were modified.

## Verification

- `node engine/test.js`: PASS, 27/27.
- Targeted identity/reaction-zone tests: PASS, 9/9.
- Backend test suite excluding the actual Express route integration test: PASS, 127/127.
- Full `npm test`: FAIL because Express could not be resolved from the partially installed `backend/node_modules` tree. The test now fails explicitly and is not skipped. Dependency installation (`npm ci --ignore-scripts --no-audit --no-fund`) timed out; a targeted `npm install express@4.21.1 --prefer-offline` also timed out.
- The actual Express route integration test therefore remains unexecuted. The broader requested route matrix (delivery failure/recovery and lifecycle notifications through the actual HTTP route) is not verified in this round.
- Live Supabase, Telegram, and Gemini integrations were not exercised.

## Readiness

The ambiguous identity fallback is corrected and covered by passing unit tests. The Express test's false-green skip is corrected, but the actual route test is still blocked by unavailable/incomplete dependencies. This is **not a production-readiness sign-off**.
