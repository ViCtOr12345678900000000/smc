# Candle loading and timeframe update

## Changes
- `backend/services/marketData.js`: reads the requested symbol/timeframe history from `smc_candles` first and returns it immediately. It then refreshes the same timeframe from OANDA (or Binance for supported crypto pairs) in the background and upserts the refreshed candles.
- Cold starts with no Supabase history still fetch from the market-data provider and persist the result.
- `src/components/ChartPanel.jsx`: uses the shared `API_URL` from `src/lib/api.js`, so candle requests use the same backend origin as the rest of the application.
- `ChartPanel.jsx` no longer falls back to `analysis.candles`, which may belong to the engine's H4 analysis, when a 30m/1H chart request is empty or fails. It only displays candles fetched for the selected chart timeframe (or retained candles for that same symbol/timeframe).

## Preserved behaviour
- The independent institutional analysis timeframe is not changed.
- Supabase table and migration are unchanged; persistence continues to use `smc_candles` and `upsert_smc_candles` with a 1,000-row retention limit per symbol/timeframe.
- Live market prices remain connected independently from historical candle loading.

## Deployment requirements
- Backend environment must contain `SUPABASE_URL` and `SUPABASE_SECRET_KEY` or `SUPABASE_SERVICE_ROLE_KEY`.
- The `backend/supabase/smc_candles_migration.sql` migration must already have been run in Supabase.
- `VITE_API_URL` must point to the deployed backend URL in the frontend build environment. Rebuild/redeploy the frontend after changing it.

## Verification note
The source files were syntax-checked where supported. A full Vite build could not be completed in this environment because dependency installation did not finish before the execution timeout. Verify the deployment build logs after uploading.
