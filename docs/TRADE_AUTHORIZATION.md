# PTI V0.8 — Trade Authorization and Risk Intelligence

## Purpose

V0.8 adds a deterministic final authorization gate between opportunity discovery and signal publication. It does not execute broker orders. The only permitted publication mode in this release is `SIGNAL_ONLY_PAPER_EVALUATION`.

## Endpoint

`POST /api/authorization/evaluate`

The request supplies a candidate, explicit trade levels, market-data health, a validated probability object, Gemini's completed independent analysis, and strategy-specific confirmation flags. The gate never calculates or fabricates missing entry, stop, target, or probability values.

### Required evidence

- Candidate has an ID, strategy, direction, and eligible discovery status.
- Candidate has explicit entry, stop-loss and take-profit levels in correct directional order.
- Reward/risk meets the configured minimum (default 1.5).
- Market data is healthy, latest candle is confirmed complete, data is not stale, and spread is available and proportionate to initial risk.
- Probability is explicitly `ESTIMATED`, authorized, out-of-sample validated, calibrated, and meets the configured minimum (default 0.55).
- Gemini analysis completed, is not unresolved/insufficient, and retains `not_a_trade_authorization: true`.
- Every supplied strategy-specific confirmation is explicitly `true`.

## Result states

- `AUTHORIZED_FOR_PAPER_PUBLICATION`: every required gate passed. Returns the supplied trade levels and probability evidence.
- `WAITING`: no hard contradiction, but one or more required pieces of evidence are missing or unresolved.
- `REJECTED`: invalid trade levels, unacceptable risk/reward, excessive spread relative to risk, or another hard failure.

A WAITING result must not be published as a confirmed setup. A REJECTED result must not be published. Authorization is not broker execution or a guarantee of outcome.

## Defaults

- Minimum reward/risk: 1.5
- Minimum validated probability: 0.55
- Maximum spread as a fraction of initial price risk: 0.10

These are configurable request-level research defaults, not universally optimal trading parameters. They require instrument-specific validation before production use.

## Safety and limitations

- No broker execution endpoint is implemented.
- The authorization service does not invent levels or probabilities.
- It does not yet calculate position size; account equity, contract specifications, leverage, tick value and broker margin rules are not yet integrated.
- Strategy-specific confirmations are supplied as explicit booleans by the upstream strategy validator; until that validator is implemented, the caller must not assert them without evidence.
- A Gemini response is contextual evidence only; it cannot override deterministic risk or probability gates.
- Passing software tests does not establish a profitable strategy or live-market reliability.
