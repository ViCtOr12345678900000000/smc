# Gemini Pro Trader Upgrade — Round 6

## Historical validation and robustness reporting

Round 6 adds validation outputs to the existing chronological Engine backtest. It does not change the live scoring rubric, entry rules, signal threshold, or broker execution behaviour.

### Added

- Shared 20-point grade performance grouping: A+ (18–20), A (15–17), B (12–14), C (0–11).
- Execution-cost stress replay using each trade's gross R and explicit spread, slippage, and commission assumptions.
- Baseline, moderate, and severe execution-cost scenarios in the backtest response.
- A descriptive robustness gate requiring at least 30 out-of-sample trades, positive out-of-sample net R, and profit factor above 1 before the baseline passes.
- Explicit `INSUFFICIENT_DATA`, `REQUIRES_REVIEW`, and `PROMISING_NOT_PROVEN` verdicts. No verdict claims profitability or statistical proof.

### Existing validation retained

- Chronological 70/30 in-sample/out-of-sample split.
- Three expanding-window walk-forward reporting folds.
- No future-candle access during Engine replay.
- Next-candle order fill evaluation.
- Stop-loss-first handling when SL and TP are both touched in the same candle.

### Test evidence

Focused tests for performance metrics, execution-cost stress calculations, robustness gating, and conservative trade simulation: **13 passed, 0 failed**.

The full backend suite and live provider integration were not run in this environment. No historical market-data backtest was executed as part of this code change, so no win rate, expectancy, or profitability claim is made. A real validation run requires configured market-data access and representative historical data.

### Operational boundary

This round provides historical evaluation and reporting only. It does not enable broker order placement, optimise parameters against the holdout set, or automatically change production thresholds. Keep execution in paper/demo mode until independently verified against clean out-of-sample data and realistic broker costs.
