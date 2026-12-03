// backend/services/priceWS.js
import WebSocket from 'ws';
import axios from 'axios';
import { getSettings } from './settings.js';

// INTEGRATED v7: Binance WS + Yahoo polling. TwelveData DELETED.
// FIX: normalizeSymbol — XAUUSDm -> XAUUSD everywhere, so WS tick matches scanner cache.
// FIX: Gold gap — Binance PAXGUSDT != broker XAUUSDm spot. Gap is expected $5-15. Alerts show Gap, never subtract it.

let binWs = null;
let yahooTimer = null;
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
const BINANCE_MAP = { BTCUSD: 'btcusdt', ETHUSD: 'ethusdt', EURUSD: 'eurusdt', GBPUSD: 'gbpusdt', XAUUSD: 'paxgusdt' };
const YAHOO_MAP = { USDJPY: 'USDJPY=X', XAGUSD: 'SI=F' };
function getBinanceStreams() {
  const settings = getSettings();
  const symbols = (settings.symbols || []).map(normalizeSymbol).filter(s => BINANCE_MAP[s]);
  return symbols.map(s => `${BINANCE_MAP[s]}@ticker`);
}
function subscribeBinance() { if (!binWs || binWs.readyState !== WebSocket.OPEN) return; startPriceWS(true); }
export function resubscribePriceWS() { subscribeBinance(); }
export const resubscribeTwelveDataWS = resubscribePriceWS;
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
  if (binWs && !forceReconnect) return;
  if (binWs) { try { binWs.close(); } catch {} binWs = null; }
  const streams = getBinanceStreams();
  startYahooPolling();
  if (!streams.length) { console.log('⚠️ No Binance symbols, WS disabled (Yahoo only)'); return; }
  const url = `wss://stream.binance.com:9443/stream?streams=${streams.join('/')}`;
  binWs = new WebSocket(url);
  binWs.on('open', () => console.log('✅ Binance WS connected:', streams.join(', ')));
  binWs.on('message', (data) => {
    try {
      const msg = JSON.parse(data.toString());
      const d = msg.data || msg;
      if (d.s && d.c) {
        const pair = String(d.s).toUpperCase();
        const reverse = { BTCUSDT: 'BTCUSD', ETHUSDT: 'ETHUSD', EURUSDT: 'EURUSD', GBPUSDT: 'GBPUSD', PAXGUSDT: 'XAUUSD' };
        emit(reverse[pair] || pair.replace('USDT', 'USD'), d.c);
      }
    } catch {}
  });
  binWs.on('close', () => { console.log('Binance WS closed, reconnecting in 5s...'); binWs = null; setTimeout(() => startPriceWS(), 5000); });
  binWs.on('error', (e) => console.error('Binance WS error:', e.message));
}
export const startTwelveDataWS = startPriceWS;
