import WebSocket from 'ws';
import { getSettings } from './settings.js';

let tdWs = null;
const listeners = new Set();

export function onPriceTick(cb) {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

function mapSymbol(s) {
  const up = String(s).toUpperCase();
  if (up.length === 6) return `${up.slice(0, 3)}/${up.slice(3)}`;
  return up;
}

function subscribe() {
  if (!tdWs || tdWs.readyState !== WebSocket.OPEN) return;
  const settings = getSettings();
  const wsSymbols = (settings.symbols || []).map(mapSymbol);
  if (!wsSymbols.length) return;
  console.log('✅ Twelve Data WS subscribing:', wsSymbols);
  tdWs.send(JSON.stringify({ action: 'subscribe', params: { symbols: wsSymbols.join(',') } }));
}

// INTEGRATED: Call this after Settings save, so new symbols start streaming without restart
export function resubscribeTwelveDataWS() {
  subscribe();
}

export function startTwelveDataWS() {
  const key = process.env.TWELVE_DATA_KEY;
  if (!key) {
    console.log('⚠️ No TWELVE_DATA_KEY, WS disabled, using REST polling');
    return;
  }
  if (tdWs) return;

  tdWs = new WebSocket(`wss://ws.twelvedata.com/v1/quotes/price?apikey=${key}`);

  tdWs.on('open', () => {
    console.log('✅ Twelve Data WS connected');
    subscribe();
  });

  tdWs.on('message', (data) => {
    try {
      const msg = JSON.parse(data.toString());
      // INTEGRATED: Twelve Data sends { event: 'heartbeat' } / { event: 'subscribe-status' } — ignore, don't crash
      if (msg.event) return;
      if (msg.symbol && msg.price) {
        // FIXED: Convert back XAU/USD -> XAUUSD so server.js matches settings.symbols
        const symbol = msg.symbol.replace('/', '');
        for (const cb of listeners) {
          cb({ symbol, price: +msg.price, time: msg.timestamp * 1000 });
        }
      }
    } catch {}
  });

  tdWs.on('close', () => {
    console.log('Twelve Data WS closed, reconnecting in 5s...');
    tdWs = null;
    setTimeout(startTwelveDataWS, 5000);
  });

  tdWs.on('error', (e) => console.error('Twelve Data WS error:', e.message));
}