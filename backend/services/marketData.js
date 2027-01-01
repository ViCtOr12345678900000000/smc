import axios from 'axios';
import { saveStoredCandles, loadStoredCandles } from './candlePersistence.js';

// INTEGRATED v10: OANDA + Binance ONLY — NO YAHOO
// Forex/Gold -> OANDA spot (Render env: OANDA_API_KEY + OANDA_ACCOUNT_ID + OANDA_ENV=live|practice)
// Crypto -> Binance spot
// If both fail -> return last-good candles, never Yahoo
// UPGRADED: candles now carry `complete` — OANDA forming candle is NO LONGER filtered out.
// Before, OANDA filtered complete===false, Binance didn't. So h1[-1] was closed for forex but forming for crypto,
// and the old signal coordinator's h1[-2] = last-closed assumption was wrong for forex (1 candle stale).

const cache = new Map();
const lastGood = new Map();
const inflight = new Map();
const CACHE_TTL = 90000;
let lastCallTime = 0;
let queue = Promise.resolve();

const OANDA_TOKEN = process.env.OANDA_API_KEY || process.env.OANDA_TOKEN || '';
const OANDA_ACCOUNT = process.env.OANDA_ACCOUNT_ID || '';
// UPGRADED: was hardcoded to practice. Now OANDA_ENV=live -> api-fxtrade, otherwise practice.
const OANDA_ENV = String(process.env.OANDA_ENV || 'practice').toLowerCase();
const OANDA_BASE = OANDA_ENV === 'live' ? 'https://api-fxtrade.oanda.com' : 'https://api-fxpractice.oanda.com';

export function normalizeSymbol(s) {
  const raw = String(s || '').toUpperCase().trim();
  const v = raw.replace(/[^A-Z]/g, '');
  if (v === 'GOLD' || v === 'XAU' || v === 'XAUUSDM') return 'XAUUSD';
  if (v.endsWith('M') && v.length > 3) return v.slice(0, -1);
  return v || raw;
}
function cleanSymbol(symbol) { return normalizeSymbol(symbol); }

function queuedCall(fn) {
  const run = queue.then(async () => {
    const wait = Math.max(0, 250 - (Date.now() - lastCallTime));
    if (wait > 0) await new Promise(r => setTimeout(r, wait));
    lastCallTime = Date.now();
    return fn();
  });
  queue = run.catch(() => {});
  return run;
}
function normalizeTf(tf) { return String(tf || '30m').toLowerCase().trim(); }

// UPGRADED: shared helper — callers (analysis systems) should use this, not guess with [-2].
// Returns the last candle with complete !== false, or null.
export function lastClosedCandle(candles) {
  if (!Array.isArray(candles) || !candles.length) return null;
  for (let i = candles.length - 1; i >= 0; i--) {
    if (candles[i]?.complete !== false && candles[i]?._stale !== true) return candles[i];
  }
  // Never silently promote a forming candle to a closed candle.
  return null;
}

// ---- OANDA ----
const OANDA_MAP = {
  XAUUSD: 'XAU_USD',
  XAGUSD: 'XAG_USD',
  EURUSD: 'EUR_USD',
  GBPUSD: 'GBP_USD',
  USDJPY: 'USD_JPY',
  USDCHF: 'USD_CHF',
  USDCAD: 'USD_CAD',
  AUDUSD: 'AUD_USD',
  NZDUSD: 'NZD_USD',
  US30: 'US30_USD',
  NAS100: 'NAS100_USD',
  SPX500: 'SPX500_USD',
};

function toOandaGranularity(tf) {
  const t = normalizeTf(tf);
  const map = {
    '1m': 'M1', '5m': 'M5', '15m': 'M15', '30m': 'M30',
    '1h': 'H1', '2h': 'H2', '3h': 'H3', '4h': 'H4',
    '1d': 'D', '1w': 'W',
  };
  return map[t] || 'M30';
}

