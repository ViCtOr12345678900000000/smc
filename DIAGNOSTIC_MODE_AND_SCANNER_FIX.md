# V9.2 Scanner Lifecycle, Analysis Display and Diagnostic Mode Update

## Scanner lifecycle
- The scanner now combines the Engine lifecycle with Gemini's state. An observed Engine setup remains TESTING while Gemini is unavailable or still evaluating; it is not promoted to CONFIRMED.
- Engine lifecycle is returned separately as `engineLifecycleStatus` for traceability.
- A nearest/reference Engine zone is displayed separately from a selected trade-authorizing location.

## Analysis score display
- Missing/unavailable score values render as `—`; a genuine numeric zero remains `0`.
- This prevents missing Gemini calculations from being misrepresented as a measured zero.

## Diagnostic Mode (Settings)
- Default is OFF; OFF preserves the current production settings and frozen thresholds.
- ON applies a 50% reduction to discretionary score thresholds (including Engine minimum score and Hybrid minimum score), widens the Engine distance review threshold by 50%, and asks Gemini to surface weaker but real directional candidates as TESTING.
- Diagnostic results are tagged `diagnosticMode` / `diagnosticOnly` and visually marked.
- Diagnostic Mode never authorizes CONFIRMED trades, trade-history insertion, or scanner trade alerts.
- It does not bypass completed-candle evidence, Engine-owned location authority, structural invalidation, correct trade geometry, or the strict >1R floor. It does not invent a direction or fabricate an entry.

## Verification
- Backend tests: 246 passed.
- JavaScript syntax checks passed for the edited backend modules.
- Frontend production build could not be run because Vite is not installed in the current environment (`vite: not found`).
