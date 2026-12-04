import WebSocket from 'ws';
import axios from 'axios';
import { getSettings } from './settings.js';

// INTEGRATED v8: OANDA polling + Binance WS + Yahoo fallback
// Forex/Gold -> OANDA pricing (uses OANDA_API_KEY + OANDA_ACCOUNT_ID)
// Crypto -> Binance WS (fast, correct)
// Fallback -> Yahoo

const OANDA_TOKEN = process.env.OANDA_API_KEY || process.env.OANDA_TOKEN || '';
const OANDA_ACCOUNT = process.env.OANDA_ACCOUNT_ID || '';
const OANDA_BASE = 'https://api-fxpractice.oanda.com';
const OANDA_STREAM_BASE = 'https://stream-fxpractice.oanda.com';

let binWs = null;
let yahooTimer = null;
let oandaTimer = null;
const listeners = new Set();

export function normalizeSymbol(s) {
  const v = String(s || '').toUpperCase().replace(/[^A-Z]/g, '');
  if (v === 'GOLD' || v === 'XAU' || v === 'XAUUSDM') return 'XAUUSD';
  if (v.endsWith('M') && v.length > 3) return v.slice(0, -1);
  return v || String(s || '').toUpperCase();
}
export function onPriceTick(cb) { listeners.add(cb); return () => listeners.delete(cb); }
function emit(symbol, price) {
  symbol = normalizeSymbol(symbol);
  if (!symbol || price == null || !Number.isFinite(Number(price))) return;
  for (const cb of listeners) { try { cb({ symbol, price: Number(price), time: Date.now() }); } catch {} }
}

// ---- Maps ----
const BINANCE_MAP = { BTCUSD: 'btcusdt', ETHUSD: 'ethusdt' };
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
const OANDA_REVERSE = Object.fromEntries(Object.entries(OANDA_MAP).map(([k, v]) => [v, k]));
const YAHOO_MAP = { USDJPY: 'USDJPY=X', XAGUSD: 'SI=F' };

function getBinanceStreams() {
  const settings = getSettings();
  const symbols = (settings.symbols || []).map(normalizeSymbol).filter(s => BINANCE_MAP[s]);
  return symbols.map(s => `${BINANCE_MAP[s]}@ticker`);
}
function subscribeBinance() { if (!binWs || binWs.readyState !== WebSocket.OPEN) return; startPriceWS(true); }
export function resubscribePriceWS() { subscribeBinance(); if (oandaTimer) { clearInterval(oandaTimer); oandaTimer = null; startOandaPolling(); } }
export const resubscribeTwelveDataWS = resubscribePriceWS;

// ---- OANDA polling (forex/gold) ----
async function pollOandaOnce() {
  if (!OANDA_TOKEN || !OANDA_ACCOUNT) return;
  const settings = getSettings();
  const symbols = (settings.symbols || []).map(normalizeSymbol).filter(s => OANDA_MAP[s]);
  if (!symbols.length) return;
  const instruments = symbols.map(s => OANDA_MAP[s]).join(',');
  try {
    const res = await axios.get(`${OANDA_BASE}/v3/accounts/${OANDA_ACCOUNT}/pricing`, {
      params: { instruments },
      headers: { Authorization: `Bearer ${OANDA_TOKEN}` },
      timeout: 8000,
    });
    const prices = res.data?.prices || [];
    for (const p of prices) {
      const sym = OANDA_REVERSE[p.instrument];
      if (!sym) continue;
      // mid price = (bid + ask) / 2, matches our candle mid price
      const bid = parseFloat(p.bids?.[0]?.price);
      const ask = parseFloat(p.asks?.[0]?.price);
      if (Number.isFinite(bid) && Number.isFinite(ask)) {
        emit(sym, (bid + ask) / 2);
      } else if (p.closeoutBid) {
        emit(sym, parseFloat(p.closeoutBid));
      }
    }
  } catch (e) {
    console.log(`OANDA poll failed:`, e.response?.data?.errorMessage || e.message);
  }
}
function startOandaPolling() {
  if (oandaTimer) return;
  pollOandaOnce();
  oandaTimer = setInterval(pollOandaOnce, 5000);
}

async function pollYahooOnce() {
  const settings = getSettings();
  const symbols = (settings.symbols || []).map(normalizeSymbol).filter(s => YAHOO_MAP[s]);
  for (const sym of symbols) {
    try {
      const res = await axios.get(`https://query1.finance.yahoo.com/v8/finance/chart/${YAHOO_MAP[sym]}`, { params: { interval: '1m', range: '1d' }, timeout: 8000, headers: { 'User-Agent': 'Mozilla/5.0' } });
      const result = res.data?.chart?.result?.[0];
      const price = result?.meta?.regularMarketPrice;
      if (price) emit(sym, price);
    } catch (e) { console.log(`Yahoo poll ${sym} failed:`, e.message); }
  }
}
function startYahooPolling() { if (yahooTimer) return; pollYahooOnce(); yahooTimer = setInterval(pollYahooOnce, 5000); }

export function startPriceWS(forceReconnect = false) {
  if (binWs && !forceReconnect) {
    startOandaPolling();
    startYahooPolling();
    return;
  }
  if (binWs) { try { binWs.close(); } catch {} binWs = null; }
  const streams = getBinanceStreams();
  startOandaPolling();
  startYahooPolling();
  if (!streams.length) { console.log('ℹ️ No Binance symbols, Binance WS disabled (OANDA + Yahoo only)'); return; }
  const url = `wss://stream.binance.com:9443/stream?streams=${streams.join('/')}`;
  binWs = new WebSocket(url);
  binWs.on('open', () => console.log('✅ Binance WS connected:', streams.join(', ')));
  binWs.on('message', (data) => {
    try {
      const msg = JSON.parse(data.toString());
      const d = msg.data || msg;
      if (d.s && d.c) {
        const pair = String(d.s).toUpperCase();
        const reverse = { BTCUSDT: 'BTCUSD', ETHUSDT: 'ETHUSD' };
        emit(reverse[pair] || pair.replace('USDT', 'USD'), d.c);
      }
    } catch {}
  });
  binWs.on('close', () => { console.log('Binance WS closed, reconnecting in 5s...'); binWs = null; setTimeout(() => startPriceWS(), 5000); });
  binWs.on('error', (e) => console.error('Binance WS error:', e.message));
}
export const startTwelveDataWS = startPriceWS;