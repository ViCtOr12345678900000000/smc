import 'dotenv/config';
import axios from 'axios';
const API_KEY = process.env.TWELVE_DATA_KEY;
const cache = new Map();
const lastGood = new Map();
const inflight = new Map();
const CACHE_TTL = 300000;
let lastCallTime = 0;
let queue = Promise.resolve();
function queuedCall(fn) {
  const run = queue.then(async () => {
    const wait = Math.max(0, 9000 - (Date.now() - lastCallTime));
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
export async function getCandles(symbol, tf = '15m', outputsize = 100) {
  if (!API_KEY) throw new Error('TWELVE_DATA_KEY missing');
  const tdSymbol = toTDSymbol(symbol);
  if (PAID_ONLY.includes(tdSymbol)) throw new Error(`${tdSymbol} requires Grow/Venture plan`);
  const interval = toTDInterval(tf);
  const size = interval === '1h' || interval === '4h' ? Math.min(outputsize, 100) : outputsize;
  const key = `${tdSymbol}-${interval}-${size}`;
  const cached = cache.get(key);
  if (cached && Date.now() - cached.time < CACHE_TTL) return cached.data;
  if (inflight.has(key)) return inflight.get(key);
  const promise = queuedCall(async () => {
    try {
      const res = await axios.get('https://api.twelvedata.com/time_series', { params: { symbol: tdSymbol, interval, outputsize: size, apikey: API_KEY, format: 'JSON' }, timeout: 15000 });
      if (res.data.status === 'error' || res.data.code) {
        if (lastGood.has(key)) return lastGood.get(key);
        throw new Error(res.data.message || `TwelveData ${res.data.code}`);
      }
      const values = res.data.values || [];
      const candles = values.reverse().map(v => ({ time: new Date(v.datetime).getTime(), open: parseFloat(v.open), high: parseFloat(v.high), low: parseFloat(v.low), close: parseFloat(v.close), volume: parseFloat(v.volume || 0) }));
      cache.set(key, { time: Date.now(), data: candles });
      lastGood.set(key, candles);
      return candles;
    } catch (e) {
      if (lastGood.has(key)) return lastGood.get(key);
      if (cached) return cached.data;
      throw e;
    } finally { inflight.delete(key); }
  });
  inflight.set(key, promise);
  return promise;
}
export async function getMTFCandles(symbol) {
  const [m15, h1, h4] = await Promise.all([ getCandles(symbol, '15m', 100), getCandles(symbol, '1h', 100), getCandles(symbol, '4h', 100) ]);
  return { '15m': m15, '1H': h1, '4H': h4, '1h': h1, '4h': h4 };
}
export async function getHTFSRCandles(symbol) {
  const [daily, weekly] = await Promise.all([ getCandles(symbol, '1D', 200), getCandles(symbol, '1W', 100) ]);
  return { '1D': daily, '1W': weekly };
}

// NEW: PDH / PDL / PWH / PWL — previous completed candle, NOT current incomplete one
// Daily: last candle = today (incomplete), previous = yesterday = PDH/PDL
// Weekly: last candle = this week (incomplete), previous = last week = PWH/PWL
export async function getPreviousLevels(symbol) {
  const [daily, weekly] = await Promise.all([ getCandles(symbol, '1D', 10), getCandles(symbol, '1W', 10) ]);
  const prevDay = daily.length >= 2 ? daily[daily.length - 2] : null;
  const prevWeek = weekly.length >= 2 ? weekly[weekly.length - 2] : null;
  return {
    pdh: prevDay ? prevDay.high : null,
    pdl: prevDay ? prevDay.low : null,
    pwh: prevWeek ? prevWeek.high : null,
    pwl: prevWeek ? prevWeek.low : null,
    prevDayTime: prevDay ? prevDay.time : null,
    prevWeekTime: prevWeek ? prevWeek.time : null,
    // Raw for debugging
    prevDay,
    prevWeek,
  };
}

// NEW: Same levels as SR zones, ready for analysis.js
// Type is decided by current price: above = RESISTANCE, below = SUPPORT
export async function getSessionLevels(symbol, currentPrice) {
  const prev = await getPreviousLevels(symbol);
  const zones = [];
  const mk = (price, tf, source, strength) => {
    if (price == null) return null;
    return { price, type: price > currentPrice ? 'RESISTANCE' : 'SUPPORT', touches: 1, strength, tf, source };
  };
  const z1 = mk(prev.pdh, 'PDH', 'PDH', 'Medium'); if (z1) zones.push(z1);
  const z2 = mk(prev.pdl, 'PDL', 'PDL', 'Medium'); if (z2) zones.push(z2);
  const z3 = mk(prev.pwh, 'PWH', 'PWH', 'Strong'); if (z3) zones.push(z3);
  const z4 = mk(prev.pwl, 'PWL', 'PWL', 'Strong'); if (z4) zones.push(z4);
  return { levels: prev, zones };
}