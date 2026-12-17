# Gemini Rejection-Pattern Upgrade

## Behaviour
- Engulfing is optional, not a mandatory confirmation pattern.
- Gemini may confirm a direction-aligned completed-candle rejection using an objectively observed pin bar, hammer, shooting star, inverted hammer, hanging man, tweezer top/bottom, morning/evening star, piercing line, dark cloud cover, or meaningful rejection wick.
- Doji variants remain non-directional unless a subsequent completed candle supplies directional follow-through.
- The existing 5 evidence categories and 100-point framework remain intact. Non-engulfing formations satisfy the existing 25-point directional-rejection category; the separate 15-point engulfing category remains optional and is not falsely awarded.
- Existing Engine-location, completed-candle, Hybrid score, RR, structural invalidation and account-risk gates are unchanged.

## Files changed
- `backend/services/gemini.js` — explicit pattern-agnostic rejection instructions and structured evidence fields.
- `backend/services/hybridTrader.test.js` — tests non-engulfing bullish/bearish formations and rejects opposing pattern evidence.
- `src/components/QualityScore.jsx` — labels the 15-point row as Additional directional candle pattern.
