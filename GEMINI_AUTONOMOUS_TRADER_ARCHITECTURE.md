# Gemini Autonomous Trader Architecture (V9.2)

## Authority split

- **Gemini is the trader and final analytical decision-maker.** It evaluates both BUY and SELL scenarios, interprets the chart, selects a trading location, sets entry/SL/TP1/TP2, defines invalidation, and reports setup quality.
- **The SMC Engine is deterministic market intelligence.** It supplies market regime, multi-timeframe structure, order blocks, breaker blocks, FVGs, support/resistance, and Engine opportunity/location data. Gemini is instructed to use these results rather than recompute them.
- Gemini independently discovers and validates its own 4H bullish and bearish reaction zones from explicitly completed 4H candles. The Gemini zones and Engine structural locations retain distinct owners and IDs.
- Gemini may select either its own validated 4H reaction zone or an exact Engine-provided S/R, OB, breaker, FVG, or eligible opportunity location. A zone touch alone is never a trade confirmation.
- System-enforced candle verification, structural invalidation, valid trade geometry, strict TP1 RR > 1R, configured minimum RR, and account-risk checks retain veto authority. No broker orders are placed.

## Gemini 4H zone persistence

The first eligible Gemini analysis validates proposed 4H reaction zones against completed 4H OHLC candles. The daily bullish/bearish pair is saved through `dailyGeminiMarketMap.js` and the shared persistence layer (`smc_kv` in Supabase when Supabase is configured). Valid same-day boundaries remain locked; a broken side can be replaced without replacing the opposite valid side. If persistence is not configured, the persistence layer falls back to process memory and data will not survive a restart.

## Scoring

- `geminiPaEvidenceScore` is the deterministic score for explicit directional price-action evidence, and earns points only when Gemini also supplies a direction-aligned completed-candle record.
- `geminiTraderScore` is Gemini's overall setup-quality assessment: the location Gemini selected (Gemini-owned reaction zone or Engine-owned structural location), completed-candle PA evidence, multi-timeframe alignment, and trade geometry. It is explicitly **not** a win probability.
- `engineZoneQuality` is exposed separately as supporting Engine intelligence. It is not blended into Gemini's displayed score and does not override Gemini's decision.
- `hybridValidation` is a separate checklist score showing the proportion of deterministic validation checks passed. It is not a trade score and never replaces hard publication/risk gates. The legacy weighted Engine/Gemini score is retained only as `legacyWeightedScore` for compatibility/diagnostics.

## Scanner operating modes

1. **Gemini mode:** Scanner displays Gemini's decision, Gemini trader score, PA evidence score, selected location owner, setup geometry, and explanation.
2. **Engine fallback mode:** If Gemini is disabled, errors, or returns UNAVAILABLE, Scanner clearly displays `GEMINI UNAVAILABLE — ENGINE FALLBACK ACTIVE` and uses Engine lifecycle/intelligence/scoring. Engine fallback is labelled as such and is not represented as Gemini approval.
3. **Recovery:** On the next successful Gemini analysis, Scanner returns to Gemini mode. An Engine fallback candidate is not automatically promoted; Gemini must independently reassess it.

## Diagnostic Mode

Diagnostic Mode remains opt-in and defaults OFF. When ON, the discretionary/Gemini PA evidence threshold is reduced by 50% and the prompt may expose weaker genuine candidates as TESTING. It does not fabricate candles or zones, waive completed-candle validation, bypass structural invalidation, permit RR <= 1R, or allow diagnostic candidates to become executable confirmed trades.
