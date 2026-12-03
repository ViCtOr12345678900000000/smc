import 'dotenv/config';
import axios from 'axios';

const API_KEY = process.env.TWELVE_DATA_KEY;
const cache = new Map();
const lastGood = new Map();
const inflight = new Map();
const CACHE_TTL = 900000; // 15 min — stops hammering any API
let lastCallTime = 0;
let queue = Promise.resolve();

function queuedCall(fn) {
  const run = queue.then(async () => {
    const wait = Math.max(0, 2000 - (Date.now() - lastCallTime));
    if (wait > 0) await new Promise(r => setTimeout(r, wait));
    lastCallTime = Date.now();
    return fn();
  });
  queue = run.catch(() => {});
  return run;
}

const PAID_ONLY = ['XAG/USD', 'XAGUSD'];
function toTDSymbol(symbol) {
  const s = symbol.toUpperCase();
  if (s.includes('/')) return s;
  if (s === 'XAUUSD') return 'XAU/USD';
  if (s === 'XAGUSD') return 'XAG/USD';
  if (s.length === 6) return `${s.slice(0, 3)}/${s.slice(3)}`;
  return s;
}
function toTDInterval(tf) {
  const t = String(tf).toLowerCase().trim();
  const map = { '15m': '15min', '15min': '15min', '5m': '5min', '5min': '5min', '1m': '1min', '1min': '1min', '30m': '30min', '30min': '30min', '1h': '1h', '60m': '1h', '1hour': '1h', '4h': '4h', '4hour': '4h', '1d': '1day', '1day': '1day', 'daily': '1day', '1w': '1week', '1week': '1week', 'weekly': '1week' };
  return map[t] || t;
}

// BINANCE FIRST — free, unlimited, 0 Twelve Data credits
const BINANCE_MAP = {
  BTCUSD: 'BTCUSDT',
  ETHUSD: 'ETHUSDT',
  EURUSD: 'EURUSDT',
  GBPUSD: 'GBPUSDT',
  XAUUSD: 'PAXGUSDT', // gold proxy — will differ slightly from spot XAUUSD, expected
};
function toBinanceInterval(tf) {
  const t = String(tf).toLowerCase().trim();
  const map = { '15m': '15m', '15min': '15m', '5m': '5m', '5min': '5m', '1m': '1m', '1min': '1m', '30m': '30m', '30min': '30m', '1h': '1h', '60m': '1h', '1hour': '1h', '4h': '4h', '4hour': '4h', '1d': '1d', '1day': '1d', 'daily': '1d', '1w': '1w', '1week': '1w', 'weekly': '1w' };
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

// YAHOO FOR USDJPY — Binance has NO JPY pair, so Yahoo fills it. Free, no key, 0 Twelve Data credits.
function toYahooInterval(tf) {
  const t = String(tf).toLowerCase().trim();
  const map = { '30m': '30m', '30min': '30m', '1h': '60m', '60m': '60m', '1hour': '60m', '4h': '240m', '4hour': '240m', '1d': '1d', '1day': '1d', 'daily': '1d', '1w': '1wk', '1week': '1wk', 'weekly': '1wk' };
  return map[t] || '60m';
}
async function getYahooCandles(symbol, tf, outputsize) {
  if (symbol.toUpperCase() !== 'USDJPY') return null;
  const interval = toYahooInterval(tf);
  const range = interval === '1d' ? '6mo' : interval === '1wk' ? '2y' : '5d';
  const res = await axios.get('https://query1.finance.yahoo.com/v8/finance/chart/USDJPY=X', {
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
  return out.slice(-outputsize);
}

async function getTwelveDataCandles(tdSymbol, interval, size) {
  if (!API_KEY) throw new Error('TWELVE_DATA_KEY missing');
  const res = await axios.get('https://api.twelvedata.com/time_series', {
    params: { symbol: tdSymbol, interval, outputsize: size, apikey: API_KEY, format: 'JSON' },
    timeout: 15000,
  });
  if (res.data.status === 'error' || res.data.code) throw new Error(res.data.message || `TwelveData ${res.data.code}`);
  const values = res.data.values || [];
  return values.reverse().map(v => ({
    time: new Date(v.datetime).getTime(),
    open: parseFloat(v.open), high: parseFloat(v.high), low: parseFloat(v.low),
    close: parseFloat(v.close), volume: parseFloat(v.volume || 0),
  }));
}

export async function getCandles(symbol, tf = '30m', outputsize = 100) {
  const tdSymbol = toTDSymbol(symbol);
  const interval = toTDInterval(tf);
  const size = interval === '1h' || interval === '4h' ? Math.min(outputsize, 100) : outputsize;
  const key = `${tdSymbol}-${interval}-${size}`;
  const cached = cache.get(key);
  if (cached && Date.now() - cached.time < CACHE_TTL) return cached.data;
  if (inflight.has(key)) return inflight.get(key);
  const promise = queuedCall(async () => {
    try {
      // 1. BINANCE — BTC/ETH/EUR/GBP/XAU
      const binance = await getBinanceCandles(symbol, tf, size).catch(() => null);
      if (binance?.length) {
        cache.set(key, { time: Date.now(), data: binance });
        lastGood.set(key, binance);
        return binance;
      }
      // 2. YAHOO — USDJPY only
      const yahoo = await getYahooCandles(symbol, tf, size).catch(() => null);
      if (yahoo?.length) {
        cache.set(key, { time: Date.now(), data: yahoo });
        lastGood.set(key, yahoo);
        return yahoo;
      }
      // 3. XAGUSD paid-only — don't burn a call
      if (PAID_ONLY.includes(tdSymbol)) {
        if (lastGood.has(key)) return lastGood.get(key);
        if (cached) return cached.data;
        return [];
      }
      // 4. TWELVE DATA — LAST RESORT ONLY, if Binance + Yahoo both fail
      const candles = await getTwelveDataCandles(tdSymbol, interval, size);
      cache.set(key, { time: Date.now(), data: candles });
      lastGood.set(key, candles);
      return candles;
    } catch (e) {
      if (lastGood.has(key)) return lastGood.get(key);
      if (cached) return cached.data;
      console.error(`getCandles ${symbol} (${tdSymbol}):`, e.message);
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
