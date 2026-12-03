import axios from 'axios';

// INTEGRATED v6: Binance + Yahoo ONLY. TwelveData REMOVED.
// - TwelveData fallback deleted — no more TWELVE_DATA_KEY, no more credit burn.
// - Binance: BTC/ETH/EUR/GBP/XAU (PAXG proxy for gold)
// - Yahoo: USDJPY (Binance has no JPY) + XAGUSD (Binance has no silver) + fallback for all
// - Added: 15m, 2H, 3H for Binance + Yahoo + chart TF switcher

const cache = new Map();
const lastGood = new Map();
const inflight = new Map();
const CACHE_TTL = 90000; // 90s — Binance/Yahoo are free, no need for 15-min stale cache
let lastCallTime = 0;
let queue = Promise.resolve();

function queuedCall(fn) {
  const run = queue.then(async () => {
    // Binance/Yahoo are free — only 250ms throttle to avoid bursts, was 2000ms for TwelveData paid API
    const wait = Math.max(0, 250 - (Date.now() - lastCallTime));
    if (wait > 0) await new Promise(r => setTimeout(r, wait));
    lastCallTime = Date.now();
    return fn();
  });
  queue = run.catch(() => {});
  return run;
}

function normalizeTf(tf) {
  return String(tf || '30m').toLowerCase().trim();
}

// BINANCE
const BINANCE_MAP = {
  BTCUSD: 'BTCUSDT',
  ETHUSD: 'ETHUSDT',
  EURUSD: 'EURUSDT',
  GBPUSD: 'GBPUSDT',
  XAUUSD: 'PAXGUSDT', // gold proxy — will differ slightly from spot XAUUSD, expected
  // XAGUSD + USDJPY have no Binance pair — Yahoo handles them below
};
function toBinanceInterval(tf) {
  const t = normalizeTf(tf);
  const map = {
    '1m': '1m', '1min': '1m',
    '5m': '5m', '5min': '5m',
    '15m': '15m', '15min': '15m',
    '30m': '30m', '30min': '30m',
    '1h': '1h', '60m': '1h', '1hour': '1h',
    '2h': '2h', '2hour': '2h',
    '3h': '3h', '3hour': '3h',
    '4h': '4h', '4hour': '4h',
    '1d': '1d', '1day': '1d', 'daily': '1d',
    '1w': '1w', '1week': '1w', 'weekly': '1w',
  };
  return map[t] || '1h';
}
async function getBinanceCandles(symbol, tf, outputsize) {
  const pair = BINANCE_MAP[symbol.toUpperCase()];
  if (!pair) return null;
  const res = await axios.get('https://api.binance.com/api/v3/klines', {
    params: { symbol: pair, interval: toBinanceInterval(tf), limit: Math.min(outputsize, 1000) },
    timeout: 10000,
  });
  const data = res.data || [];
  if (!Array.isArray(data) || !data.length) return null;
  return data.map(c => ({
    time: c[0],
    open: parseFloat(c[1]), high: parseFloat(c[2]), low: parseFloat(c[3]),
    close: parseFloat(c[4]), volume: parseFloat(c[5] || 0),
  }));
}

