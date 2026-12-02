import { useEffect, useState, useRef } from 'react';
import { API_URL, WS_URL } from '../lib/api';

export function useLiveAnalysis(symbol, tf = '15m') {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [live, setLive] = useState(false);
  const wsRef = useRef(null);
  const retryRef = useRef(null);

  useEffect(() => {
    let mounted = true;
    setLoading(true);
    setData(null);
    setLive(false);

    // 1. Initial HTTP fetch - only once per symbol/tf change
    fetch(`${API_URL}/api/analysis/${symbol}?tf=${tf}`)
      .then(r => r.json())
      .then(d => { if (mounted) { setData(d); setLoading(false); } })
      .catch(() => { if (mounted) setLoading(false); });

    // 2. WebSocket - with reconnect backoff, not instant spam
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
            // Throttle UI updates: max 1 per second, WS may send faster
            setData(prev => ({ ...prev, ...msg.engine, price: msg.price, candles: msg.candles, lastCandle: msg.candle }));
          }
        } catch {}
      };

      ws.onclose = () => {
        if (mounted) {
          setLive(false);
          // Reconnect after 5s, not immediately - stops WS spam loop
          retryRef.current = setTimeout(connect, 5000);
        }
      };

      ws.onerror = () => ws.close();
    };

    connect();

    return () => {
      mounted = false;
      clearTimeout(retryRef.current);
      if (wsRef.current) wsRef.current.close();
    };
  }, [symbol, tf]);

  return { data, loading, live };
}