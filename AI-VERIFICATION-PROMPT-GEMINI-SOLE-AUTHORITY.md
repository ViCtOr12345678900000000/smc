# Independent Verification Prompt — Gemini Sole Trading Authority

You are an independent senior software engineer, trading-systems architect and code auditor. Verify that the corrected project implements Gemini as the **sole trading decision-maker and sole source of published trade alerts**.

## Files to compare

- Baseline: `Gemini(2).zip`
- Corrected candidate: `smc-main-gemini-only.zip`

Inspect the actual source code in both archives. Do not trust commit messages, implementation reports, comments, test names, or claims made by the implementing AI. Trace the real runtime call paths. Do not assume a function is unused merely because its name suggests it is.

## Required target architecture

1. Gemini alone decides BUY/SELL, selects and confirms the setup, and owns the final trade parameters: entry, SL, TP1, optional TP2, RR, Gemini score and grade.
2. The SMC Engine may calculate and provide market structure, SMC evidence, institutional zones, order blocks, FVGs, support/resistance, liquidity and other contextual/diagnostic data to Gemini.
3. The Engine's independent candidate may remain visible in diagnostic panels, but it must not independently create a published trade, history trade, website trade alert or Telegram trade alert.
4. The Engine's independent direction, status, score, entry, SL, TP1 or TP2 must not approve, veto, overwrite or supply the values for a Gemini trade. Safety validation may reject invalid Gemini geometry, insufficient Gemini score/RR, stale or distant entries, missing Gemini confirmation evidence, invalidation, or a target blocked by relevant market structure.
5. Only a Gemini-originated `CONFIRMED` signal with complete, valid Gemini-owned levels may reach the shared publication pipeline and Telegram.
6. Existing durable deduplication, history-before-delivery, Telegram delivery state, retry fencing, and idempotency must continue working for Gemini signals.
7. Pending legacy Engine-originated publication rows must not be retried and delivered after the Gemini-only cutover.
8. No broker order execution should be introduced.

## Mandatory audit areas

### A. Find every route to Telegram
- Search the entire backend for every `sendTradeAlert`, Telegram service call, direct Telegram HTTP request, and indirect wrapper.
- Trace analysis, scanner, monitor, status-change, sample/test, recovery, retry and any background paths.
- Prove that no Engine-originated signal can reach Telegram, including a signal with conflicting `signalOrigin` and `system` labels.
- Confirm that test/sample alerts are clearly marked and cannot be mistaken for live trading decisions.

### B. Find every route to publication and trade history
- Trace all calls to `publishQualifiedSignal`, `recordTrade`, `addTrade`, website broadcast, WebSocket alert broadcast and trade-history persistence.
- Confirm Engine-originated candidates cannot enter live trade history or website trade publication.
- Confirm legacy Engine publication recovery is blocked using both payload identity and stored origin where available.
- Confirm Gemini signals still use durable publication claims and recovery.

### C. Verify trade-decision ownership
- Trace primary symbol analysis and scanner analysis from Gemini response through final result and publication.
- Verify the exact source of side, entry, SL, TP1, TP2, RR, score and grade at every stage.
- Prove the published payload and Telegram message use Gemini's values, not Engine values.
- Test deliberately conflicting examples where Gemini says BUY and Engine says SELL, and where their prices and scores differ. Engine must not decide the trade or replace Gemini's values.
- Confirm the Gemini confirmation/lifecycle evidence checks remain enforced.

### D. Verify risk and safety checks
- Confirm BUY/SELL price geometry is correct.
- Confirm positive risk and reward and configured minimum RR.
- Confirm configured Gemini minimum score.
- Confirm entry-distance / stale-price protections.
- Confirm missing levels cannot be published.
- Confirm higher-timeframe opposing target checks remain applied to Gemini's own levels.
- Confirm no Engine-only score or independent Engine CONFIRMED state is required for Gemini publication.

### E. Regression checks
- Engine zone registry and structural context remain available to Gemini.
- Candlestick persistence and candle-completion semantics are unchanged.
- Gemini WATCHING -> TESTING -> CONFIRMED / INVALIDATED lifecycle is preserved.
- No duplicate Gemini publication is introduced.
- Telegram failure and recovery do not resend history or already-delivered channels.
- Existing UI/diagnostic Engine-vs-Gemini comparisons may remain, but only Gemini is represented as the actionable trade source.

## Required verification method

1. Compare both archives and list every modified, added and removed file.
2. Inspect complete relevant functions, not isolated snippets.
3. Search for alternate/legacy call paths and direct-send bypasses.
4. Run all feasible tests and syntax checks. Clearly identify tests not run and the exact missing dependency or environmental limitation.
5. Add or run negative tests proving Engine-originated and conflicting-origin signals are blocked.
6. Add or run tests proving Gemini-owned values are the exact values stored in history, broadcast to the website and sent to Telegram.
7. Do not change source code during this verification. If a defect is found, report it with file, function, line references, reproduction and severity. Do not silently repair it.

## Required final report

Give a clear verdict: **PASS**, **PARTIAL PASS**, or **FAIL**.

Include:
- A concise architecture verdict answering whether Gemini is genuinely the sole trade authority.
- A Telegram-only verdict answering whether any Engine trade can reach Telegram.
- A table of every finding with severity, file/function, evidence and consequence.
- The exact source of each published trade field (side, entry, SL, TP1, TP2, RR, score, grade).
- Tests run, passed, failed and not run.
- Any remaining limitations or deployment risks.

A claim without a traced code path or test evidence is not verified. Do not infer success from documentation or passing unit tests alone.