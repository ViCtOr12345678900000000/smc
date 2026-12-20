# Score Display and Market Context Fix

## Changes

1. The Gemini panel now reads Gemini's independent `score20`/`geminiScore20`, not the Engine's score. The Gemini score breakdown is passed through separately and displayed when present.
2. The analysis API now exposes a distinct Gemini system object with Gemini's own score and breakdown. The legacy top-level score remains Engine-owned for compatibility; explicit `engineScore20` and `geminiScore20` fields remove ambiguity.
3. The Engine retains its 20-point executable setup score and the existing >=15 qualification threshold. A separate 7-point market-context diagnostic now reports regime, structure and HTF context without adding those points to the executable setup score or weakening publication gates.
4. The Engine panel displays the market-context diagnostic separately, making clear that it is not an entry score.
5. Scanner Gemini system objects now carry Gemini's independent score and breakdown, and the Gemini list display uses that independent score.

## Validation performed

- `node --test engine/scoring.test.js`: 4 passed, 0 failed.
- `node --check engine/index.js`: passed.
- `node --check routes/analysis.js`: passed.

## Not verified in this environment

- Full backend test suite.
- Frontend production build (dependencies are not installed in this extracted archive).
- Live API response against a running server, live Gemini response, Supabase or Telegram.

The fix does not change the Engine's trade qualification threshold, risk restrictions, or publication authority. A 0/20 Engine setup score can still be correct when no directional executable setup has qualified; the separate market-context score explains whether the broader market has directional evidence.
