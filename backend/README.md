# Engine in Control (SMC)

Smart Money Concepts trading-analysis platform.

- **Backend** (`backend/`): Express API. Deterministic SMC Engine (`backend/engine/`), Gemini analyst (`backend/services/gemini.js`), candidate lifecycle, adaptive checks, autonomous analysis monitor, backtesting, persistence (Supabase), Telegram alerts.
- **Frontend** (`src/`): React + Vite dashboard.
- **Database** (`backend/supabase/`): ordered SQL migrations.

## Setup

1. `cd backend && npm ci` and `cd .. && npm ci`.
2. Configure environment variables (see below). Never commit secrets.
3. Backend: `cd backend && npm test` (full suite), `npm start`.
4. Frontend: `npm run build`.

## Key environment variables

- `OANDA_API_KEY`, `OANDA_ACCOUNT_ID`, `OANDA_ENV` (`practice` or `live`): market data (read-only use).
- Gemini API key and model settings: see `backend/services/geminiModelManager.js`.
- `GEMINI_AUTONOMOUS_MONITOR_ENABLED=true`: start the analysis monitor at boot.
- `GEMINI_MONITOR_SYMBOLS`, `GEMINI_MONITOR_TF`, `GEMINI_MONITOR_INTERVAL_MS` (minimum 60000): monitor scope and cadence.
- `MONITOR_ADMIN_KEY`: if set, required in the `x-monitor-key` header for `/api/monitor/start`, `/stop`, `/run-once`.
- `BACKTEST_MIN_OOS_TRADES` (default 100): minimum out-of-sample trades before a backtest can pass the robustness gate.

## Safety

This project performs analysis, monitoring, and alerting only. No code path places broker orders. Keep execution in paper or demo mode until the backtest and live-analysis results have been independently verified against realistic costs.
