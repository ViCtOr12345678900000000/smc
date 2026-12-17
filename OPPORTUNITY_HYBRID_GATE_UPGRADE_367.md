# Opportunity candidate, risk and final-decision gate upgrade

## Scope
This update addresses requirements 3, 6 and 7 of the six-family Engine → Gemini → Hybrid workflow.

## 3. Independent Engine setup candidates
- The Engine now materializes a separate `confirmedSetupCandidates` array from every confirmed, Engine-owned opportunity family.
- Each record preserves its family, side, exact Engine location, ID and evidence.
- Each record independently derives entry, stop, 2R target and geometry validity. Candidates without a valid Engine band or positive directional stop geometry are retained as explicitly invalid candidates and cannot be promoted.
- The legacy primary `setupCategory` remains for compatibility; the new array is separate and is also carried through Engine intelligence and scanner candidate payloads.
- These remain analysis candidates, not trade permissions.

## 6. Mandatory risk gates
- Hybrid evaluation now exposes a deterministic market-risk gate for finite entry/stop/target, correct directional geometry, configured minimum reward/risk, exact aligned Engine location, and opposing Engine-location conflict.
- `riskApproval.approved` is true only when Gemini is CONFIRMED and all technical and market-risk gates pass.
- This is explicitly scoped to market/trade validation. Account-level sizing, portfolio exposure, margin and broker-specific constraints are not assessed because the application has no broker-account data or execution integration. Manual execution remains unchanged.

## 7. Final confirmation gate
- `evaluateHybridTrade` now returns a single `finalDecision` with explicit gate results.
- Final status can be `CONFIRMED` only when Gemini is CONFIRMED, Hybrid technical validation passes, and market-risk approval passes.
- The analysis route and scanner route downgrade an attempted CONFIRMED result to TESTING when the final Hybrid gate does not approve it.
- Independent opportunity families are validated against an exact Engine-owned confirmed opportunity location; they are not required to masquerade as reaction-zone interactions.

## Verification
- JavaScript syntax checks passed for `backend/engine/index.js`, `backend/services/hybridTrader.js`, and `backend/routes/analysis.js`.
- Backend test suite: 208 passed, 0 failed.
- Frontend production build was not run: `node_modules` is not installed in this project directory.
- No broker execution, account-level position sizing, or live-market integration test was performed.