async function getOandaCandles(symbol, tf, outputsize) {
  const instrument = OANDA_MAP[cleanSymbol(symbol)];
  if (!instrument || !OANDA_TOKEN) {
    if (!OANDA_TOKEN) console.log('OANDA: no OANDA_API_KEY set, skipping');
    return null;
  }
  let all = [];
  let to = null;
  let remaining = Math.min(outputsize, 5000);
  while (remaining > 0) {
    const count = Math.min(remaining, 500);
    const params = { granularity: toOandaGranularity(tf), count, price: 'M' };
    if (to) params.to = to;
    const res = await axios.get(`${OANDA_BASE}/v3/instruments/${instrument}/candles`, {
      params,
      headers: { Authorization: `Bearer ${OANDA_TOKEN}` },
      timeout: 10000,
    });
    const candles = res.data?.candles || [];
    if (!candles.length) break;
    const batch = candles.map(c => ({
      time: new Date(c.time).getTime(),
      open: parseFloat(c.mid.o),
      high: parseFloat(c.mid.h),
      low: parseFloat(c.mid.l),
      close: parseFloat(c.mid.c),
      volume: parseInt(c.volume || 0, 10),
      // UPGRADED: was filtered out — now kept so callers can tell forming vs closed.
      complete: c.complete !== false,
    }));
    if (!batch.length) break;
    all = [...batch, ...all];
    remaining -= batch.length;
    to = new Date(batch[0].time).toISOString();
    if (batch.length < count) break;
  }
  if (!all.length) return null;
  // UPGRADED: OANDA paginated batches can overlap at the seam — dedupe by time, keep ascending.
  const byTime = new Map();
  for (const c of all) byTime.set(c.time, c);
  return [...byTime.values()].sort((a, b) => a.time - b.time).slice(-outputsize);
}

// ---- BINANCE (crypto only) ----
const BINANCE_MAP = { BTCUSD: 'BTCUSDT', ETHUSD: 'ETHUSDT' };
function toBinanceInterval(tf) {
  const t = normalizeTf(tf);
  const map = { '1m': '1m', '5m': '5m', '15m': '15m', '30m': '30m', '1h': '1h', '2h': '2h', '3h': '3h', '4h': '4h', '1d': '1d', '1w': '1w' };
  return map[t] || '1h';
}
async function getBinanceCandles(symbol, tf, outputsize) {
  const pair = BINANCE_MAP[cleanSymbol(symbol)];
  if (!pair) return null;
  const res = await axios.get('https://api.binance.com/api/v3/klines', { params: { symbol: pair, interval: toBinanceInterval(tf), limit: Math.min(outputsize, 1000) }, timeout: 10000 });
  const data = res.data || [];
  if (!Array.isArray(data) || !data.length) return null;
  const now = Date.now();
  return data.map(c => ({
    time: c[0],
    open: parseFloat(c[1]), high: parseFloat(c[2]), low: parseFloat(c[3]), close: parseFloat(c[4]), volume: parseFloat(c[5] || 0),
    // UPGRADED: Binance has no complete flag — derive it from closeTime (c[6]).
    // Last kline is forming until its closeTime passes. This matches OANDA's complete flag.
    complete: Number(c[6]) <= now,
  }));
}

// ---- MAIN ----
async function refreshCandlesFromProvider(symbol, tf, wanted, key) {
  // Refresh is deliberately independent of the response path: Supabase history can
  // be returned immediately while the provider updates the forming/new candle.
  return queuedCall(async () => {
    try {
      let fresh = null;
      if (OANDA_MAP[symbol]) {
        const oanda = await getOandaCandles(symbol, tf, wanted).catch((e) => {
          console.log(`OANDA ${symbol} ${tf} failed:`, e.response?.data?.errorMessage || e.message);
          return null;
        });
        if (oanda?.length) fresh = oanda.map(c => ({ ...c, _source: 'OANDA', _retrievedAt: Date.now(), _stale: false }));
      }
      if (!fresh?.length) {
        const binance = await getBinanceCandles(symbol, tf, wanted).catch(() => null);
        if (binance?.length) fresh = binance.map(c => ({ ...c, _source: 'BINANCE', _retrievedAt: Date.now(), _stale: false }));
      }
      if (!fresh?.length) return null;
      cache.set(key, { time: Date.now(), data: fresh });
      lastGood.set(key, fresh);
      await saveStoredCandles(symbol, tf, fresh);
      return fresh;
    } catch (error) {
      console.warn(`[Candles] Background refresh ${symbol} ${tf} failed:`, error.message);
      return null;
    }
  });
}

