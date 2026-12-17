# Scanner intelligence upgrade

## Implemented
- Kept the existing Engine → independent Gemini → Hybrid approval hierarchy and existing Confirmed / Testing / Waiting tabs.
- Preserved the existing multi-family scanner and added a distinct `FAILED_BREAKOUT_REVERSAL` family so a failed break is not mislabelled as a successful BOS retest.
- Added context-aware scanner priority ranking. It is explicitly observational and cannot authorize a trade or replace Hybrid gates.
- Added per-timeframe feed-integrity auditing for completed candle availability, duplicate/out-of-order timestamps, malformed OHLC and stale fallback data. Degraded 30M/1H/4H data downgrades a would-be confirmation to TESTING and prevents the Engine candidate from being treated as confirmed.
- Added missing-interval diagnostics (reported, not blindly blocked because session/weekend gaps are normal in some markets).
- Added rolling daily-return relative-strength and pairwise correlation context for instruments in the configured scanner universe. It is context only, not a veto or causal claim.
- Added opportunity-family lifecycle tracking across scanner refreshes: detected, persisting, confirmed, regressed and no-longer-present. It is in-memory observational state and does not persist across a backend restart.
- Added UI display for scanner priority, feed integrity, cross-instrument context and active opportunity families.
- Removed the redundant emerald Confirmed instruments / Testing instruments / Waiting instruments summary cards. The existing Confirmed, Testing and Waiting tabs remain unchanged.

## Safety boundaries
- Cross-instrument correlations do not automatically reject or approve a setup.
- Scanner priority is not a win probability and is not trade permission.
- Opportunity-family confirmation is not an executable trade. Hybrid technical/risk approval remains mandatory.
- Candle-gap diagnostics are surfaced without assuming every gap is an error; FX sessions and weekends naturally contain gaps.

## Verification
- Targeted backend tests cover opportunity detection, failed-break separation, feed integrity, correlation calculations, priority ranking, Hybrid gates and lifecycle transitions.
- Frontend production build still requires installing the root project dependencies; it has not been claimed as verified in this environment.
