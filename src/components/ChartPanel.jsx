/* eslint-disable react-hooks/exhaustive-deps */
import { useEffect, useRef, useMemo, useState } from 'react';
import { createChart, ColorType } from 'lightweight-charts';
import { connectLivePrices } from '../lib/api';

const API = import.meta.env.VITE_API_URL || '';
const DECIMALS = { XAUUSD: 2, XAGUSD: 2, BTCUSD: 0, ETHUSD: 2, EURUSD: 5, GBPUSD: 5, USDJPY: 3 };

const TF_OPTIONS = [
  { label: '15m', value: '15m' },
  { label: '30m', value: '30m' },
  { label: '1H', value: '1H' },
  { label: '2H', value: '2H' },
  { label: '3H', value: '3H' },
  { label: '4H', value: '4H' },
  { label: '1D', value: '1D' },
];
function normalizeTf(tf) {
  const t = String(tf || '30m').toLowerCase();
  if (t === '15m') return '15m';
  if (t === '30m') return '30m';
  if (t === '1h') return '1H';
  if (t === '2h') return '2H';
  if (t === '3h') return '3H';
  if (t === '4h') return '4H';
  if (t === '1d') return '1D';
  if (t === '1w') return '1W';
  return tf;
}
function fmt(symbol, price) {
  if (price === null || price === undefined || isNaN(Number(price))) return '—';
  return Number(price).toFixed(DECIMALS[symbol] ?? 2);
}
function toSeconds(t) {
  const n = Number(t);
  if (!n) return 0;
  return n > 1e11 ? Math.floor(n / 1000) : Math.floor(n);
}

// ✅ ZONE STRENGTH TIERS — NO CAP, matches gemini.js
// 1x WEAK | 2x MEDIUM | 3-4x STRONG | 5x+ VERY STRONG (FORTRESS)
function strengthFromTouches(touches) {
  if (touches >= 5) return 'VERY STRONG';
  if (touches >= 3) return 'STRONG';
  if (touches === 2) return 'MEDIUM';
  return 'WEAK';
}
function zoneColor(isBullish, strength, isActive) {
  if (isActive) return '#FFFFFF';
  if (isBullish) {
    if (strength === 'VERY STRONG') return '#00FF88';
    if (strength === 'STRONG') return '#10B981';
    if (strength === 'MEDIUM') return '#34D399';
    return '#6EE7B7';
  }
  if (strength === 'VERY STRONG') return '#FF0033';
  if (strength === 'STRONG') return '#F43F5E';
  if (strength === 'MEDIUM') return '#FB7185';
  return '#FDA4AF';
}
function zoneWidth(strength, isActive) {
  if (isActive) return 3;
  if (strength === 'VERY STRONG') return 3;
  if (strength === 'STRONG') return 2;
  return 1;
}

