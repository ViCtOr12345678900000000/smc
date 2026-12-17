// backend/services/priceWS.js
// INTEGRATED v10 FINAL: OANDA primary + Binance WS — NO YAHOO
// OANDA = primary for Forex/Gold | Binance = primary for Crypto + FALLBACK for Gold/Forex
// Rule: Binance fallback = DISPLAY ONLY. Entry/SL/TP never come from Binance — only from OANDA candles + Gemini.

import WebSocket from 'ws';
import axios from 'axios';
import { getSettings } from './settings.js';
import { getOandaConfig } from './oandaConfig.js';

function getOandaCreds() {
  const config = getOandaConfig();
  let token = config.token;
  let account = config.accountId;
  try {
    const s = getSettings();
    if (!token) token = s.oandaApiKey || s.oandaToken || s.OANDA_API_KEY || '';
    if (!account) account = s.oandaAccountId || s.OANDA_ACCOUNT_ID || '';
  } catch {}
  return { token: String(token || '').trim(), account: String(account || '').trim() };
}

let binWs = null;
let oandaTimer = null;
let lastOandaOkAt = 0;
let lastOandaError = '';
let oandaFailCount = 0;
const listeners = new Set();
const latestPrices = new Map();

export function normalizeSymbol(s) {
  const v = String(s || '').toUpperCase().replace(/[^A-Z]/g, '');
  if (v === 'GOLD' || v === 'XAU' || v === 'XAUUSDM') return 'XAUUSD';
  if (v.endsWith('M') && v.length > 3) return v.slice(0, -1);
  return v || String(s || '').toUpperCase();
}
export function onPriceTick(cb) { listeners.add(cb); return () => listeners.delete(cb); }
export function getLatestPrice(symbol) { const row = latestPrices.get(normalizeSymbol(symbol)); return row || null; }
function emit(symbol, price, source = '') {
  symbol = normalizeSymbol(symbol);
  if (!symbol || price == null || !Number.isFinite(Number(price))) return;
  latestPrices.set(symbol, { price: Number(price), time: Date.now(), source });
  for (const cb of listeners) { try { cb({ symbol, price: Number(price), time: Date.now(), source }); } catch {} }
}

export function getPriceFeedHealth() {
  return {
    oandaLastOkAt: lastOandaOkAt ? new Date(lastOandaOkAt).toISOString() : null,
    oandaAgeSec: lastOandaOkAt ? Math.round((Date.now() - lastOandaOkAt) / 1000) : null,
    oandaFailCount,
    lastOandaError,
    binanceConnected: binWs?.readyState === WebSocket.OPEN,
  };
}

const BINANCE_MAP = { BTCUSD: 'btcusdt', ETHUSD: 'ethusdt' };

// ✅ FALLBACK ONLY — real Binance pairs only
const BINANCE_FALLBACK_MAP = {
  XAUUSD: 'paxgusdt',
  EURUSD: 'eurusdt',
  GBPUSD: 'gbpusdt',
  AUDUSD: 'audusdt',
  NZDUSD: 'nzdusdt',
};
const BINANCE_REVERSE = {
  BTCUSDT: 'BTCUSD',
  ETHUSDT: 'ETHUSD',
  PAXGUSDT: 'XAUUSD',
  EURUSDT: 'EURUSD',
  GBPUSDT: 'GBPUSD',
  AUDUSDT: 'AUDUSD',
  NZDUSDT: 'NZDUSD',
};

const OANDA_MAP = {
  XAUUSD: 'XAU_USD', XAGUSD: 'XAG_USD', EURUSD: 'EUR_USD', GBPUSD: 'GBP_USD',
  USDJPY: 'USD_JPY', USDCHF: 'USD_CHF', USDCAD: 'USD_CAD', AUDUSD: 'AUD_USD',
  NZDUSD: 'NZD_USD', US30: 'US30_USD', NAS100: 'NAS100_USD', SPX500: 'SPX500_USD',
};
const OANDA_REVERSE = Object.fromEntries(Object.entries(OANDA_MAP).map(([k, v]) => [v, k]));

function getBinanceStreams() {
  const settings = getSettings();
  const symbols = (settings.symbols || []).map(normalizeSymbol);
  const streams = new Set();
  for (const s of symbols) if (BINANCE_MAP[s]) streams.add(`${BINANCE_MAP[s]}@ticker`);
  for (const s of symbols) if (BINANCE_FALLBACK_MAP[s]) streams.add(`${BINANCE_FALLBACK_MAP[s]}@ticker`);
  return [...streams];
}

