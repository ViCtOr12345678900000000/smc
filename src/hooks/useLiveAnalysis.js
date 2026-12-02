import { useEffect, useState, useRef } from 'react';
import { API_URL, WS_URL } from '../lib/api';
const cache = new Map();
const CACHE_TTL = 60 * 1000;
export function useLiveAnalysis(symbol, tf = '15m') {
  const [data, setData] = useState(() => { const key = `${symbol}-${tf}`; const hit = cache.get(key); return hit && Date.now() - hit.time < CACHE_TTL ? hit.data : null; });
  const [loading, setLoading] = useState(!data);
  const [live, setLive] = useState(false);
  const wsRef = useRef(null); const retryRef = useRef(null); const lastWsUpdate = useRef(0);
  useEffect(() => {
    let mounted = true; const key = `${symbol}-${tf}`; const hit = cache.get(key);
    if (hit && Date.now() - hit.time < CACHE_TTL) { setData(hit.data); setLoading(false); } else { setLoading(true); }
    setLive(false);
    const controller = new AbortController();
    fetch(`${API_URL}/api/analysis/${symbol}?tf=${tf}`, { signal: controller.signal })
      .then(r => r.json()).then(d => { if (!mounted) return; cache.set(key, { data: d, time: Date.now() }); setData(d); setLoading(false); })
      .catch((err) => { if (err.name === 'AbortError') return; if (mounted) setLoading(false); });
    const connect = () => {
      if (!mounted) return;
      const ws = new WebSocket(`${WS_URL}/ws`); wsRef.current = ws;
      ws.onopen = () => { ws.send(JSON.stringify({ type: 'subscribe', symbol, tf })); if (mounted) setLive(true); };
      ws.onmessage = (e) => {
        try {
          const msg = JSON.parse(e.data);
          if (msg.type === 'update' && msg.symbol === symbol) {
            const now = Date.now(); if (now - lastWsUpdate.current < 1000) return; lastWsUpdate.current = now;
            // FIX: Only update price/candles from WS, never overwrite engine SR/levels
            setData(prev => {
              if (!prev) return prev;
              return { ...prev, price: msg.price ?? prev.price, candles: msg.candles ?? prev.candles, lastCandle: msg.candle ?? prev.lastCandle };
            });
          }
        } catch {}
      };
      ws.onclose = () => { if (mounted) { setLive(false); retryRef.current = setTimeout(connect, 5000); } };
      ws.onerror = () => ws.close();
    };
    connect();
    return () => { mounted = false; controller.abort(); clearTimeout(retryRef.current); if (wsRef.current) wsRef.current.close(); };
  }, [symbol, tf]);
  return { data, loading, live };
}