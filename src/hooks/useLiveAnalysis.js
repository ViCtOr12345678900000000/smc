import { useEffect, useState, useRef } from 'react';
import { API_URL, WS_URL } from '../lib/api';

const cache = new Map();
const CACHE_TTL = 60 * 1000;

export function useLiveAnalysis(symbol, tf = '30m') {
  const safeTf = ['30m', '1H', '4H'].includes(tf) ? tf : '30m';
  const key = `${symbol}-${safeTf}`;

  // INTEGRATED: Start from cache if fresh — instant first paint, no spinner
  const [data, setData] = useState(() => {
    const hit = cache.get(key);
    return hit && Date.now() - hit.time < CACHE_TTL ? hit.data : null;
  });
  // INTEGRATED: loading = true only if NO data at all. Was: setLoading(true) on every symbol change,
  // which made App.jsx blank the chart even when old data was still valid.
  const [loading, setLoading] = useState(() => {
    const hit = cache.get(key);
    return !(hit && Date.now() - hit.time < CACHE_TTL);
  });
  const [live, setLive] = useState(false);
  const wsRef = useRef(null);
  const retryRef = useRef(null);
  const lastWsUpdate = useRef(0);
  const requestIdRef = useRef(0);

  useEffect(() => {
    // INTEGRATED FIX: symbol === null means "don't load" (Signals / Overview page).
    // Was: fetched /api/analysis/null → backend returned NO_TRADE 0/20 → overwrote real TESTING 14/20.
    // Now: do nothing, keep last real data. App.jsx decides when to pass null.
    if (!symbol) {
      setLoading(false);
      return;
    }

    let mounted = true;
    const thisKey = `${symbol}-${safeTf}`;
    const hit = cache.get(thisKey);

    // INTEGRATED: Never setData(null). Keep old symbol's data visible while new one loads.
    // Was: App + ChartPanel blanked because data went null on every select.
    if (hit && Date.now() - hit.time < CACHE_TTL) {
      setData(hit.data);
      setLoading(false);
    } else if (!hit) {
      // No cache for this symbol — keep old data, but show loading state for first-ever load
      // App.jsx only shows spinner when data === null, so this is safe.
      setLoading(prev => prev);
    }
    // If we have stale cache (>60s), keep it visible too, refetch in background below.
    setLive(false);
    lastWsUpdate.current = 0;

    const controller = new AbortController();
    // INTEGRATED: Race guard — only latest symbol/tf fetch can write.
    // Fast-clicking XAU -> BTC -> ETH used to let slow XAU response overwrite ETH.
    const myRequestId = ++requestIdRef.current;

    fetch(`${API_URL}/api/analysis/${symbol}?tf=${safeTf}`, { signal: controller.signal })
      .then(r => {
        if (!r.ok) throw new Error(`Analysis ${r.status}`);
        return r.json();
      })
      .then(d => {
        if (!mounted) return;
        if (myRequestId !== requestIdRef.current) return; // stale, ignore
        // INTEGRATED FIX: Never accept a NO_TRADE 0/20 for a null/invalid symbol as real data.
        if (!d?.symbol || d.symbol === 'null' || d.symbol === 'undefined') return;
        cache.set(thisKey, { data: d, time: Date.now() });
        setData(d);
        setLoading(false);
      })
      .catch((err) => {
        if (err.name === 'AbortError') return;
        if (!mounted) return;
        if (myRequestId !== requestIdRef.current) return;
        // INTEGRATED: On error, keep old / cached data, just stop loading.
        // Was: setLoading(false) with data=null = blank chart + error.
        setLoading(false);
      });

    const connect = () => {
      if (!mounted) return;
      const ws = new WebSocket(`${WS_URL}/ws`);
      wsRef.current = ws;
      ws.onopen = () => {
        ws.send(JSON.stringify({ type: 'subscribe', symbol, tf: safeTf }));
        if (mounted) setLive(true);
      };
      ws.onmessage = (e) => {
        try {
          const msg = JSON.parse(e.data);
          if (msg.type === 'update' && msg.symbol === symbol) {
            const now = Date.now();
            if (now - lastWsUpdate.current < 1000) return;
            lastWsUpdate.current = now;
            // INTEGRATED: Merge WS tick into current data, never replace full analysis.
            // WS payload has no reactionZones / gemini fields — replacing would wipe Gemini zones.
            setData(prev => {
              if (!prev) return prev;
              return { ...prev, price: msg.price ?? prev.price, candles: msg.candles ?? prev.candles, lastCandle: msg.candle ?? prev.lastCandle };
            });
          }
        } catch {}
      };
      ws.onclose = () => {
        if (mounted) {
          setLive(false);
          retryRef.current = setTimeout(connect, 5000);
        }
      };
      ws.onerror = () => ws.close();
    };
    connect();

    return () => {
      mounted = false;
      controller.abort();
      clearTimeout(retryRef.current);
      if (wsRef.current) {
        try { wsRef.current.close(); } catch {}
        wsRef.current = null;
      }
    };
  }, [symbol, safeTf]);

  return { data, loading, live };
}
