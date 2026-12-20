# Gemini Pro Trader Upgrade — Round 5

## Live monitoring integration

Round 5 adds an opt-in monitoring worker that refreshes the existing `/api/analysis/:symbol` pipeline for a configured watchlist. This means market data, Engine-owned zone registry, Gemini's independent setup analysis, shared 20-point scoring, candidate validation and existing publication safeguards remain on the same production path.

### Enable

Set these backend environment variables:

```env
GEMINI_AUTONOMOUS_MONITOR_ENABLED=true
GEMINI_MONITOR_SYMBOLS=XAUUSD,XAGUSD,EURUSD,GBPUSD,USDJPY,AUDUSD,BTCUSD,ETHUSD
GEMINI_MONITOR_TF=1H
GEMINI_MONITOR_INTERVAL_MS=300000
GEMINI_MONITOR_TIMEOUT_MS=90000
# Optional when the service is not listening on localhost:
# GEMINI_MONITOR_BASE_URL=https://your-backend-host
```

The monitor is disabled by default to avoid unexpected Gemini/API usage. It runs one scan batch immediately at startup and then at the configured interval. Symbols are scanned sequentially to avoid request bursts. Concurrent scan batches are coalesced; a failed symbol does not stop the remaining watchlist.

### Status and manual run

- `GET /api/monitor/status` — current monitor state and latest per-symbol Gemini assessment.
- `POST /api/monitor/run-once` — run one watchlist pass immediately.

### Safety boundaries

- This worker does **not** place broker orders or manage open positions.
- It does not bypass Engine zones, Gemini scoring, completed-candle confirmation, trade geometry, publication qualification, deduplication, or existing alert settings.
- A `CONFIRMED` assessment remains a qualified signal/alert according to the existing pipeline; it is not proof of profitability or a broker fill.
- The monitor forces a fresh analysis request rather than serving the route's normal cached response.
- Live operation requires valid provider credentials, Gemini credentials, reachable backend URL, and configured persistent services where required by existing publication safeguards.
