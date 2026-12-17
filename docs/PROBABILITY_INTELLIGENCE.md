# PTI V0.6 — Probability Intelligence Research Layer

## Purpose

V0.6 adds a research and evaluation layer. It does **not** issue trade signals, fit a production predictive model, or authorize forward probabilities. The current output is historical observed performance with uncertainty, chronological holdout performance, and calibration diagnostics where pre-outcome predictions exist.

## Outcome labelling

`POST /api/probability/label-outcome` accepts `direction`, `entry`, `stop`, `target`, and forward OHLC `candles`. It labels the first barrier touched. If stop and target are both touched in one OHLC candle, it conservatively assumes the stop was hit first because candle data cannot establish intrabar sequence. Trades touching neither barrier remain unresolved.

## Research evaluation

`POST /api/probability/evaluate` accepts chronologically timestamped resolved records. Each record should contain:

- `timestamp` (numeric or ISO-compatible sortable value)
- `outcome`: `WIN` or `LOSS`
- `strategy`, `symbol`, `timeframe`, `session`, `regime`
- Optional `rMultiple`
- Optional `predictedProbability`, recorded before the outcome was known

The endpoint sorts records chronologically and uses a non-shuffled train/holdout split. It reports training cohort statistics by strategy, instrument, timeframe, session and regime; holdout performance; and holdout Brier score/reliability bins for pre-recorded predictions.

## Statistical interpretation

- Observed win rate is descriptive, not a forward probability.
- Wilson 95% intervals expose uncertainty around the observed binomial rate.
- Minimum sample thresholds are research filters, not proof of edge.
- Brier score and reliability bins are meaningful only when predictions were recorded before outcomes and evaluated on genuinely unseen observations.
- The chronological split is a basic holdout, not a substitute for rolling walk-forward tests, leakage controls, dependence-aware confidence intervals, or independent replication.
- R-multiple expectancy is reported only when every resolved record in the cohort supplies an R-multiple.

## Known limitations / next work

1. No durable database or append-only event ledger yet; API requests are stateless.
2. No automated historical market replay or candidate-to-trade simulation yet.
3. No purging/embargo for overlapping labels or clustered trades.
4. No walk-forward fold orchestration or strategy-selection correction.
5. No predictive model is trained, and the API deliberately sets `probabilityAuthorized: false`.
6. Costs, spread, slippage and funding must be represented in the supplied outcomes/R-multiples before expectancy can be trusted.

These limitations must be addressed before a probability can be exposed as a live setup estimate.
