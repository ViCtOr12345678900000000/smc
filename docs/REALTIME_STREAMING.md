# V1.2 — Real-Time Market Data and Streaming

## Scope
V1.2 adds an optional streaming layer. It does not change Supabase, Render, UptimeRobot, broker settings, or deployment configuration. Streaming is opt-in (`PTI_STREAM_AUTOSTART=false` by default).

## Providers
- **Binance Spot:** native combined WebSocket kline streams for configured crypto symbols and supported intervals. Only exchange-marked closed klines (`k.x === true`) are emitted as completed candles.
- **Twelve Data:** WebSocket price subscription for configured FX/metals symbols when `TWELVEDATA_API_KEY` is present. Observed price ticks build UTC-aligned candles. A candle is emitted only after a subsequent tick enters the next interval; no tick means no candle close event. This stream is not a bid/ask quote and does not satisfy the trade-publication spread gate.

## Endpoints
- `GET /api/streaming/status` — connection state, last-message timestamps, active candle count and recent errors.
- `POST /api/streaming/start` — start streaming.
- `POST /api/streaming/stop` — close sockets and reconnect timers.

## Configuration
- `PTI_STREAM_AUTOSTART=false` — explicit opt-in to automatic stream startup.
- `PTI_STREAM_TIMEFRAMES=1m,5m,15m` — intervals used by the Twelve Data tick-to-candle builder. Binance subscribes to the same intervals directly.
- `PTI_STREAM_SCAN_DEBOUNCE_MS=1500` — debounce completed-candle notifications before requesting a scanner cycle.
- `TWELVEDATA_API_KEY` — required for Twelve Data streaming.

## Reliability and limitations
- Requires a Node runtime with native `WebSocket` support (Node 22 recommended). If unavailable, status reports it and records an error; no polling fallback is silently substituted.
- Reconnect is attempted after socket closure. Reconnect delay is fixed and intentionally simple in this release; exponential backoff, jitter, heartbeat supervision and gap backfill are next-stage hardening items.
- Scanner notifications are debounced and scanner overlap protection remains active. The scanner still obtains its analysis snapshots from the REST market-data service; V1.2 stream events trigger a fresh cycle rather than replacing the REST candle history.
- Twelve Data's price stream does not establish executable bid/ask. FX/metals cannot pass the existing publication gate until a genuine bid/ask feed is integrated.
- WebSocket connection and automated tests do not constitute proof of provider uptime, entitlement, account limits, or production readiness. Validate provider plan permissions and live connectivity before relying on the stream.
- No live broker execution is introduced. Paper/signal-only policy remains unchanged.
