import { useCallback, useEffect, useState } from 'react';
import { WS_URL, fetchAnalysis } from '../lib/api';

const analysisCache = new Map();

// Chart navigation and timeframe changes are read-only. The chart uses the
// already-computed scanner snapshot; Gemini runs only on explicit user action.
export function useLiveAnalysis(symbol, tf = '30m', scannerSnapshot = null) {
  const safeTf = ['30m', '1H', '4H'].includes(tf) ? tf : '30m';
  const key = `${symbol || 'none'}-${safeTf}`;
  const [data, setData] = useState(() => scannerSnapshot || analysisCache.get(key) || null);
  const [loading, setLoading] = useState(false);
  const [live, setLive] = useState(false);

  // Refresh displayed context when the shared scanner snapshot changes, without
  // reconnecting the price socket on every market tick.
  useEffect(() => {
    if (scannerSnapshot && scannerSnapshot.symbol === symbol) {
      setData(scannerSnapshot);
      analysisCache.set(key, scannerSnapshot);
    } else if (analysisCache.has(key)) {
      setData(analysisCache.get(key));
    }
  }, [symbol, key, scannerSnapshot]);

  // Price subscription only. No analysis/Gemini HTTP request is made here.
  useEffect(() => {
    if (!symbol) { setLive(false); return undefined; }
    let mounted = true;
    let ws;
    let retry;
    const connect = () => {
      if (!mounted) return;
      try { ws = new WebSocket(`${WS_URL}/ws`); } catch { retry = setTimeout(connect, 5000); return; }
      ws.onopen = () => {
        try { ws.send(JSON.stringify({ type: 'subscribe', symbol, tf: safeTf })); } catch {}
        if (mounted) setLive(true);
      };
      ws.onmessage = (event) => {
        try {
          const msg = JSON.parse(event.data);
          if (msg.symbol !== symbol) return;
          if (msg.type === 'price' || msg.type === 'tick' || msg.type === 'update') {
            const price = Number(msg.price ?? msg.currentPrice ?? msg.livePrice);
            if (!Number.isFinite(price)) return;
            setData(prev => prev ? { ...prev, price, livePrice: price } : prev);
          }
        } catch {}
      };
      ws.onclose = () => {
        if (!mounted) return;
        setLive(false);
        retry = setTimeout(connect, 5000);
      };
      ws.onerror = () => { try { ws?.close(); } catch {} };
    };
    connect();
    return () => {
      mounted = false;
      clearTimeout(retry);
      try { ws?.close(); } catch {}
    };
  }, [symbol, safeTf]);

  const refresh = useCallback(async () => {
    if (!symbol) return null;
    setLoading(true);
    try {
      const fresh = await fetchAnalysis(symbol, safeTf, { force: true });
      if (fresh?.symbol) {
        analysisCache.set(key, fresh);
        setData(fresh);
      }
      return fresh;
    } finally {
      setLoading(false);
    }
  }, [symbol, safeTf, key]);

  return { data, loading, live, refresh };
}
