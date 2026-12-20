# Round 15 — Engine Score Breakdown Display Correction

## Scope

Corrected the frontend presentation of the deterministic Engine's institutional 20-point breakdown. No backend trading logic, score calculation, publication logic, or qualification threshold was changed.

## Changes

- `src/components/QualityScore.jsx` now renders the actual institutional Engine breakdown keys and category-specific maxima.
- Engine display total is calculated from the displayed Engine breakdown when that breakdown is available, ensuring the headline number equals the visible evidence sum.
- Gemini retains its independent legacy ten-category breakdown and score selection.
- Legacy Engine `scoreSetup()` breakdown payloads remain supported.
- `src/lib/scoreBreakdown.js` adds a small pure presentation helper.
- `src/lib/scoreBreakdown.test.js` tests institutional Engine categories, maxima, total reconciliation, Gemini preservation and legacy compatibility.

## Engine institutional rubric shown

- HTF alignment: 3
- Regime suitability: 2
- Structure: 2
- Liquidity sweep: 2
- Zone quality: 2
- FVG confluence: 2
- Displacement: 2
- Entry confirmation: 2
- Target space: 1
- Risk/reward: 2

Maximum: 20.

## Verification performed

Command:

`node --test src/lib/scoreBreakdown.test.js src/lib/scoreSelection.test.js`

Result: 29 passed, 0 failed, 0 skipped.

The full frontend build and full backend integration suite were not run as part of this targeted correction.
