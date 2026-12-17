# Opportunity scanner and Hybrid gate update

## Behaviour
- The Engine continues to evaluate all six opportunity families on every Engine analysis pass.
- CONFIRMED candidates with a valid Engine-owned price band can supply an independent setup model when the legacy classifier has not already selected one.
- The selected independent setup receives Engine-generated entry, stop, and 2R target geometry and is still subject to the existing score, higher-timeframe alignment/location, candle verification, entry-distance, and risk/reward release checks.
- WATCHING candidates remain visible as market intelligence but cannot be selected as an authoritative Hybrid trade location.
- Hybrid accepts only Engine-owned, direction-aligned, CONFIRMED opportunity candidates with a valid price band containing the proposed entry. Gemini must still provide completed-candle price-action evidence, the Hybrid score threshold must pass, and the remaining technical/risk gates remain in force.
- No broker execution was added.

## Changed files
- `backend/engine/index.js`
- `backend/engine/htfLocationGate.js`
- `backend/routes/analysis.js`
- `backend/services/hybridTrader.js`
- `backend/services/hybridTrader.test.js`
- `backend/engine/htfLocationGate.test.js`

## Verification
- Backend `npm test` completed successfully.
- Focused opportunity detector, HTF location gate, and Hybrid tests passed.
- `node --check` passed for every changed JavaScript file.
- Frontend production build was not run because root `node_modules` are not present in the supplied project environment.
