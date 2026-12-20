# Gemini Pro Trader Upgrade — Round 4: Adaptive Trading Intelligence

## Implemented
- Deterministic assessment of pullback depth relative to supplied impulse range.
- Explicit distinction between healthy, deep-but-intact, excessive and structure-broken pullbacks.
- Late-entry detection only when both live price and a configured maximum entry distance are supplied.
- Reassessment flags for broken structure, blocked target space, trend conflict and late entries.
- Directional Engine-zone ranking using explicit zone quality and distance fields; mitigated/invalidated zones are ineligible.
- Candidate comparison that does not promote unconfirmed setups and excludes candidates marked for reassessment.
- Gemini candidate audit now attaches adaptive assessment and downgrades a claimed CONFIRMED candidate to TESTING when a supplied adaptive veto exists.

## Safety and scoring
Adaptive checks do not award or subtract points from the shared 20-point rubric. Missing measurements remain UNKNOWN. Existing score evidence, score thresholds, candle confirmation and execution geometry checks remain authoritative. A warning is not itself a trade signal.

## Integration contract
Gemini/market-data orchestration should populate `candidate.adaptiveContext` with measured values when available:
`impulseRange`, `pullbackRange`, `structureIntact`, `currentPrice`, `maxEntryDistance`, `targetSpaceAvailable`, and `trendSide`.
The assessment deliberately does not fabricate these values. Zone ranking expects `side`, `qualityScore`, `distanceToPrice`, `invalidated`, and `mitigated` fields.

## Validation
Run `npm test` from `backend/` for the full backend suite. New focused tests: `node --test services/geminiAdaptiveIntelligence.test.js services/geminiQuality.test.js`.
