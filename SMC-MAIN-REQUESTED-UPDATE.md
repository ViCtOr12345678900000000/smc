# SMC-MAIN — Requested Integration Update

This update builds on the selective V9.2 integration while preserving SMC-MAIN's independent Engine/Gemini architecture, countertrend handling, original 0–20 score format, and the established Engine minimum of **15/20**. The Phase 8 threshold-12 change is not included.

## Included changes

### 1. Durable candle archive
- Added `backend/services/candlePersistence.js` and `backend/supabase/smc_candles_migration.sql` from V9.2.
- Successful OANDA and Binance candle fetches now upsert candles to Supabase `smc_candles`.
- The archive retains the latest 1,000 candles for each symbol/timeframe.
- On a cold start/provider outage, the market-data service can restore archived candles as stale chart context. Stale candles are excluded from closed-candle confirmation checks.

### 2. Durable zone and 4H level persistence
- Gemini's daily bullish/bearish 4H market map remains persisted through `smc_kv`.
- Engine-owned 4H zones are persisted before Gemini is called, so they remain available when Gemini is disabled or unavailable. Gemini-owned zone categories are then merged into the same persistent registry; source ownership is retained for chart display.
- Static S/R snapshots now persist weekly, daily, **4H**, and 1H levels independently.
- Analysis and scanner now calculate static S/R using actual 4H candles. The 4H levels are returned and can remain visible while the chart timeframe changes.

### 3. Telegram sample-alert repair
- The Settings page and AlertBell now use the same `POST /api/settings/sample-setup` helper.
- Removed the old unauthenticated `GET /api/test-setup` call from AlertBell.
- Added loading/duplicate-click protection and visible success/error feedback.
- Telegram test/sample routes now report per-destination Telegram API errors (for example, an invalid chat ID or missing channel posting permission) without exposing the bot token.
- Live delivery still needs to be tested after deployment with the user's actual Telegram credentials and bot permissions.

### 4. Chart changes
- 4H is the default chart timeframe.
- Gemini's analysis/zone scan remains anchored to 4H even when the chart is viewed on 30m or 1H.
- Chart canvas and loading surface are white.
- Added an instrument selector populated from the instruments enabled in Settings.
- Chart-layer defaults: Reaction Zones and S/R Levels checked; Order Blocks, FVGs, Entry, Stop and Targets unchecked. The two defaults can still be toggled and the visibility choice is saved locally.
- 4H S/R levels and persisted reaction-zone data remain available across chart timeframe changes.

### 5. Page navigation
- Added `react-router-dom` and URL-backed page navigation while retaining the existing application shell.
- Added Vercel SPA fallback so direct page refreshes resolve to the app entry point.

### 6. Trading-history calendar
- Added a month calendar with per-day trade counts and win/loss summaries.
- Selecting a date filters the trading-history table to that date; “All dates” clears the selection.

## Supabase deployment requirements

Run these SQL files in the Supabase SQL Editor:
1. `backend/supabase/v7_persistence_migration.sql` (creates/updates the `smc_kv` persistence used by zones and S/R).
2. `backend/supabase/smc_candles_migration.sql` (creates `smc_candles` and its upsert/prune RPC).

Render environment must include:
- `SUPABASE_URL`
- `SUPABASE_SECRET_KEY` **or** `SUPABASE_SERVICE_ROLE_KEY`

Keep service-role credentials only in Render/server environment variables; do not put them in frontend variables.

## Validation performed
- Backend Engine regression suite: 27 assertions passed.
- Backend Node test suite: 28 tests passed.
- `node --check` passed for modified backend/API JavaScript files.
- TypeScript JSX transpile/parser checks passed for modified React files.
- A full Vite production build and live Telegram delivery were not performed in this environment because frontend dependencies are not installed and the live bot credentials/destination are not available here.
