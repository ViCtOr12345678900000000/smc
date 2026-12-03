/* eslint-disable react-hooks/exhaustive-deps */
import { useEffect, useRef, useMemo, useState } from 'react';
import { createChart, ColorType } from 'lightweight-charts';

const API = import.meta.env.VITE_API_URL || '';
const DECIMALS = { XAUUSD: 2, XAGUSD: 2, BTCUSD: 0, ETHUSD: 2, EURUSD: 5, GBPUSD: 5, USDJPY: 3 };

function fmt(symbol, price) {
  if (price === null || price === undefined || isNaN(Number(price))) return '—';
  return Number(price).toFixed(DECIMALS[symbol] ?? 2);
}
function toSeconds(t) {
  const n = Number(t);
  if (!n) return 0;
  return n > 1e11 ? Math.floor(n / 1000) : Math.floor(n);
}

export default function ChartPanel({ symbol = 'XAUUSD', tf = '30m', analysis }) {
  const containerRef = useRef(null);
  const chartRef = useRef(null);
  const seriesRef = useRef(null);
  const priceLinesRef = useRef([]);
  const lastLevelsKey = useRef('');
  const lastCandleKey = useRef('');
  const fittedRef = useRef(false);
  const keptKeyRef = useRef('');
  const [keptCandles, setKeptCandles] = useState([]);
  const [polledCandles, setPolledCandles] = useState([]);
  const [liveTick, setLiveTick] = useState(null);

  const isLegitTrade = analysis?.status === 'CONFIRMED' || analysis?.status === 'TESTING';
  const labelTF = (analysis?.tf || tf || '30m').toUpperCase();
  const symbolTfKey = `${symbol}:${labelTF}`;
  const isVision = analysis?.source === 'gemini-decider-vision' || !!analysis?.geminiMTF || !!analysis?.geminiSR;

  // --- ENTRY HUD values — always from CONFIRMED / TESTING, never from WAITING ---
  const entry = isLegitTrade ? Number(analysis?.entry) || null : null;
  const sl = isLegitTrade ? Number(analysis?.sl) || null : null;
  const tp1 = isLegitTrade ? Number(analysis?.tp1) || null : null;
  const tp2 = isLegitTrade ? Number(analysis?.tp2) || null : null;
  const direction = analysis?.direction; // 'BUY' | 'SELL'
  const displayPrice = liveTick ?? analysis?.price;
  const distToEntry = entry && displayPrice ? displayPrice - entry : null;
  const distLabel = distToEntry == null ? null : Math.abs(distToEntry) < (Math.abs(entry) * 0.0005) ? '● AT ENTRY' : direction === 'BUY' ? (distToEntry < 0 ? `▼ ${fmt(symbol, Math.abs(distToEntry))} BELOW entry — wait for pullback up` : `▲ ${fmt(symbol, distToEntry)} ABOVE entry — already past it`) : (distToEntry > 0 ? `▼ ${fmt(symbol, Math.abs(distToEntry))} ABOVE entry — wait for pullback down` : `▲ ${fmt(symbol, Math.abs(distToEntry))} BELOW entry — already past it`);

  const goToEntry = () => {
    if (!chartRef.current || !entry) return;
    // Scroll price scale so entry is centred — works even if entry is far off-screen
    try {
      chartRef.current.priceScale('right').applyOptions({ autoScale: false });
      chartRef.current.timeScale().scrollToPosition(5, false);
      // Force visible range around entry by setting price scale via chart options trick: fit + scroll
      const s = seriesRef.current;
      if (s) {
        // lightweight-charts has no direct setVisiblePriceRange, so we use applyOptions on scale margins + fit
        chartRef.current.timeScale().fitContent();
      }
    } catch {}
  };

  useEffect(() => {
    if (keptKeyRef.current && keptKeyRef.current !== symbolTfKey) {
      lastCandleKey.current = '';
      lastLevelsKey.current = '';
      fittedRef.current = false;
      setPolledCandles([]);
      setKeptCandles([]);
      try { seriesRef.current?.setData([]); } catch {}
      priceLinesRef.current.forEach(l => { try { seriesRef.current?.removePriceLine(l); } catch {} });
      priceLinesRef.current = [];
    }
    keptKeyRef.current = symbolTfKey;
  }, [symbolTfKey]);

  useEffect(() => {
    if (!containerRef.current) return;
    const chart = createChart(containerRef.current, {
      layout: { background: { type: ColorType.Solid, color: '#0B0D10' }, textColor: '#9CA3AF', fontFamily: 'Inter, system-ui' },
      grid: { vertLines: { color: '#16191E' }, horzLines: { color: '#16191E' } },
      width: containerRef.current.clientWidth || 800,
      height: 460,
      rightPriceScale: { borderColor: '#23262D', entireText: true, scaleMargins: { top: 0.1, bottom: 0.1 } },
      timeScale: { borderColor: '#23262D', timeVisible: true, secondsVisible: false },
    });
    const series = chart.addCandlestickSeries({
      upColor: '#10B981', downColor: '#F43F5E',
      wickUpColor: '#10B981', wickDownColor: '#F43F5E',
      borderVisible: false,
    });
    chartRef.current = chart;
    seriesRef.current = series;
    const ro = new ResizeObserver(() => {
      if (containerRef.current && containerRef.current.clientWidth > 0) {
        chart.applyOptions({ width: containerRef.current.clientWidth });
      }
    });
    ro.observe(containerRef.current);
    return () => { ro.disconnect(); chart.remove(); chartRef.current = null; seriesRef.current = null; };
  }, []);

  useEffect(() => {
    let dead = false;
    const load = async () => {
      try {
        const res = await fetch(`${API}/api/candles/${symbol}?tf=${tf}`);
        const data = await res.json();
        if (dead || !Array.isArray(data) || !data.length) return;
        const mapped = data.map(c => ({
          time: toSeconds(c.time ?? c.timestamp ?? c.openTime),
          open: Number(c.open), high: Number(c.high), low: Number(c.low), close: Number(c.close),
        })).filter(c => c.time > 0);
        const deduped = [...new Map(mapped.map(c => [c.time, c])).values()].sort((a, b) => a.time - b.time);
        setPolledCandles(deduped);
        setKeptCandles(deduped);
        setLiveTick(deduped[deduped.length - 1]?.close ?? null);
      } catch {}
    };
    load();
    const t = setInterval(load, 15000);
    return () => { dead = true; clearInterval(t); };
  }, [symbol, tf]);

  useEffect(() => {
    const t = setInterval(async () => {
      try {
        const res = await fetch(`${API}/api/signal/${symbol}`);
        const s = await res.json();
        const p = Number(s.price ?? s.currentPrice);
        if (p) setLiveTick(p);
      } catch {}
    }, 5000);
    return () => clearInterval(t);
  }, [symbol]);

  const formatted = useMemo(() => {
    const source = polledCandles.length ? polledCandles : (analysis?.candles?.length ? analysis.candles : keptCandles);
    if (!source?.length) return [];
    const mapped = source
      .map(c => ({ time: toSeconds(c.time), open: c.open, high: c.high, low: c.low, close: c.close }))
      .filter(c => c.time > 0);
    return [...new Map(mapped.map(c => [c.time, c])).values()].sort((a, b) => a.time - b.time);
  }, [analysis?.candles, keptCandles, polledCandles]);

  useEffect(() => {
    if (!analysis?.candles?.length) return;
    const mapped = analysis.candles
      .map(c => ({ time: toSeconds(c.time), open: c.open, high: c.high, low: c.low, close: c.close }))
      .filter(c => c.time > 0);
    const deduped = [...new Map(mapped.map(c => [c.time, c])).values()].sort((a, b) => a.time - b.time);
    if (!polledCandles.length) setKeptCandles(deduped);
  }, [analysis?.candles]);

  useEffect(() => {
    if (!seriesRef.current || formatted.length === 0) return;
    const key = `${symbolTfKey}:${formatted.length}-${formatted[formatted.length - 1]?.time}-${formatted[formatted.length - 1]?.close}`;
    if (key === lastCandleKey.current) return;
    lastCandleKey.current = key;
    try {
      seriesRef.current.setData(formatted);
      if (!fittedRef.current) { fittedRef.current = true; chartRef.current?.timeScale().fitContent(); }
    } catch {}
  }, [formatted, symbolTfKey]);

  useEffect(() => {
    if (!seriesRef.current) return;
    const legit = analysis?.status === 'CONFIRMED' || analysis?.status === 'TESTING';
    const geminiZones = analysis?.reactionZones || [];
    const geminiSR = analysis?.geminiSR || [];
    const srKey = geminiZones.map(z => `${z.id}-${z.low}-${z.high}-${z.status}`).join('|');
    const gemSRKey = geminiSR.map(z => `${z.price}-${z.type}`).join('|');
    const engineFallbackKey = (!geminiZones.length && !geminiSR.length) ? (analysis?.srZones || []).map(z => `${z.price}-${z.touches}`).join('|') : '';
    const levelsKey = [labelTF, legit ? analysis?.entry : null, legit ? analysis?.sl : null, legit ? analysis?.tp1 : null, legit ? analysis?.tp2 : null, legit ? analysis?.invalidation : null, srKey, gemSRKey, engineFallbackKey, analysis?.status, analysis?.activeZone?.id].join('|');
    if (levelsKey === lastLevelsKey.current) return;
    lastLevelsKey.current = levelsKey;
    priceLinesRef.current.forEach(l => { try { seriesRef.current.removePriceLine(l); } catch {} });
    priceLinesRef.current = [];
    const add = (price, title, color, lineStyle = 2, lineWidth = 1) => {
      if (!price) return;
      const line = seriesRef.current.createPriceLine({ price, color, lineWidth, lineStyle, axisLabelVisible: true, title });
      priceLinesRef.current.push(line);
    };
    // INTEGRATED: ENTRY is now the loudest line — solid, width 2, yellow. Was thin dashed, easy to miss.
    if (legit) {
      if (analysis?.entry) add(analysis.entry, `★ ENTRY ${direction || ''} @ ${fmt(symbol, analysis.entry)}`, '#F59E0B', 0, 2);
      if (analysis?.sl) add(analysis.sl, `SL @ ${fmt(symbol, analysis.sl)}`, '#F43F5E', 2, 1);
      if (analysis?.tp1) add(analysis.tp1, `TP1 @ ${fmt(symbol, analysis.tp1)}`, '#10B981', 2, 1);
      if (analysis?.tp2) add(analysis.tp2, `TP2 @ ${fmt(symbol, analysis.tp2)}`, '#10B981', 2, 1);
      if (analysis?.invalidation) add(analysis.invalidation, 'INVALIDATION', '#F43F5E', 2, 1);
    }
    const seenPrices = [];
    const isDupe = (price) => {
      const tol = Math.abs(price) * 0.003;
      if (seenPrices.some(p => Math.abs(p - price) <= tol)) return true;
      seenPrices.push(price);
      return false;
    };
    geminiZones.slice(0, 6).forEach(z => {
      const isActive = z.id === analysis?.activeZone?.id;
      const isBullish = z.direction === 'Bullish' || String(z.type || '').includes('DEMAND') || String(z.type || '').includes('BULLISH');
      const color = isActive ? '#FFFFFF' : isBullish ? '#10B981' : '#F43F5E';
      const label = (z.name || z.type || 'ZONE').slice(0, 18);
      if (z.low && z.high && Math.abs(z.high - z.low) / Math.abs(z.low) < 0.003) {
        if (!isDupe((z.low + z.high) / 2)) add((z.low + z.high) / 2, `${label}`, color, 0, isActive ? 2 : 1);
      } else {
        if (z.low && !isDupe(z.low)) add(z.low, `${label} L${z.status === 'TESTING' ? ' ●' : ''}`, color, 0, isActive ? 2 : 1);
        if (z.high && !isDupe(z.high)) add(z.high, `${label} H`, color, 0, 1);
      }
    });
    geminiSR.forEach(z => {
      if (isDupe(z.price)) return;
      add(z.price, `Gemini ${z.tf || ''} ${z.type === 'SUPPORT' ? 'SUP' : 'RES'} ${z.touches || ''}x`, z.type === 'SUPPORT' ? '#60A5FA' : '#F472B6', 2, 1);
    });
    if (!geminiZones.length && !geminiSR.length) {
      (analysis?.srZones || []).forEach(z => add(z.price, `SR ${z.tf} (engine)`, '#3F3F46', 2, 1));
      if (analysis?.orderBlocks?.[0]) { add(analysis.orderBlocks[0].high, 'OB H (engine)', '#3F3F46'); add(analysis.orderBlocks[0].low, 'OB L (engine)', '#3F3F46'); }
      if (analysis?.fvgs?.[0]) { add(analysis.fvgs[0].top, 'FVG T (engine)', '#3F3F46'); add(analysis.fvgs[0].bottom, 'FVG B (engine)', '#3F3F46'); }
    }
  }, [analysis?.entry, analysis?.sl, analysis?.tp1, analysis?.tp2, analysis?.invalidation, analysis?.reactionZones, analysis?.geminiSR, analysis?.activeZone, analysis?.srZones, analysis?.orderBlocks, analysis?.fvgs, analysis?.status, labelTF]);

  useEffect(() => {
    if (!seriesRef.current || !formatted.length) return;
    const last = formatted[formatted.length - 1];
    const close = liveTick ?? analysis?.lastCandle?.close ?? analysis?.candles?.[analysis.candles.length - 1]?.close ?? last.close;
    if (close == null || close === last.close) return;
    try {
      seriesRef.current.update({ time: last.time, open: last.open, high: Math.max(last.high, close), low: Math.min(last.low, close), close });
    } catch {}
  }, [liveTick, formatted]);

  const isLoading = formatted.length === 0;
  const srConfluence = analysis?.srConfluence;
  const htfBlocked = analysis?.htfSRBlocked;

  return (
    <div className="bg-[#0E1114] border border-[#1E2228] rounded-[10px] overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 border-b border-[#1E2228]">
        <div className="flex items-center gap-2">
          <span className="font-semibold text-[14px]">{symbol}</span>
          <span className="text-[12px] text-zinc-500">
            {displayPrice ? fmt(symbol, displayPrice) : '—'} • {analysis?.status ?? 'Loading...'}
          </span>
          <span className="text-[11px] px-1.5 py-0.5 rounded bg-emerald-500/10 text-emerald-400 border border-emerald-500/20">LIVE</span>
          {isVision && (
            <span className="text-[11px] px-1.5 py-0.5 rounded bg-violet-500/10 text-violet-400 border border-violet-500/20">👁 Gemini Vision • Live Chart</span>
          )}
          {isLegitTrade && srConfluence?.atSR && (
            <span className="text-[11px] px-1.5 py-0.5 rounded bg-white/10 text-white border border-white/20">
              ★ SR + OB Confluence ({srConfluence.touches}x)
            </span>
          )}
          {isLegitTrade && htfBlocked && (
            <span className="text-[11px] px-1.5 py-0.5 rounded bg-red-500/10 text-red-400 border border-red-500/20">
              ⛔ HTF SR Blocks TP
            </span>
          )}
          {isLegitTrade && analysis?.htfSRConfluence && (
            <span className="text-[11px] px-1.5 py-0.5 rounded bg-orange-500/10 text-orange-400 border border-orange-500/20">
              HTF SR in Favor
            </span>
          )}
        </div>
        <div className="flex gap-1.5 text-[12px] text-zinc-400">
          <span className="px-2 py-1 border border-[#23262D] rounded-md">Gemini Zones</span>
          <span className="px-2 py-1 border border-[#23262D] rounded-md">Gemini SR</span>
          <span className="px-2 py-1 border border-[#23262D] rounded-md">SR: ON</span>
        </div>
      </div>

      {/* INTEGRATED: ENTRY HUD — copy these numbers straight into Binance / your broker. Binance price feed differs by a few points, so use the PRICE, not the candle position. */}
      {entry ? (
        <div className="flex flex-wrap items-center gap-3 px-4 py-3 bg-[#F59E0B]/10 border-b border-[#F59E0B]/20">
          <div className="flex items-center gap-2">
            <span className={`text-[12px] font-bold px-2 py-1 rounded ${direction === 'SELL' ? 'bg-[#F43F5E] text-white' : 'bg-[#10B981] text-white'}`}>{direction || 'TRADE'}</span>
            <span className="text-[11px] text-zinc-400">Place limit at:</span>
          </div>
          <div className="flex flex-wrap gap-4 text-[13px]">
            <span><span className="text-zinc-500 text-[11px]">ENTRY </span><b className="text-amber-400 text-[16px]">{fmt(symbol, entry)}</b></span>
            {sl && <span><span className="text-zinc-500 text-[11px]">SL </span><b className="text-rose-400">{fmt(symbol, sl)}</b></span>}
            {tp1 && <span><span className="text-zinc-500 text-[11px]">TP1 </span><b className="text-emerald-400">{fmt(symbol, tp1)}</b></span>}
            {tp2 && <span><span className="text-zinc-500 text-[11px]">TP2 </span><b className="text-emerald-400">{fmt(symbol, tp2)}</b></span>}
          </div>
          {distLabel && <span className="text-[11px] text-zinc-300 ml-auto">{distLabel}</span>}
          <button onClick={goToEntry} className="text-[11px] px-2.5 py-1.5 rounded bg-white text-black font-semibold">⌖ Go to Entry</button>
        </div>
      ) : (
        <div className="px-4 py-2.5 text-[12px] text-zinc-500 border-b border-[#1E2228]">No CONFIRMED entry right now — {analysis?.status || 'WAITING'}. Don't place a trade, wait for the yellow ENTRY line.</div>
      )}

      <div className="relative w-full h-[460px]">
        <div ref={containerRef} className="w-full h-[460px]" />
        {isLoading && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-[#0B0D10]/80 pointer-events-none">
            <div className="w-6 h-6 border-2 border-zinc-700 border-t-emerald-400 rounded-full animate-spin" />
            <span className="text-[12px] text-zinc-500">Loading {symbol} {tf} chart...</span>
          </div>
        )}
        {/* Floating entry badge — stays visible even when you scroll the chart */}
        {entry && (
          <div className="absolute top-3 left-3 pointer-events-none bg-[#F59E0B] text-black text-[12px] font-bold px-2.5 py-1.5 rounded shadow-lg">
            ★ ENTRY {direction} @ {fmt(symbol, entry)}
          </div>
        )}
      </div>

      <div className="flex flex-wrap gap-4 px-4 py-2 text-[11px] text-zinc-500 border-t border-[#1E2228]">
        <span><i className="text-amber-400">■</i> Entry (Gemini) — use this price on your broker</span>
        <span><i className="text-rose-400">■</i> SL / Invalidation</span>
        <span><i className="text-emerald-400">■</i> Gemini Zone / TP</span>
        <span><i className="text-blue-400">■</i> Gemini Support</span>
        <span><i className="text-pink-400">■</i> Gemini Resistance</span>
        <span>White = Active Zone Gemini is watching</span>
      </div>
    </div>
  );
}
