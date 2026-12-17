# SMC V9.2 — RR & Scoring Consistency Final Fix

## Canonical release policy
- Engine and Gemini published scores use 0–100.
- Engine release threshold remains 75/100 (equivalent to the former 15/20 bar).
- Executable RR is measured from Entry to SL against TP1, not TP2.
- RR must be strictly greater than 1:1 and meet the configured minimum (default 1.01R).
- 1.5R and 1.7R are valid; 2R is not a mandatory release condition.
- Higher RR earns graduated quality credit; it does not replace location, completed-candle, structural invalidation, HTF or Hybrid gates.

## Integrated changes
- Removed 2R execution-readiness gates from both backend Engine and the duplicate root Engine implementation.
- Kept 2R as a quality-score tier/target fallback only, never as a minimum execution requirement.
- Backtest now filters on TP1 RR, the same target used for payout and reported RR. TP2 RR is informational only.
- Backtest UI default minimum RR is 1.01.
- Scanner ranking recognizes >1R, 1.5R and 1.7R without a 2R eligibility cutoff.
- Gemini structural score gate and final published score use /100; legacy model inputs are normalized at the boundary and are not emitted as active /20 scores.
- Signal pipeline, analysis fallback payloads, Telegram grade handling and frontend empty scanner records use canonical score100.
- Settings have a one-time RR policy migration for old frozen 2R defaults; explicit subsequent user settings are preserved.
- Existing 50% Engine-location extension remains enforced by Hybrid and is now explicit in Gemini instructions; it requires at least two independently scored completed-candle PA evidence items.
- Confirmed opportunity families are independently recorded with ID, family, direction, trigger state, location and score for traceability.
- Existing stage diagnostics, Engine-owned zone authority, structural invalidation, completed-candle checks and rejection-pattern flexibility are preserved.

## Verification
- Backend automated suite: 270 tests passed, 0 failed.
- Engine regression suite: 38 checks passed.
- Modified backend JavaScript files passed `node --check`.
- Frontend production build was not run: Vite dependencies are not installed in this environment (`vite: not found`).