export async function getCandles(symbol, tf = '30m', outputsize = 1000) {
  symbol = cleanSymbol(symbol);
  const normalizedTf = normalizeTf(tf);
  const wanted = Math.max(1, Math.min(Number(outputsize) || 1000, 5000));
  const key = `${symbol}-${normalizedTf}-${wanted}`;
  const cached = cache.get(key);
  if (cached && Date.now() - cached.time < CACHE_TTL) return cached.data;
  if (inflight.has(key)) return inflight.get(key);

  const promise = (async () => {
    try {
      // Supabase is the fast historical source. Return it before contacting a
      // market-data provider; refresh runs in the background and updates Supabase.
      const stored = await loadStoredCandles(symbol, normalizedTf, wanted);
      if (stored?.length) {
        const historical = stored.map(c => ({ ...c, _source: 'SUPABASE', _stale: true }));
        cache.set(key, { time: Date.now(), data: historical });
        lastGood.set(key, historical);
        void refreshCandlesFromProvider(symbol, normalizedTf, wanted, key);
        return historical;
      }

      // Cold start: no persisted history exists, so fetch from the provider.
      const fresh = await refreshCandlesFromProvider(symbol, normalizedTf, wanted, key);
      if (fresh?.length) return fresh;
      if (lastGood.has(key)) return lastGood.get(key).map(c => ({ ...c, _stale: true }));
      return [];
    } catch (error) {
      console.warn(`[Candles] ${symbol} ${normalizedTf} load failed:`, error.message);
      if (lastGood.has(key)) return lastGood.get(key).map(c => ({ ...c, _stale: true }));
      return [];
    } finally {
      inflight.delete(key);
    }
  })();
  inflight.set(key, promise);
  return promise;
}

// Most recent candles straight from the provider (Binance for BTC/ETH, OANDA otherwise), bypassing the
// stored history, which can lag. Only closed candles are returned. Used for live-price fallbacks.
export async function getLatestProviderCandles(symbol, tf = '1m', outputsize = 3) {
  const sym = cleanSymbol(symbol);
  const rows = BINANCE_MAP[sym]
    ? await getBinanceCandles(sym, tf, outputsize)
    : await getOandaCandles(sym, tf, outputsize);
  return (rows || []).filter(c => c && c.complete !== false);
}

export async function getMTFCandles(symbol) {
  symbol = cleanSymbol(symbol);
  // v4.7 INTEGRATED: was 100 / 100 / 100. That's the wall — 100 x 30m = 2 days.
  // Now matches the analysis route: 30m 1000 (~20 days), 1H 800 (~33 days), 4H 500 (~83 days).
  const [m30, h1, h4] = await Promise.all([getCandles(symbol, '30m', 1000), getCandles(symbol, '1h', 800), getCandles(symbol, '4h', 500)]);
  return { '30m': m30, '1H': h1, '4H': h4, '1h': h1, '4h': h4 };
}
export async function getHTFSRCandles(symbol) {
  symbol = cleanSymbol(symbol);
  // v4.7 INTEGRATED: was 200 / 100. Now 300 / 120 — 1D 300 = ~10 months, 1W 120 = ~2.3 years.
  const [daily, weekly] = await Promise.all([getCandles(symbol, '1D', 300), getCandles(symbol, '1W', 120)]);
  return { '1D': daily, '1W': weekly };
}
export async function getPreviousLevels(symbol) {
  symbol = cleanSymbol(symbol);
  const [daily, weekly] = await Promise.all([getCandles(symbol, '1D', 10), getCandles(symbol, '1W', 10)]);
  // UPGRADED: was daily[-2] — correct ONLY if [-1] is forming. Now we use lastClosedCandle, so PDH/PDL
  // are the last *completed* day/week even if the provider changes what it returns.
  const prevDay = lastClosedCandle(daily);
  const prevWeek = lastClosedCandle(weekly);
  return { pdh: prevDay ? prevDay.high : null, pdl: prevDay ? prevDay.low : null, pwh: prevWeek ? prevWeek.high : null, pwl: prevWeek ? prevWeek.low : null, prevDayTime: prevDay ? prevDay.time : null, prevWeekTime: prevWeek ? prevWeek.time : null, prevDay, prevWeek };
}
export async function getSessionLevels(symbol, currentPrice) {
  const prev = await getPreviousLevels(symbol);
  const zones = [];
  const mk = (price, tf, source, strength) => { if (price == null) return null; return { price, type: price > currentPrice ? 'RESISTANCE' : 'SUPPORT', touches: 1, strength, tf, source }; };
  const z1 = mk(prev.pdh, 'PDH', 'PDH', 'Medium'); if (z1) zones.push(z1);
  const z2 = mk(prev.pdl, 'PDL', 'PDL', 'Medium'); if (z2) zones.push(z2);
  const z3 = mk(prev.pwh, 'PWH', 'PWH', 'Strong'); if (z3) zones.push(z3);
  const z4 = mk(prev.pwl, 'PWL', 'PWL', 'Strong'); if (z4) zones.push(z4);
  return { levels: prev, zones };
}
