import axios from 'axios';

// INTEGRATED v8: OANDA + Binance + Yahoo fallback
// Forex/Gold -> OANDA spot (uses Render env: OANDA_API_KEY + OANDA_ACCOUNT_ID)
// Crypto -> Binance spot
// Fallback -> Yahoo, so chart never goes blank

const cache = new Map();
const lastGood = new Map();
const inflight = new Map();
const CACHE_TTL = 90000;
let lastCallTime = 0;
let queue = Promise.resolve();

const OANDA_TOKEN = process.env.OANDA_API_KEY || process.env.OANDA_TOKEN || '';
const OANDA_ACCOUNT = process.env.OANDA_ACCOUNT_ID || '';
const OANDA_BASE = 'https://api-fxpractice.oanda.com';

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

  // ✅ FIX: OANDA max 500 per call - paginate backwards with `to` to get full outputsize (e.g. 2000 for backtest)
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

    const batch = candles
      .filter(c => c.complete !== false)
      .map(c => ({
        time: new Date(c.time).getTime(),
        open: parseFloat(c.mid.o),
        high: parseFloat(c.mid.h),
        low: parseFloat(c.mid.l),
        close: parseFloat(c.mid.c),
        volume: parseInt(c.volume || 0, 10),
      }));

    if (!batch.length) break;
    all = [...batch, ...all];
    remaining -= batch.length;
    // Next page = everything BEFORE the oldest candle we just got
    to = new Date(batch[0].time).toISOString();
    if (batch.length < count) break; // no more history available
  }

  if (!all.length) return null;
  return all.slice(-outputsize);
}

// ---- BINANCE (crypto only now) ----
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
  return data.map(c => ({ time: c[0], open: parseFloat(c[1]), high: parseFloat(c[2]), low: parseFloat(c[3]), close: parseFloat(c[4]), volume: parseFloat(c[5] || 0) }));
}

// ---- YAHOO (fallback only) ----
function toYahooSymbol(symbol) {
  const s = cleanSymbol(symbol);
  const map = { USDJPY: 'USDJPY=X', XAGUSD: 'SI=F', XAUUSD: 'GC=F', EURUSD: 'EURUSD=X', GBPUSD: 'GBPUSD=X', BTCUSD: 'BTC-USD', ETHUSD: 'ETH-USD' };
  return map[s] || `${s}=X`;
}
function toYahooInterval(tf) {
  const t = normalizeTf(tf);
  const map = { '1m': '1m', '5m': '5m', '15m': '15m', '30m': '30m', '1h': '60m', '2h': '60m', '3h': '60m', '4h': '60m', '1d': '1d', '1w': '1wk' };
  return map[t] || '60m';
}
function aggregateCandles(candles, per) {
  if (per <= 1 || !candles?.length) return candles;
  const out = [];
  for (let i = 0; i < candles.length; i += per) {
    const chunk = candles.slice(i, i + per);
    if (!chunk.length) continue;
    out.push({ time: chunk[0].time, open: chunk[0].open, high: Math.max(...chunk.map(c => c.high)), low: Math.min(...chunk.map(c => c.low)), close: chunk[chunk.length - 1].close, volume: chunk.reduce((a, c) => a + (c.volume || 0), 0) });
  }
  return out;
}
async function getYahooCandles(symbol, tf, outputsize) {
  const interval = toYahooInterval(tf);
  const t = normalizeTf(tf);
  const range = t === '1d' ? '6mo' : t === '1w' ? '2y' : '60d';
  const res = await axios.get(`https://query1.finance.yahoo.com/v8/finance/chart/${toYahooSymbol(symbol)}`, { params: { interval, range }, timeout: 10000, headers: { 'User-Agent': 'Mozilla/5.0' } });
  const result = res.data?.chart?.result?.[0];
  const ts = result?.timestamp || [];
  const q = result?.indicators?.quote?.[0];
  if (!ts.length || !q) return null;
  const out = [];
  for (let i = 0; i < ts.length; i++) {
    if (q.close[i] == null) continue;
    out.push({ time: ts[i] * 1000, open: q.open[i], high: q.high[i], low: q.low[i], close: q.close[i], volume: q.volume[i] || 0 });
  }
  let aggregated = out;
  if (t === '2h') aggregated = aggregateCandles(out, 2);
  if (t === '3h') aggregated = aggregateCandles(out, 3);
  if (t === '4h') aggregated = aggregateCandles(out, 4);
  return aggregated.slice(-outputsize);
}

// ---- MAIN ----
export async function getCandles(symbol, tf = '30m', outputsize = 100) {
  symbol = cleanSymbol(symbol);
  const key = `${symbol}-${normalizeTf(tf)}-${outputsize}`;
  const cached = cache.get(key);
  if (cached && Date.now() - cached.time < CACHE_TTL) return cached.data;
  if (inflight.has(key)) return inflight.get(key);
  const promise = queuedCall(async () => {
    try {
      // 1. OANDA for Forex/Gold
      if (OANDA_MAP[symbol]) {
        const oanda = await getOandaCandles(symbol, tf, outputsize).catch((e) => { console.log(`OANDA ${symbol} ${tf} failed:`, e.response?.data?.errorMessage || e.message); return null; });
        if (oanda?.length) { cache.set(key, { time: Date.now(), data: oanda }); lastGood.set(key, oanda); return oanda; }
      }
      // 2. Binance for Crypto
      const binance = await getBinanceCandles(symbol, tf, outputsize).catch(() => null);
      if (binance?.length) { cache.set(key, { time: Date.now(), data: binance }); lastGood.set(key, binance); return binance; }
      // 3. Yahoo fallback
      const yahoo = await getYahooCandles(symbol, tf, outputsize).catch((e) => { console.log(`Yahoo ${symbol} ${tf} failed:`, e.message); return null; });
      if (yahoo?.length) { cache.set(key, { time: Date.now(), data: yahoo }); lastGood.set(key, yahoo); return yahoo; }
      if (lastGood.has(key)) return lastGood.get(key);
      if (cached) return cached.data;
      return [];
    } catch (e) {
      if (lastGood.has(key)) return lastGood.get(key);
      if (cached) return cached.data;
      console.error(`getCandles ${symbol}:`, e.message);
      return [];
    } finally { inflight.delete(key); }
  });
  inflight.set(key, promise);
  return promise;
}

export async function getMTFCandles(symbol) {
  symbol = cleanSymbol(symbol);
  const [m30, h1, h4] = await Promise.all([getCandles(symbol, '30m', 100), getCandles(symbol, '1h', 100), getCandles(symbol, '4h', 100)]);
  return { '30m': m30, '1H': h1, '4H': h4, '1h': h1, '4h': h4 };
}
export async function getHTFSRCandles(symbol) {
  symbol = cleanSymbol(symbol);
  const [daily, weekly] = await Promise.all([getCandles(symbol, '1D', 200), getCandles(symbol, '1W', 100)]);
  return { '1D': daily, '1W': weekly };
}
export async function getPreviousLevels(symbol) {
  symbol = cleanSymbol(symbol);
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