export function resubscribePriceWS() { startPriceWS(true); }
export const resubscribeTwelveDataWS = resubscribePriceWS;

async function pollOandaOnce() {
  const { token, account } = getOandaCreds();
  if (!token || !account) {
    if (oandaFailCount === 0) console.log('[OANDA] Skipped — OANDA_API_KEY or OANDA_ACCOUNT_ID missing. Binance fallback only.');
    oandaFailCount++;
    lastOandaError = 'Missing OANDA_API_KEY / OANDA_ACCOUNT_ID';
    return;
  }
  const settings = getSettings();
  const symbols = (settings.symbols || []).map(normalizeSymbol).filter(s => OANDA_MAP[s]);
  if (!symbols.length) return;
  const instruments = symbols.map(s => OANDA_MAP[s]).join(',');
  try {
    const { baseUrl } = getOandaConfig();
    const res = await axios.get(`${baseUrl}/v3/accounts/${account}/pricing`, {
      params: { instruments }, headers: { Authorization: `Bearer ${token}` }, timeout: 8000,
    });
    const prices = res.data?.prices || [];
    let emitted = 0;
    for (const p of prices) {
      const sym = OANDA_REVERSE[p.instrument];
      if (!sym) continue;
      const bid = parseFloat(p.bids?.[0]?.price);
      const ask = parseFloat(p.asks?.[0]?.price);
      if (Number.isFinite(bid) && Number.isFinite(ask)) { emit(sym, (bid + ask) / 2, 'OANDA'); emitted++; }
      else if (p.closeoutBid) { emit(sym, parseFloat(p.closeoutBid), 'OANDA'); emitted++; }
    }
    if (emitted > 0) {
      if (oandaFailCount > 0) console.log(`[OANDA] Recovered ✅ — got ${emitted} prices`);
      lastOandaOkAt = Date.now(); oandaFailCount = 0; lastOandaError = '';
    }
  } catch (e) {
    oandaFailCount++;
    const status = e.response?.status;
    const msg = e.response?.data?.errorMessage || e.message;
    lastOandaError = `HTTP ${status || ''} ${msg}`;
    if (status === 401) console.log(`[OANDA] ❌ 401 — TOKEN INVALID / EXPIRED. Regenerate in OANDA > Paste in Render OANDA_API_KEY > Redeploy.`);
    else if (status === 404) console.log(`[OANDA] ❌ 404 — ACCOUNT ID WRONG or LIVE account with PRACTICE URL.`);
    else if (status === 429) console.log(`[OANDA] ⏳ 429 Rate limited — retrying.`);
    else console.log(`[OANDA] Poll failed (${oandaFailCount}x):`, lastOandaError, `— Binance fallback active for XAUUSD/EUR/GBP if available.`);
  }
}
function startOandaPolling() {
  if (oandaTimer) return;
  pollOandaOnce();
  oandaTimer = setInterval(pollOandaOnce, 5000);
}

export function startPriceWS(forceReconnect = false) {
  if (binWs && !forceReconnect) { startOandaPolling(); return; }
  if (binWs) { try { binWs.close(); } catch {} binWs = null; }
  const streams = getBinanceStreams();
  startOandaPolling();
  if (!streams.length) { console.log('ℹ️ No Binance symbols, Binance WS disabled (OANDA only)'); return; }
  const url = `wss://stream.binance.com:9443/stream?streams=${streams.join('/')}`;
  binWs = new WebSocket(url);
  binWs.on('open', () => console.log('✅ Binance WS connected:', streams.join(', ')));
  binWs.on('message', (data) => {
    try {
      const msg = JSON.parse(data.toString());
      const d = msg.data || msg;
      if (!d.s || !d.c) return;
      const pair = String(d.s).toUpperCase();
      const sym = BINANCE_REVERSE[pair];
      if (!sym) return;
      const price = Number(d.c);
      if (!Number.isFinite(price)) return;
      if (sym === 'BTCUSD' || sym === 'ETHUSD') { emit(sym, price, 'BINANCE'); return; }
      // Fallback — ONLY if OANDA dead >30s
      const oandaStale = !lastOandaOkAt || Date.now() - lastOandaOkAt > 30000;
      if (!oandaStale) return;
      emit(sym, price, 'BINANCE-FALLBACK');
    } catch {}
  });
  binWs.on('close', () => { console.log('Binance WS closed, reconnecting in 5s...'); binWs = null; setTimeout(() => startPriceWS(), 5000); });
  binWs.on('error', (e) => console.error('Binance WS error:', e.message));
}
export const startTwelveDataWS = startPriceWS;