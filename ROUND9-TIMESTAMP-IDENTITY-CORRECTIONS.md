# Round 9 — Timestamp and Opportunity Identity Corrections

Base archive: `SMC-INSTITUTIONAL-UPGRADES-ROUND8-CORRECTED.zip`

This round addresses the independently reproduced Round 8 defects. No frontend, trading-rule, scoring-threshold, Engine/Gemini authority, publication-recovery, or external-service code was changed.

## Corrections

1. `backend/engine/zoneIdentity.js`
   - Replaced permissive timestamp parsing with strict epoch and ISO-8601 normalization.
   - Rejects negative numeric values and numeric strings, empty strings, malformed date strings, invalid calendar dates (for example 2023-02-30), and out-of-range time components.
   - Normalizes epoch seconds and milliseconds to the same millisecond identity.
   - Treats timezone-less ISO date-times as UTC to avoid host-timezone-dependent identities.
   - Rejects an explicitly supplied invalid candle timestamp or zone origin instead of falling back to contextual fingerprints.

2. `backend/services/persist.js`
   - Uses the shared timestamp normalizer so zone and opportunity identities follow identical rules.
   - Rejects explicitly supplied invalid structural-origin and trigger timestamps even if another valid anchor exists.
   - Keeps the legacy opaque `opportunityEvent` key separate from timestamp parsing.
   - Requires supplied opportunity IDs to use the canonical `OPP-` plus 32-hex-character format.
   - Preserves the canonical lowercase hash when accepting an Engine-generated ID, so Gemini does not change the fingerprint and break cross-origin deduplication.

3. `backend/engine/zoneIdentity.test.js`
   - Added negative, empty, malformed, calendar-rollover, epoch-equivalence, timezone normalization, and invalid-fallback regression tests.
   - Added a carried Engine fingerprint assertion for Gemini.

4. `backend/services/persist.test.js`
   - Added tests for invalid origin/trigger timestamps despite other valid anchors.
   - Added equivalent epoch-seconds, epoch-milliseconds, and ISO timestamp identity tests.
   - Added canonical supplied-ID validation tests.

## Verification

Executed from `backend/`:

- Targeted identity/persistence/publication tests: 46 passed, 0 failed, 0 skipped.
- Full backend suite excluding `routes/analysis.route.integration.test.js`: 136 passed, 0 failed, 0 skipped.
- SMC regression suite: 27 passed, 0 failed.
- JavaScript syntax checks for all four changed JS files: passed.

The full `npm test` command still fails because the Round 8 Express analysis route integration test cannot import Express in this environment (`ERR_MODULE_NOT_FOUND`). That test was explicitly excluded from the passing backend-suite count. No claim is made about Express route execution, live Supabase, Telegram, or Gemini connectivity.

## File inventory

Modified:
- `backend/engine/zoneIdentity.js`
- `backend/engine/zoneIdentity.test.js`
- `backend/services/persist.js`
- `backend/services/persist.test.js`

New:
- `ROUND9-TIMESTAMP-IDENTITY-CORRECTIONS.md`

Removed: none.