export default function ChartPanel({ symbol = 'XAUUSD', tf = '30m', analysis, onTfChange }) {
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

  const [showGeminiZones, setShowGeminiZones] = useState(true);
  const [showGeminiSR, setShowGeminiSR] = useState(true);
  const [showEngineSR, setShowEngineSR] = useState(true);

  const [localTf, setLocalTf] = useState(null);
  const effectiveTfRaw = localTf || tf || '30m';
  const effectiveTf = normalizeTf(effectiveTfRaw);
  const setTf = (next) => {
    const n = normalizeTf(next);
    setLocalTf(n); setPolledCandles([]); setKeptCandles([]);
    lastCandleKey.current = ''; lastLevelsKey.current = ''; fittedRef.current = false;
    if (onTfChange) onTfChange(n);
  };

  const isLegitTrade = analysis?.status === 'CONFIRMED' || analysis?.status === 'TESTING';
  const labelTF = (analysis?.tf || effectiveTf || '30m').toUpperCase();
  const symbolTfKey = `${symbol}:${labelTF}`;
  const isVision = analysis?.source === 'gemini-decider-vision' || analysis?.source === 'gemini-decider-vision-v2-smc-pa' || !!analysis?.geminiMTF || !!analysis?.geminiSR;

  const entry = isLegitTrade ? Number(analysis?.entry) || null : null;
  const sl = isLegitTrade ? Number(analysis?.sl) || null : null;
  const tp1 = isLegitTrade ? Number(analysis?.tp1) || null : null;
  const tp2 = isLegitTrade ? Number(analysis?.tp2) || null : null;
  const direction = analysis?.direction;
  const displayPrice = liveTick ?? analysis?.price;
  const distToEntry = entry && displayPrice ? displayPrice - entry : null;
  const distLabel = distToEntry == null ? null : Math.abs(distToEntry) < (Math.abs(entry) * 0.0005) ? '● AT ENTRY' : direction === 'BUY' ? (distToEntry < 0 ? `▼ ${fmt(symbol, Math.abs(distToEntry))} BELOW entry — wait for pullback up` : `▲ ${fmt(symbol, distToEntry)} ABOVE entry — already past it`) : (distToEntry > 0 ? `▼ ${fmt(symbol, Math.abs(distToEntry))} ABOVE entry — wait for pullback down` : `▲ ${fmt(symbol, Math.abs(distToEntry))} BELOW entry — already past it`);

  const goToEntry = () => {
    if (!chartRef.current || !entry) return;
    try { chartRef.current.priceScale('right').applyOptions({ autoScale: false }); chartRef.current.timeScale().scrollToPosition(5, false); if (seriesRef.current) chartRef.current.timeScale().fitContent(); } catch {}
  };

  useEffect(() => {
    if (keptKeyRef.current && keptKeyRef.current !== symbolTfKey) {
      lastCandleKey.current = ''; lastLevelsKey.current = ''; fittedRef.current = false;
      setPolledCandles([]); setKeptCandles([]);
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
      width: containerRef.current.clientWidth || 800, height: 460,
      rightPriceScale: { borderColor: '#23262D', entireText: true, scaleMargins: { top: 0.1, bottom: 0.1 } },
      timeScale: { borderColor: '#23262D', timeVisible: true, secondsVisible: false },
    });
    const series = chart.addCandlestickSeries({ upColor: '#10B981', downColor: '#F43F5E', wickUpColor: '#10B981', wickDownColor: '#F43F5E', borderVisible: false });
    chartRef.current = chart; seriesRef.current = series;
    const ro = new ResizeObserver(() => { if (containerRef.current && containerRef.current.clientWidth > 0) chart.applyOptions({ width: containerRef.current.clientWidth }); });
    ro.observe(containerRef.current);
    return () => { ro.disconnect(); chart.remove(); chartRef.current = null; seriesRef.current = null; };
  }, []);

  useEffect(() => {
    let dead = false;
    const load = async () => {
      try {
        const res = await fetch(`${API}/api/candles/${symbol}?tf=${effectiveTf}`);
        const data = await res.json();
        if (dead || !Array.isArray(data) || !data.length) return;
        const mapped = data.map(c => ({ time: toSeconds(c.time ?? c.timestamp ?? c.openTime), open: Number(c.open), high: Number(c.high), low: Number(c.low), close: Number(c.close) })).filter(c => c.time > 0);
        const deduped = [...new Map(mapped.map(c => [c.time, c])).values()].sort((a, b) => a.time - b.time);
        setPolledCandles(deduped); setKeptCandles(deduped); setLiveTick(deduped[deduped.length - 1]?.close ?? null);
      } catch {}
    };
    load(); const t = setInterval(load, 15000);
    return () => { dead = true; clearInterval(t); };
  }, [symbol, effectiveTf]);

  // ===== INTEGRATED: LIVE PRICE — WebSocket, NO Gemini =====
  // BEFORE: this was setInterval 5s -> fetch /api/signal -> Gemini call every 5s = 720 calls/hour, killed quota.
  // NOW: WS tick from OANDA / Binance, 0 Gemini, instant.
  useEffect(() => {
    const stop = connectLivePrices((tick) => {
      if (tick.symbol !== symbol) return;
      setLiveTick(tick.price);
    });
    return stop;
  }, [symbol]);

  const formatted = useMemo(() => {
    const source = polledCandles.length ? polledCandles : (analysis?.candles?.length ? analysis.candles : keptCandles);
    if (!source?.length) return [];
    const mapped = source.map(c => ({ time: toSeconds(c.time), open: c.open, high: c.high, low: c.low, close: c.close })).filter(c => c.time > 0);
    return [...new Map(mapped.map(c => [c.time, c])).values()].sort((a, b) => a.time - b.time);
  }, [analysis?.candles, keptCandles, polledCandles]);

  useEffect(() => {
    if (!analysis?.candles?.length) return;
    const mapped = analysis.candles.map(c => ({ time: toSeconds(c.time), open: c.open, high: c.high, low: c.low, close: c.close })).filter(c => c.time > 0);
    const deduped = [...new Map(mapped.map(c => [c.time, c])).values()].sort((a, b) => a.time - b.time);
    if (!polledCandles.length) setKeptCandles(deduped);
  }, [analysis?.candles]);

  useEffect(() => {
    if (!seriesRef.current || formatted.length === 0) return;
    const key = `${symbolTfKey}:${formatted.length}-${formatted[formatted.length - 1]?.time}-${formatted[formatted.length - 1]?.close}`;
    if (key === lastCandleKey.current) return;
    lastCandleKey.current = key;
    try { seriesRef.current.setData(formatted); if (!fittedRef.current) { fittedRef.current = true; chartRef.current?.timeScale().fitContent(); } } catch {}
  }, [formatted, symbolTfKey]);

  useEffect(() => {
    if (!seriesRef.current) return;
    const legit = analysis?.status === 'CONFIRMED' || analysis?.status === 'TESTING';
    const geminiZones = analysis?.reactionZones || [];
    const geminiSR = analysis?.geminiSR || [];
    const srKey = geminiZones.map(z => `${z.id}-${z.low}-${z.high}-${z.status}-${z.touches}-${z.strength}`).join('|');
    const gemSRKey = geminiSR.map(z => `${z.price}-${z.type}-${z.touches}-${z.strength}`).join('|');
    const engineFallbackKey = (!geminiZones.length && !geminiSR.length) ? (analysis?.srZones || []).map(z => `${z.price}-${z.touches}`).join('|') : '';
    const levelsKey = [labelTF, legit ? analysis?.entry : null, legit ? analysis?.sl : null, legit ? analysis?.tp1 : null, legit ? analysis?.tp2 : null, legit ? analysis?.invalidation : null, srKey, gemSRKey, engineFallbackKey, analysis?.status, analysis?.activeZone?.id, showGeminiZones, showGeminiSR, showEngineSR].join('|');
    if (levelsKey === lastLevelsKey.current) return;
    lastLevelsKey.current = levelsKey;
    priceLinesRef.current.forEach(l => { try { seriesRef.current.removePriceLine(l); } catch {} });
    priceLinesRef.current = [];
    const add = (price, title, color, lineStyle = 2, lineWidth = 1) => {
      if (!price) return;
      const line = seriesRef.current.createPriceLine({ price, color, lineWidth, lineStyle, axisLabelVisible: true, title });
      priceLinesRef.current.push(line);
    };
    if (legit) {
      if (analysis?.entry) add(analysis.entry, `★ ENTRY ${direction || ''} @ ${fmt(symbol, analysis.entry)}`, '#F59E0B', 0, 2);
      if (analysis?.sl) add(analysis.sl, `SL @ ${fmt(symbol, analysis.sl)}`, '#F43F5E', 2, 1);
      if (analysis?.tp1) add(analysis.tp1, `TP1 @ ${fmt(symbol, analysis.tp1)}`, '#10B981', 2, 1);
      if (analysis?.tp2) add(analysis.tp2, `TP2 @ ${fmt(symbol, analysis.tp2)}`, '#10B981', 2, 1);
      if (analysis?.invalidation) add(analysis.invalidation, 'INVALIDATION', '#F43F5E', 2, 1);
    }

    // ✅ 1) GEMINI REACTION ZONES = BOXES with STRENGTH — NO CAP
    // 1x WEAK (faded) | 2x MEDIUM | 3-4x STRONG (bright) | 5x+ VERY STRONG (brightest + thickest + ⭐)
    if (showGeminiZones) {
      const seenZone = [];
      const isZoneDupe = (price) => { const tol = Math.abs(price) * 0.003; if (seenZone.some(p => Math.abs(p - price) <= tol)) return true; seenZone.push(price); return false; };
      // Sort strongest first so strongest zones draw on top
      const sortedZones = [...geminiZones].sort((a, b) => (Number(b.touches || 1) - Number(a.touches || 1)));
      sortedZones.slice(0, 8).forEach(z => {
        const isActive = z.id === analysis?.activeZone?.id;
        const isBullish = z.direction === 'Bullish' || String(z.type || '').includes('DEMAND') || String(z.type || '').includes('BULLISH');
        const touches = Number(z.touches ?? z.reactions ?? 1);
        const strength = (String(z.strength || '').toUpperCase() || strengthFromTouches(touches));
        const color = zoneColor(isBullish, strength, isActive);
        const lineWidth = zoneWidth(strength, isActive);
        const shortType = String(z.type || 'ZONE').replace('BULLISH ', '').replace('BEARISH ', '').replace('MAJOR ', '');
        const star = strength === 'VERY STRONG' ? ' ⭐' : '';
        const label = `${shortType} ${touches}x ${strength}${star}`.slice(0, 30);
        if (z.low && z.high && Math.abs(z.high - z.low) / Math.abs(z.low) < 0.003) {
          if (!isZoneDupe((z.low + z.high) / 2)) add((z.low + z.high) / 2, `▭ ${label}`, color, 0, lineWidth);
        } else {
          if (z.low && !isZoneDupe(z.low)) add(z.low, `▭ ${label} L${z.status === 'TESTING' ? ' ●' : ''}`, color, 0, lineWidth);
          if (z.high && !isZoneDupe(z.high)) add(z.high, `▭ ${label} H`, color, 0, 1);
        }
      });
    }

    // ✅ 2) GEMINI SR = LINES with touches + strength — NO CAP
    if (showGeminiSR) {
      const seenSR = [];
      const isSRDupe = (price) => { const tol = Math.abs(price) * 0.003; if (seenSR.some(p => Math.abs(p - price) <= tol)) return true; seenSR.push(price); return false; };
      geminiSR.forEach(z => {
        if (isSRDupe(z.price)) return;
        const t = Number(z.touches || 1);
        const s = (String(z.strength || '').toUpperCase() || strengthFromTouches(t));
        const short = s === 'VERY STRONG' ? 'V.STRONG ⭐' : s === 'STRONG' ? 'STRONG' : s === 'MEDIUM' ? 'MED' : 'WEAK';
        add(z.price, `Gemini ${z.tf || ''} ${z.type === 'SUPPORT' ? 'SUP' : 'RES'} ${t}x ${short}`, z.type === 'SUPPORT' ? '#60A5FA' : '#F472B6', 2, 1);
      });
    }

    // ✅ 3) ENGINE SR = LINES (grey) — fallback only
    if (showEngineSR && !geminiZones.length && !geminiSR.length) {
      (analysis?.srZones || []).forEach(z => add(z.price, `SR ${z.tf} (engine) ${z.touches || 1}x`, '#3F3F46', 2, 1));
      if (analysis?.orderBlocks?.[0]) { add(analysis.orderBlocks[0].high, 'OB H (engine)', '#3F3F46'); add(analysis.orderBlocks[0].low, 'OB L (engine)', '#3F3F46'); }
      if (analysis?.fvgs?.[0]) { add(analysis.fvgs[0].top, 'FVG T (engine)', '#3F3F46'); add(analysis.fvgs[0].bottom, 'FVG B (engine)', '#3F3F46'); }
    }
  }, [analysis?.entry, analysis?.sl, analysis?.tp1, analysis?.tp2, analysis?.invalidation, analysis?.reactionZones, analysis?.geminiSR, analysis?.activeZone, analysis?.srZones, analysis?.orderBlocks, analysis?.fvgs, analysis?.status, labelTF, showGeminiZones, showGeminiSR, showEngineSR]);

  useEffect(() => {
    if (!seriesRef.current || !formatted.length) return;
    const last = formatted[formatted.length - 1];
    const close = liveTick ?? analysis?.lastCandle?.close ?? analysis?.candles?.[analysis.candles.length - 1]?.close ?? last.close;
    if (close == null || close === last.close) return;
    try { seriesRef.current.update({ time: last.time, open: last.open, high: Math.max(last.high, close), low: Math.min(last.low, close), close }); } catch {}
  }, [liveTick, formatted]);

  const isLoading = formatted.length === 0;
  const srConfluence = analysis?.srConfluence;
  const htfBlocked = analysis?.htfSRBlocked;
  const toggleCls = (on) => on ? 'bg-white text-black border-white font-semibold' : 'border-[#23262D] text-zinc-500 line-through';

  return (
    <div className="bg-[#0E1114] border border-[#1E2228] rounded-[10px] overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 border-b border-[#1E2228]">
        <div className="flex items-center gap-2">
          <span className="font-semibold text-[14px]">{symbol}</span>
          <span className="text-[12px] text-zinc-500">{displayPrice ? fmt(symbol, displayPrice) : '—'} • {analysis?.status ?? 'Loading...'}</span>
          <span className="text-[11px] px-1.5 py-0.5 rounded bg-emerald-500/10 text-emerald-400 border border-emerald-500/20">LIVE</span>
          {isVision && <span className="text-[11px] px-1.5 py-0.5 rounded bg-violet-500/10 text-violet-400 border border-violet-500/20">👁 Gemini Vision • Live Chart</span>}
          {isLegitTrade && srConfluence?.atSR && <span className="text-[11px] px-1.5 py-0.5 rounded bg-white/10 text-white border border-white/20">★ SR + OB Confluence ({srConfluence.touches}x)</span>}
          {isLegitTrade && htfBlocked && <span className="text-[11px] px-1.5 py-0.5 rounded bg-red-500/10 text-red-400 border border-red-500/20">⛔ HTF SR Blocks TP</span>}
          {isLegitTrade && analysis?.htfSRConfluence && <span className="text-[11px] px-1.5 py-0.5 rounded bg-orange-500/10 text-orange-400 border border-orange-500/20">HTF SR in Favor</span>}
        </div>
        <div className="flex gap-1 text-[12px]">
          {TF_OPTIONS.map(opt => { const active = normalizeTf(opt.value) === effectiveTf; return (<button key={opt.value} onClick={() => setTf(opt.value)} className={`px-2.5 py-1 rounded-md border ${active ? 'bg-white text-black border-white font-semibold' : 'border-[#23262D] text-zinc-400 hover:text-white'}`}>{opt.label}</button>); })}
        </div>
        <div className="flex gap-1.5 text-[12px]">
          <button onClick={() => setShowGeminiZones(v => !v)} className={`px-2 py-1 border rounded-md ${toggleCls(showGeminiZones)}`}>▭ Gemini Zones</button>
          <button onClick={() => setShowGeminiSR(v => !v)} className={`px-2 py-1 border rounded-md ${toggleCls(showGeminiSR)}`}>— Gemini SR</button>
          <button onClick={() => setShowEngineSR(v => !v)} className={`px-2 py-1 border rounded-md ${toggleCls(showEngineSR)}`}>SR: {showEngineSR ? 'ON' : 'OFF'}</button>
        </div>
      </div>
      {entry ? (
        <div className="flex flex-wrap items-center gap-3 px-4 py-3 bg-[#F59E0B]/10 border-b border-[#F59E0B]/20">
          <div className="flex items-center gap-2"><span className={`text-[12px] font-bold px-2 py-1 rounded ${direction === 'SELL' ? 'bg-[#F43F5E] text-white' : 'bg-[#10B981] text-white'}`}>{direction || 'TRADE'}</span><span className="text-[11px] text-zinc-400">Place limit at:</span></div>
          <div className="flex flex-wrap gap-4 text-[13px]">
            <span><span className="text-zinc-500 text-[11px]">ENTRY </span><b className="text-amber-400 text-[16px]">{fmt(symbol, entry)}</b></span>
            {sl && <span><span className="text-zinc-500 text-[11px]">SL </span><b className="text-rose-400">{fmt(symbol, sl)}</b></span>}
            {tp1 && <span><span className="text-zinc-500 text-[11px]">TP1 </span><b className="text-emerald-400">{fmt(symbol, tp1)}</b></span>}
            {tp2 && <span><span className="text-zinc-500 text-[11px]">TP2 </span><b className="text-emerald-400">{fmt(symbol, tp2)}</b></span>}
          </div>
          {distLabel && <span className="text-[11px] text-zinc-300 ml-auto">{distLabel}</span>}
          <button onClick={goToEntry} className="text-[11px] px-2.5 py-1.5 rounded bg-white text-black font-semibold">⌖ Go to Entry</button>
        </div>
      ) : (<div className="px-4 py-2.5 text-[12px] text-zinc-500 border-b border-[#1E2228]">No CONFIRMED entry right now — {analysis?.status || 'WAITING'}. Don't place a trade, wait for the yellow ENTRY line.</div>)}
      <div className="relative w-full h-[460px]">
        <div ref={containerRef} className="w-full h-[460px]" />
        {isLoading && (<div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-[#0B0D10]/80 pointer-events-none"><div className="w-6 h-6 border-2 border-zinc-700 border-t-emerald-400 rounded-full animate-spin" /><span className="text-[12px] text-zinc-500">Loading {symbol} {effectiveTf} chart...</span></div>)}
        {entry && (<div className="absolute top-3 left-3 pointer-events-none bg-[#F59E0B] text-black text-[12px] font-bold px-2.5 py-1.5 rounded shadow-lg">★ ENTRY {direction} @ {fmt(symbol, entry)}</div>)}
      </div>
      <div className="flex flex-wrap gap-4 px-4 py-2 text-[11px] text-zinc-500 border-t border-[#1E2228]">
        <span><i className="text-amber-400">■</i> Entry (Gemini)</span>
        <span><i className="text-rose-400">■</i> SL / Invalidation</span>
        <span><i className="text-emerald-400">■</i> ▭ Zone = BOX — 1x WEAK faded | 3x STRONG bright | 5x+ VERY STRONG ⭐ thickest</span>
        <span><i className="text-blue-400">■</i> — Gemini Support = LINE</span>
        <span><i className="text-pink-400">■</i> — Gemini Resistance = LINE</span>
        <span>White = Active Zone</span>
        <span className="ml-auto text-zinc-600">Chart TF is view-only — AI decides on 30m+</span>
      </div>
    </div>
  );
}