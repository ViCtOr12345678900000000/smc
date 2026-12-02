import { useEffect, useState, useRef } from 'react';
import { API_URL, WS_URL } from '../lib/api';

// Simple in-memory cache: symbol-tf -> { data, time }
const cache = new Map();
const CACHE_TTL = 60 * 1000; // 60s - don't re-hit Twelve Data if we just fetched it

export function useLiveAnalysis(symbol, tf = '15m') {
  const [data, setData] = useState(() => {
    const key = `${symbol}-${tf}`;
    const hit = cache.get(key);
    return hit && Date.now() - hit.time < CACHE_TTL ? hit.data : null;
  });
  const [loading, setLoading] = useState(!data);
  const [live, setLive] = useState(false);
  const wsRef = useRef(null);
  const retryRef = useRef(null);
  const lastWsUpdate = useRef(0);

  useEffect(() => {
    let mounted = true;
    const key = `${symbol}-${tf}`;
    const hit = cache.get(key);

    // 1. If we have fresh cache, show it instantly, don't show loading spinner
    if (hit && Date.now() - hit.time < CACHE_TTL) {
      setData(hit.data);
      setLoading(false);
    } else {
      // Keep old data on screen while fetching new one - NO setData(null)
      // This is what stops the black chart flash
      setLoading(true);
    }
    setLive(false);

    const controller = new AbortController();

    // 2. Initial HTTP fetch - abortable, cached
    fetch(`${API_URL}/api/analysis/${symbol}?tf=${tf}`, { signal: controller.signal })
      .then(r => r.json())
      .then(d => {
        if (!mounted) return;
        cache.set(key, { data: d, time: Date.now() });
        setData(d);
        setLoading(false);
      })
      .catch((err) => {
        if (err.name === 'AbortError') return;
        if (mounted) setLoading(false);
      });

    // 3. WebSocket - same as before, but throttled to 1 update / sec
    const connect = () => {
      if (!mounted) return;
      const ws = new WebSocket(`${WS_URL}/ws`);
      wsRef.current = ws;

      ws.onopen = () => {
        ws.send(JSON.stringify({ type: 'subscribe', symbol, tf }));
        if (mounted) setLive(true);
      };

      ws.onmessage = (e) => {
        try {
          const msg = JSON.parse(e.data);
          if (msg.type === 'update' && msg.symbol === symbol) {
            const now = Date.now();
            if (now - lastWsUpdate.current < 1000) return; // throttle
            lastWsUpdate.current = now;
            setData(prev => ({ ...prev, ...msg.engine, price: msg.price, candles: msg.candles, lastCandle: msg.candle }));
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
      controller.abort(); // kill stale fetch when you switch TF fast
      clearTimeout(retryRef.current);
      if (wsRef.current) wsRef.current.close();
    };
  }, [symbol, tf]);

  return { data, loading, live };
}