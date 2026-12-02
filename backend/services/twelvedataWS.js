import WebSocket from 'ws';
import { getSettings } from './settings.js';

let tdWs = null;
const listeners = new Set();

export function onPriceTick(cb) {
  listeners.add(cb);
  return () => listeners.delete(cb);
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
    const settings = getSettings();
    // FIXED: Subscribe to ALL symbols, with Twelve format BTC/USD, XAU/USD
    const mapSymbol = (s) => {
      const up = s.toUpperCase();
      if (up.length === 6) return `${up.slice(0, 3)}/${up.slice(3)}`;
      return up;
    };
    const wsSymbols = settings.symbols.map(mapSymbol);
    console.log('✅ Twelve Data WS connected, subscribing:', wsSymbols);
    tdWs.send(JSON.stringify({ action: 'subscribe', params: { symbols: wsSymbols.join(',') } }));
  });

  tdWs.on('message', (data) => {
    try {
      const msg = JSON.parse(data.toString());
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