import { useEffect, useState, useRef } from 'react';
import { API_URL, WS_URL } from '../lib/api';

const cache = new Map();
const CACHE_TTL = 60 * 1000;
const CHART_ANALYSIS_INTERVAL = 3 * 60 * 1000;
const LIVE_ANALYSIS_TIMEOUT_MS = 45000;

export function useLiveAnalysis(symbol, tf = '4H') {
  // Chart timeframe is view-only: keep Gemini analysis and the locked primary zone map on 4H across every chart selection.
  const safeTf = '4H';
  const key = `${symbol}-${safeTf}`;
  const [data, setData] = useState(() => {
    const hit = cache.get(key);
    return hit && Date.now() - hit.time < CACHE_TTL ? hit.data : null;
  });
  const [loading, setLoading] = useState(() => {
    const hit = cache.get(key);
    return !(hit && Date.now() - hit.time < CACHE_TTL);
  });
  const [live, setLive] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [refreshError, setRefreshError] = useState('');
  const manualRefreshRef = useRef(null);
  const wsRef = useRef(null);
  const retryRef = useRef(null);
  const pollRef = useRef(null);
  const lastWsUpdate = useRef(0);
  const requestIdRef = useRef(0);

  useEffect(() => {
    if (!symbol) {
      setLoading(false);
      return;
    }

    let mounted = true;
    let requestInFlight = false;
    let activeController = null;
    const thisKey = `${symbol}-${safeTf}`;
    const hit = cache.get(thisKey);

    if (hit && Date.now() - hit.time < CACHE_TTL) {
      setData(hit.data);
      setLoading(false);
    }
    setLive(false);
    lastWsUpdate.current = 0;

    // Initial analysis runs immediately. Subsequent chart analyses run every three minutes
    // while this chart is active; they bypass the backend response cache deliberately.
    const refreshAnalysis = async (force = false, manual = false) => {
      if (!mounted) return;
      if (manual) { setRefreshing(true); setRefreshError(''); }
      if (requestInFlight) {
        if (!manual) return;
        // A manual refresh takes priority over a background poll already in flight.
        activeController?.abort();
        for (let wait = 0; requestInFlight && wait < 50; wait++) {
          await new Promise((resolve) => setTimeout(resolve, 10));
        }
        if (!mounted || requestInFlight) { if (manual) setRefreshing(false); return; }
      }
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden' && !force) { if (manual) setRefreshing(false); return; }
      requestInFlight = true;
      const myRequestId = ++requestIdRef.current;
      const controller = new AbortController();
      activeController = controller;
      let timedOut = false;
      const timeoutId = setTimeout(() => { timedOut = true; controller.abort(); }, LIVE_ANALYSIS_TIMEOUT_MS);
      try {
        const refreshParam = force ? '&refresh=1' : '';
        const response = await fetch(`${API_URL}/api/analysis/${symbol}?tf=${safeTf}${refreshParam}`, { signal: controller.signal });
        if (!response.ok) {
          let detail = '';
          try { const body = await response.json(); detail = body?.error || body?.message || ''; } catch {}
          throw new Error(detail || `Analysis request failed (${response.status})`);
        }
        const result = await response.json();
        if (!mounted || myRequestId !== requestIdRef.current) return;
        if (!result?.symbol || result.symbol === 'null' || result.symbol === 'undefined') return;
        cache.set(thisKey, { data: result, time: Date.now() });
        setData(result);
        setLoading(false);
        const geminiStatus = String(result?.systems?.gemini?.status || result?.systems?.gemini?.validatedStatus || '').toUpperCase();
        const geminiMessage = result?.systems?.gemini?.error || result?.systems?.gemini?.reason || result?.geminiError || '';
        if (manual && (geminiStatus.includes('503') || /\b503\b|unavailable|temporarily overloaded/i.test(String(geminiMessage)))) {
          setRefreshError(String(geminiMessage || 'Gemini is temporarily unavailable. Please try again shortly.'));
        }
      } catch (error) {
        if ((error.name !== 'AbortError' || timedOut) && mounted && myRequestId === requestIdRef.current) {
          // Preserve the last successful analysis during temporary API/network failures.
          setLoading(false);
          const message = error.name === 'AbortError'
            ? `Live analysis exceeded ${Math.round(LIVE_ANALYSIS_TIMEOUT_MS / 1000)} seconds. The backend or a market-data/AI provider may be delayed.`
            : (error.message || 'Unable to load live analysis.');
          setRefreshError(message);
        }
      } finally {
        clearTimeout(timeoutId);
        if (manual) setRefreshing(false);
        requestInFlight = false;
        if (activeController === controller) activeController = null;
      }
    };

    manualRefreshRef.current = () => refreshAnalysis(true, true);
    refreshAnalysis(false);
    pollRef.current = setInterval(() => refreshAnalysis(true), CHART_ANALYSIS_INTERVAL);

    const connect = () => {
      if (!mounted) return;
      const ws = new WebSocket(`${WS_URL}/ws`);
      wsRef.current = ws;
      ws.onopen = () => {
        ws.send(JSON.stringify({ type: 'subscribe', symbol, tf: safeTf }));
        if (mounted) setLive(true);
      };
      ws.onmessage = (event) => {
        try {
          const msg = JSON.parse(event.data);
          if (msg.type === 'update' && msg.symbol === symbol) {
            const now = Date.now();
            if (now - lastWsUpdate.current < 1000) return;
            lastWsUpdate.current = now;
            setData((previous) => {
              if (!previous) return previous;
              const next = { ...previous, price: msg.price ?? previous.price, candles: msg.candles ?? previous.candles, lastCandle: msg.candle ?? previous.lastCandle };
              cache.set(thisKey, { data: next, time: cache.get(thisKey)?.time || Date.now() });
              return next;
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

    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') refreshAnalysis(true);
    };
    document.addEventListener('visibilitychange', onVisibilityChange);

    return () => {
      mounted = false;
      manualRefreshRef.current = null;
      requestIdRef.current++;
      if (activeController) activeController.abort();
      clearInterval(pollRef.current);
      clearTimeout(retryRef.current);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      if (wsRef.current) {
        try { wsRef.current.close(); } catch {}
        wsRef.current = null;
      }
    };
  }, [symbol, safeTf]);

  const refresh = () => manualRefreshRef.current?.();
  return { data, loading, live, refresh, refreshing, refreshError };
}
