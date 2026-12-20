# Round 7 — Verification fixes (applied to round-6 archive)

Each change below was made in response to a finding in the independent round-6 audit.

## Changes

1. **FVG double-count removed** (`backend/engine/scoring.js`, `backend/services/gemini.js` prompt rubric item 5).
   An FVG-only zone previously earned points in both `zoneQuality` (1) and `fvgConfluence` (2).
   `zoneQuality` now scores 2 only for a breaker or order block. FVG evidence scores only under `fvgConfluence`.
   **Score impact:** FVG-only setups lose 1 point. Setups that relied on it may drop below 15/20.

2. **Lifecycle state machine connected** (`backend/services/geminiAutonomousMonitor.js`).
   The monitor now runs `monitorGeminiCandidate()` for each Gemini candidate on every poll, and keeps the state in memory.
   Candidates Gemini stops reporting are removed. INVALIDATED and NO_TRADE are kept for 24h, then pruned.
   CONFIRMED requires a closed candle supplied by the analysis payload (`candleClosed`, `closedCandleClose`). Without it, the monitor never confirms.
   Candidate state is **in memory only**: it resets on restart and is not persisted to Supabase.

3. **Adaptive functions wired in** (`geminiAutonomousMonitor.js`).
   `compareAdaptiveOpportunities()` ranks tracked candidates across all symbols (`adaptiveRanking`, returned by `/api/monitor/run-once` and `/api/monitor/status`).
   `rankAdaptiveZones()` ranks the analysis payload's `zones` when present (`rankedZones` per symbol).

4. **Monitor cache bypass removed** (`backend/routes/analysis.js`).
   `monitor=1` no longer skips the cache. The monitor now uses the same per-timeframe TTL as the app, which reduces Gemini and market-data calls.
   Freshness is bounded by that TTL (2 min for 1H).

5. **Robustness gate raised and made configurable** (`backend/engine/performanceMetrics.js`).
   Minimum out-of-sample trades is now 100 by default (was 30). Set `BACKTEST_MIN_OOS_TRADES` to change it.
   The 100 default is my choice; please set the value you want.

6. **Monitor control protected** (`backend/server.js`).
   Added `POST /api/monitor/start` and `POST /api/monitor/stop`. All three control endpoints accept an `x-monitor-key` header matching `MONITOR_ADMIN_KEY`, when that variable is set.
   **If `MONITOR_ADMIN_KEY` is not set, the control endpoints remain open** (same as before). Set it in production.

7. **README replaced** (was the unmodified Vite template) with project setup, environment variables and safety notes.

## Tests added
- FVG-only scores once (fvgConfluence=2, zoneQuality=0); breaker/OB still earns zoneQuality.
- Robustness minimum defaults to 100 and is configurable; invalid values fall back to 100.
- Monitor never confirms a candidate without a closed candle.
- Monitor confirms only when a closed candle and all gates pass; adaptive ranking marks it eligible.
- Monitor removes candidates Gemini no longer reports.

## Verification run in this change (execution environment with no npm packages)
All suites that do not import Express or other npm packages were executed; all passed (177 tests, 0 failures, counted across the runs).
Not executed: `npm ci`, `routes/analysis.route.integration.test.js` (needs Express), the frontend build, and any live Gemini/OANDA/Supabase/Telegram call.
`server.js`, `routes/analysis.js`, `services/gemini.js`, and the monitor/score/metric modules pass `node --check`.

## Still open (not done in this change)
- Dependency install and frontend build must be run in a working environment.
- Candidate lifecycle is not persisted; no UI panel for monitor status or candidates.
- Authentication for the rest of the API (only monitor control is protected) and secrets handling were not audited in full.
- No historical backtest has been run; no profitability or edge is claimed.
- Live Gemini reasoning quality (rejecting weak setups, avoiding late entries) is not verified.

## Round 7.1 corrections (from external verification)

1. **Missing or null closed-candle close could confirm.** `asNumber()` in `services/geminiCandidateLifecycle.js` turned `null` into `0` via `Number(null)`, so `candleClosed: true` with no real close passed the confirmation gate. `null`, `undefined`, and `''` are now treated as missing. Tests: a candidate with null, absent, or empty close never reaches CONFIRMED.
2. **Terminal candidates were deleted immediately.** Terminal states dropped `lastCheckedAt`, so the monitor read the timestamp as 0 and pruned at once. The lifecycle now keeps the timestamp on terminal states, and the monitor records its own `lastSeenAt` on every poll and prunes on that. Tests: a NO_TRADE candidate survives the first drop and at 23 hours, and is pruned after 24 hours.

Open point (not changed): Gemini score normalization accepts any non-empty `zoneQuality` evidence text without checking that it refers to an order block or breaker. The prompt is corrected; server-side validation of that evidence is a recommended follow-up.
