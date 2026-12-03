import WebSocket from 'ws';
import axios from 'axios';
import { getSettings } from './settings.js';

// INTEGRATED v6: Binance WS + Yahoo polling. TwelveData DELETED.
// - Binance WS: BTC/ETH/EUR/GBP/XAU (PAXG) — real-time, free, no key
// - Yahoo polling: USDJPY + XAGUSD (Binance has no pair) — every 5s, free, no key
// - Same interface as old file: onPriceTick(cb), startPriceWS(), resubscribePriceWS()
//   + aliases startTwelveDataWS / resubscribeTwelveDataWS so old imports don't crash

let binWs = null;
let yahooTimer = null;
const listeners = new Set();

export function onPriceTick(cb) {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

function emit(symbol, price) {
  if (!symbol || price == null || !Number.isFinite(Number(price))) return;
  for (const cb of listeners) {
    try { cb({ symbol, price: Number(price), time: Date.now() }); } catch {}
  }
}

const BINANCE_MAP = {
  BTCUSD: 'btcusdt',
  ETHUSD: 'ethusdt',
  EURUSD: 'eurusdt',
  GBPUSD: 'gbpusdt',
  XAUUSD: 'paxgusdt',
};
const YAHOO_MAP = {
  USDJPY: 'USDJPY=X',
  XAGUSD: 'SI=F',
};

function getBinanceStreams() {
  const settings = getSettings();
  const symbols = (settings.symbols || []).filter(s => BINANCE_MAP[s.toUpperCase()]);
  return symbols.map(s => `${BINANCE_MAP[s.toUpperCase()]}@ticker`);
}

function subscribeBinance() {
  if (!binWs || binWs.readyState !== WebSocket.OPEN) return;
  const settings = getSettings();
  const symbols = (settings.symbols || []).filter(s => BINANCE_MAP[s.toUpperCase()]);
  if (!symbols.length) return;
  console.log('✅ Binance WS subscribing:', symbols.join(', '));
  // Combined stream already subscribes via URL — this is for resubscribe after settings change
  // Reconnect with new streams if symbols changed
  startPriceWS(true);
}

export function resubscribePriceWS() {
  subscribeBinance();
}
// Backwards-compat alias — delete once server.js is updated
export const resubscribeTwelveDataWS = resubscribePriceWS;

async function pollYahooOnce() {
  const settings = getSettings();
  const symbols = (settings.symbols || []).filter(s => YAHOO_MAP[s.toUpperCase()]);
  for (const sym of symbols) {
    try {
      const res = await axios.get(`https://query1.finance.yahoo.com/v8/finance/chart/${YAHOO_MAP[sym]}`, {
        params: { interval: '1m', range: '1d' },
        timeout: 8000,
        headers: { 'User-Agent': 'Mozilla/5.0' },
      });
      const result = res.data?.chart?.result?.[0];
      const meta = result?.meta;
      const price = meta?.regularMarketPrice;
      if (price) emit(sym, price);
    } catch (e) {
      console.log(`Yahoo poll ${sym} failed:`, e.message);
    }
  }
}

function startYahooPolling() {
  if (yahooTimer) return;
  pollYahooOnce();
  yahooTimer = setInterval(pollYahooOnce, 5000);
}

export function startPriceWS(forceReconnect = false) {
  if (binWs && !forceReconnect) return;
  if (binWs) {
    try { binWs.close(); } catch {}
    binWs = null;
  }
  const streams = getBinanceStreams();
  startYahooPolling();
  if (!streams.length) {
    console.log('⚠️ No Binance symbols in settings, WS disabled for Binance (Yahoo polling only)');
    return;
  }
  const url = `wss://stream.binance.com:9443/stream?streams=${streams.join('/')}`;
  binWs = new WebSocket(url);

  binWs.on('open', () => {
    console.log('✅ Binance WS connected:', streams.join(', '));
  });

  binWs.on('message', (data) => {
    try {
      const msg = JSON.parse(data.toString());
      const d = msg.data || msg;
      // Binance @ticker: { s: 'BTCUSDT', c: 'last price' }
      if (d.s && d.c) {
        const pair = String(d.s).toUpperCase();
        // Reverse map: BTCUSDT -> BTCUSD, PAXGUSDT -> XAUUSD
        const reverse = { BTCUSDT: 'BTCUSD', ETHUSDT: 'ETHUSD', EURUSDT: 'EURUSD', GBPUSDT: 'GBPUSD', PAXGUSDT: 'XAUUSD' };
        const symbol = reverse[pair] || pair.replace('USDT', 'USD');
        emit(symbol, d.c);
      }
    } catch {}
  });

  binWs.on('close', () => {
    console.log('Binance WS closed, reconnecting in 5s...');
    binWs = null;
    setTimeout(() => startPriceWS(), 5000);
  });

  binWs.on('error', (e) => console.error('Binance WS error:', e.message));
}
// Backwards-compat alias
export const startTwelveDataWS = startPriceWS;