// YAHOO — USDJPY + XAGUSD + fallback for everything
function toYahooSymbol(symbol) {
  const s = symbol.toUpperCase();
  const map = {
    USDJPY: 'USDJPY=X',
    XAGUSD: 'SI=F', // Silver futures — closest Yahoo proxy for XAGUSD
    XAUUSD: 'GC=F', // Gold futures — fallback if Binance PAXG fails
    EURUSD: 'EURUSD=X',
    GBPUSD: 'GBPUSD=X',
    BTCUSD: 'BTC-USD',
    ETHUSD: 'ETH-USD',
  };
  return map[s] || `${s}=X`;
}
function toYahooInterval(tf) {
  const t = normalizeTf(tf);
  // Yahoo supports: 1m, 2m, 5m, 15m, 30m, 60m, 90m, 1h, 1d, 5d, 1wk, 1mo
  // No native 2h/3h/4h — use 60m/90m and aggregate? Yahoo 90m is closest, but 60m is cleaner.
  // We fetch 60m and aggregate to 2h/3h/4h in code below.
  const map = {
    '1m': '1m', '1min': '1m',
    '5m': '5m', '5min': '5m',
    '15m': '15m', '15min': '15m',
    '30m': '30m', '30min': '30m',
    '1h': '60m', '60m': '60m', '1hour': '60m',
    '2h': '60m', '2hour': '60m',
    '3h': '60m', '3hour': '60m',
    '4h': '60m', '4hour': '60m',
    '1d': '1d', '1day': '1d', 'daily': '1d',
    '1w': '1wk', '1week': '1wk', 'weekly': '1wk',
  };
  return map[t] || '60m';
}
function aggregateCandles(candles, per) {
  if (per <= 1 || !candles?.length) return candles;
  const out = [];
  for (let i = 0; i < candles.length; i += per) {
    const chunk = candles.slice(i, i + per);
    if (!chunk.length) continue;
    out.push({
      time: chunk[0].time,
      open: chunk[0].open,
      high: Math.max(...chunk.map(c => c.high)),
      low: Math.min(...chunk.map(c => c.low)),
      close: chunk[chunk.length - 1].close,
      volume: chunk.reduce((a, c) => a + (c.volume || 0), 0),
    });
  }
  return out;
}
async function getYahooCandles(symbol, tf, outputsize) {
  const interval = toYahooInterval(tf);
  const t = normalizeTf(tf);
  // Yahoo range limits: intraday (<=60m) max 60d, daily max 5y
  const range = t === '1d' ? '6mo' : t === '1w' || t === '1week' ? '2y' : '60d';
  const res = await axios.get(`https://query1.finance.yahoo.com/v8/finance/chart/${toYahooSymbol(symbol)}`, {
    params: { interval, range },
    timeout: 10000,
    headers: { 'User-Agent': 'Mozilla/5.0' },
  });
  const result = res.data?.chart?.result?.[0];
  const ts = result?.timestamp || [];
  const q = result?.indicators?.quote?.[0];
  if (!ts.length || !q) return null;
  const out = [];
  for (let i = 0; i < ts.length; i++) {
    if (q.close[i] == null) continue;
    out.push({ time: ts[i] * 1000, open: q.open[i], high: q.high[i], low: q.low[i], close: q.close[i], volume: q.volume[i] || 0 });
  }
  // Aggregate 60m -> 2h / 3h / 4h for Yahoo (it has no native 2h/3h)
  let aggregated = out;
  if (t === '2h' || t === '2hour') aggregated = aggregateCandles(out, 2);
  if (t === '3h' || t === '3hour') aggregated = aggregateCandles(out, 3);
  if (t === '4h' || t === '4hour') aggregated = aggregateCandles(out, 4);
  return aggregated.slice(-outputsize);
}

export async function getCandles(symbol, tf = '30m', outputsize = 100) {
  const key = `${symbol.toUpperCase()}-${normalizeTf(tf)}-${outputsize}`;
  const cached = cache.get(key);
  if (cached && Date.now() - cached.time < CACHE_TTL) return cached.data;
  if (inflight.has(key)) return inflight.get(key);
  const promise = queuedCall(async () => {
    try {
      // 1. BINANCE — BTC/ETH/EUR/GBP/XAU
      const binance = await getBinanceCandles(symbol, tf, outputsize).catch(() => null);
      if (binance?.length) {
        cache.set(key, { time: Date.now(), data: binance });
        lastGood.set(key, binance);
        return binance;
      }
      // 2. YAHOO — USDJPY, XAGUSD, + fallback for all
      const yahoo = await getYahooCandles(symbol, tf, outputsize).catch((e) => { console.log(`Yahoo ${symbol} ${tf} failed:`, e.message); return null; });
      if (yahoo?.length) {
        cache.set(key, { time: Date.now(), data: yahoo });
        lastGood.set(key, yahoo);
        return yahoo;
      }
      // 3. Last good cache — never return empty if we have history
      if (lastGood.has(key)) return lastGood.get(key);
      if (cached) return cached.data;
      return [];
    } catch (e) {
      if (lastGood.has(key)) return lastGood.get(key);
      if (cached) return cached.data;
      console.error(`getCandles ${symbol}:`, e.message);
      return [];
    } finally {
      inflight.delete(key);
    }
  });
  inflight.set(key, promise);
  return promise;
}

export async function getMTFCandles(symbol) {
  const [m30, h1, h4] = await Promise.all([getCandles(symbol, '30m', 100), getCandles(symbol, '1h', 100), getCandles(symbol, '4h', 100)]);
  return { '30m': m30, '1H': h1, '4H': h4, '1h': h1, '4h': h4 };
}
export async function getHTFSRCandles(symbol) {
  const [daily, weekly] = await Promise.all([getCandles(symbol, '1D', 200), getCandles(symbol, '1W', 100)]);
  return { '1D': daily, '1W': weekly };
}
export async function getPreviousLevels(symbol) {
  const [daily, weekly] = await Promise.all([getCandles(symbol, '1D', 10), getCandles(symbol, '1W', 10)]);
  const prevDay = daily.length >= 2 ? daily[daily.length - 2] : null;
  const prevWeek = weekly.length >= 2 ? weekly[weekly.length - 2] : null;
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