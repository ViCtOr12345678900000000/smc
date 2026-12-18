// Durable chart/analysis candle cache. Uses a dedicated table; never writes to smc_kv.
const SUPABASE_URL = process.env.SUPABASE_URL;
const SUPABASE_KEY = process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;
const ENABLED = Boolean(SUPABASE_URL && SUPABASE_KEY);
const TABLE = 'smc_candles';
const KEEP = 1000;

function headers(extra = {}) {
  return { apikey: SUPABASE_KEY, Authorization: `Bearer ${SUPABASE_KEY}`, 'Content-Type': 'application/json', ...extra };
}
function cleanRows(symbol, timeframe, candles) {
  const updatedAt = new Date().toISOString();
  return (Array.isArray(candles) ? candles : []).map(c => {
    const timestamp = Number(c.time ?? c.timestamp ?? c.openTime);
    if (!Number.isFinite(timestamp) || timestamp <= 0) return null;
    const row = {
      symbol: String(symbol).toUpperCase(), timeframe: String(timeframe).toLowerCase(),
      candle_time: new Date(timestamp).toISOString(),
      open: Number(c.open), high: Number(c.high), low: Number(c.low), close: Number(c.close),
      volume: Number(c.volume ?? 0), complete: c.complete !== false, updated_at: updatedAt,
    };
    return [row.open, row.high, row.low, row.close].every(Number.isFinite) ? row : null;
  }).filter(Boolean);
}

export async function loadStoredCandles(symbol, timeframe, limit = KEEP) {
  if (!ENABLED) return null;
  try {
    const params = new URLSearchParams({
      select: 'candle_time,open,high,low,close,volume,complete',
      symbol: `eq.${String(symbol).toUpperCase()}`,
      timeframe: `eq.${String(timeframe).toLowerCase()}`,
      order: 'candle_time.desc', limit: String(Math.min(KEEP, Math.max(1, Number(limit) || KEEP))),
    });
    const res = await fetch(`${SUPABASE_URL}/rest/v1/${TABLE}?${params}`, { headers: headers() });
    if (!res.ok) throw new Error(`read failed (${res.status}): ${(await res.text()).slice(0, 300)}`);
    const rows = await res.json();
    return rows.reverse().map(r => ({ time: Date.parse(r.candle_time), open: Number(r.open), high: Number(r.high), low: Number(r.low), close: Number(r.close), volume: Number(r.volume || 0), complete: r.complete !== false }));
  } catch (error) {
    console.warn(`[CandleStore] Read skipped for ${symbol} ${timeframe}: ${error.message}`);
    return null;
  }
}

export async function saveStoredCandles(symbol, timeframe, candles) {
  const label = `${String(symbol).toUpperCase()} ${String(timeframe).toLowerCase()}`;
  if (!ENABLED) {
    console.warn(`[CandleStore] Save unavailable for ${label}: missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY/SUPABASE_SECRET_KEY`);
    return false;
  }
  const inputCount = Array.isArray(candles) ? candles.length : 0;
  const rows = cleanRows(symbol, timeframe, candles).slice(-KEEP);
  if (!rows.length) {
    console.warn(`[CandleStore] Save skipped for ${label}: received ${inputCount} candles, but none had valid timestamps and OHLC values`);
    return false;
  }
  try {
    const res = await fetch(`${SUPABASE_URL}/rest/v1/rpc/upsert_smc_candles`, {
      method: 'POST', headers: headers(), body: JSON.stringify({ p_rows: rows, p_keep: KEEP }),
    });
    if (!res.ok) throw new Error(`upsert/prune failed (${res.status}): ${(await res.text()).slice(0, 500)}`);
    let affected = null;
    try { affected = await res.json(); } catch {}
    console.log(`[CandleStore] Saved ${label}: ${rows.length} candles submitted; database upsert result=${JSON.stringify(affected) ?? 'accepted'}; retained latest ${KEEP}`);
    return true;
  } catch (error) {
    console.error(`[CandleStore] Save FAILED for ${label}: ${error.message}`);
    return false;
  }
}

export function isCandlePersistenceEnabled() { return ENABLED; }
