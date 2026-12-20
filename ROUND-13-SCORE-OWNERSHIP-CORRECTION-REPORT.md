# Round 13 — Score Ownership Correction

## Scope
Targeted correction on the Round 12 archive. No trading rules, setup qualification thresholds, publication logic, Engine scoring, or Gemini scoring algorithms were changed.

## Corrections
- Score ownership now collects all recognized `system`, `signalOrigin`, `sourceSystem`, and `origin` markers. A record that claims both ENGINE and GEMINI is treated as ambiguous.
- Ambiguous records return unavailable (`null`) for both system score selections, including explicit score aliases, and `identifyScoreSystem` no longer chooses the first conflicting marker.
- Consistent repeated markers, genuine zero scores, nested system records, and independent Engine/Gemini score fields remain supported.
- App WAITING-to-TESTING score logic now uses an identified owner's score rather than an unowned generic `score20`/`score.total` fallback.
- AlertBell's live detail no longer displays an unverified generic `score20`.
- Overview radar score now uses the shared Engine/Gemini selector and displays unavailable when neither score is valid instead of silently coercing missing values to zero.
- Added regression tests for conflicting marker order/case, ambiguous identification, unknown ownership, consistent ownership, and conflicting nested records.

## Validation executed
- `node --test src/lib/scoreSelection.test.js`: 18 passed, 0 failed.
- `node --test backend/services/geminiQuality.test.js backend/engine/scoring.test.js`: 21 passed, 0 failed.
- Supabase warning: not configured; persistence is memory-only during tests.
- Full frontend build and full backend integration suite were not run as part of this targeted correction. No claim of full build or live integration validation is made.
