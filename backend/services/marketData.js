import 'dotenv/config';
import axios from 'axios';

const API_KEY = process.env.TWELVE_DATA_KEY;

// --- Cache + In-flight dedup: stops 429 ---
const cache = new Map(); // key -> { time, data }
const inflight = new Map(); // key -> Promise
const CACHE_TTL = 60000; // 60s - free plan is 8 credits/min, so we MUST cache

// Symbols NOT on free plan - fail fast, don't waste credits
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
  const map = {
    '15m': '15min', '15min': '15min',
    '5m': '5min', '5min': '5min',
    '1m': '1min', '1min': '1min',
    '30m': '30min', '30min': '30min',
    '1h': '1h', '60m': '1h', '1hour': '1h',
    '4h': '4h', '4hour': '4h',
    '1d': '1day', '1day': '1day',
  };
  return map[t] || t;
}

export async function getCandles(symbol, tf = '15m', outputsize = 100) {
  if (!API_KEY) throw new Error('TWELVE_DATA_KEY missing');

  const tdSymbol = toTDSymbol(symbol);

  // Don't even call API for paid-only symbols
  if (PAID_ONLY.includes(tdSymbol)) {
    throw new Error(`${tdSymbol} requires Grow/Venture plan - removed from free tier`);
  }

  const interval = toTDInterval(tf);
  const size = interval === '1h' || interval === '4h' ? Math.min(outputsize, 100) : outputsize;
  const key = `${tdSymbol}-${interval}-${size}`;

  // 1. Return cache if fresh
  const cached = cache.get(key);
  if (cached && Date.now() - cached.time < CACHE_TTL) {
    return cached.data;
  }

  // 2. If same request already running, wait for it - don't make duplicate call
  if (inflight.has(key)) return inflight.get(key);

  const promise = (async () => {
    try {
      const res = await axios.get('https://api.twelvedata.com/time_series', {
        params: { symbol: tdSymbol, interval, outputsize: size, apikey: API_KEY, format: 'JSON' },
        timeout: 15000,
      });

      if (res.data.status === 'error' || res.data.code) {
        // On 429, return stale cache instead of crashing
        if (res.data.code === 429 && cached) {
          console.warn(`429 for ${key} - serving stale cache`);
          return cached.data;
        }
        console.error(`TwelveData error [${tdSymbol} ${interval}]:`, res.data.message);
        throw new Error(res.data.message || `TwelveData ${res.data.code}`);
      }

      const values = res.data.values || [];
      const candles = values.reverse().map(v => ({
        time: new Date(v.datetime).getTime(),
        open: parseFloat(v.open),
        high: parseFloat(v.high),
        low: parseFloat(v.low),
        close: parseFloat(v.close),
        volume: parseFloat(v.volume || 0),
      }));

      cache.set(key, { time: Date.now(), data: candles });
      return candles;
    } catch (e) {
      // On 429, serve stale cache if we have it
      if ((e.response?.data?.code === 429 || e.message?.includes('429')) && cached) {
        console.warn(`429 for ${key} - serving stale cache`);
        return cached.data;
      }
      console.error(`getCandles failed ${tdSymbol} ${interval}:`, e.response?.data || e.message);
      throw e;
    } finally {
      inflight.delete(key);
    }
  })();

  inflight.set(key, promise);
  return promise;
}

export async function getMTFCandles(symbol) {
  const [m15, h1, h4] = await Promise.all([
    getCandles(symbol, '15m', 100),
    getCandles(symbol, '1h', 100),
    getCandles(symbol, '4h', 100),
  ]);
  return { '15m': m15, '1H': h1, '4H': h4, '1h': h1, '4h': h4 };
}