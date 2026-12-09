/* eslint-disable react-hooks/exhaustive-deps */
import { useEffect, useRef, useMemo, useState } from 'react';
import { createChart, ColorType } from 'lightweight-charts';
import { connectLivePrices } from '../lib/api';
const API = import.meta.env.VITE_API_URL || '';
const DECIMALS = { XAUUSD: 2, XAGUSD: 2, BTCUSD: 0, ETHUSD: 2, EURUSD: 5, GBPUSD: 5, AUDUSD: 5, USDJPY: 3 };
const TF_OPTIONS = [
  { label: '30m', value: '30m' }, { label: '1H', value: '1H' }, { label: '4H', value: '4H' },
];
// v4.7 INTEGRATED — HISTORY: was no limit param, backend defaulted to 200.
// 200 x 30m = 4 days. That's the wall you hit scrolling left.
// Now we explicitly ask for 1000. Backend must honour ?limit= / ?count= — see marketData.js note below.
const CANDLES_LIMIT = 1000;
function normalizeTf(tf) {
  const t = String(tf || '30m').toLowerCase();
  if (t === '30m') return '30m'; if (t === '1h') return '1H'; if (t === '4h') return '4H';
  return '30m';
}
function fmt(symbol, price) { if (price === null || price === undefined || isNaN(Number(price))) return '—'; return Number(price).toFixed(DECIMALS[symbol] ?? 2); }
function toSeconds(t) { const n = Number(t); if (!n) return 0; return n > 1e11 ? Math.floor(n / 1000) : Math.floor(n); }
function strengthFromTouches(touches) { if (touches >= 5) return 'VERY STRONG'; if (touches >= 3) return 'STRONG'; if (touches === 2) return 'MEDIUM'; return 'WEAK'; }
function zoneColor(isBullish, strength, isActive) {
  if (isActive) return '#FFFFFF';
  if (isBullish) { if (strength === 'VERY STRONG') return '#00FF88'; if (strength === 'STRONG') return '#10B981'; if (strength === 'MEDIUM') return '#34D399'; return '#6EE7B7'; }
  if (strength === 'VERY STRONG') return '#FF0033'; if (strength === 'STRONG') return '#F43F5E'; if (strength === 'MEDIUM') return '#FB7185'; return '#FDA4AF';
}
function zoneWidth(strength, isActive) { if (isActive) return 3; if (strength === 'VERY STRONG') return 3; if (strength === 'STRONG') return 2; return 1; }
export default function ChartPanel({ symbol = 'XAUUSD', tf = '30m', analysis, onTfChange }) {
  const containerRef = useRef(null); const chartRef = useRef(null); const seriesRef = useRef(null);
  const priceLinesRef = useRef([]); const lastLevelsKey = useRef(''); const lastCandleKey = useRef('');
  const fittedRef = useRef(false); const keptKeyRef = useRef('');
  const [keptCandles, setKeptCandles] = useState([]); const [polledCandles, setPolledCandles] = useState([]); const [liveTick, setLiveTick] = useState(null);
  const [showGeminiZones, setShowGeminiZones] = useState(true); const [showGeminiSR, setShowGeminiSR] = useState(true); const [showEngineSR, setShowEngineSR] = useState(true); const [systemOverlayMode, setSystemOverlayMode] = useState(false);
  const [showOverlayControls, setShowOverlayControls] = useState(false);
  const [overlayVisibility, setOverlayVisibility] = useState({ SUPPORT_RESISTANCE: true, REACTION: true, ORDER_BLOCK: true, FVG: true, GEMINI_ZONES: true, GEMINI_SR: true, ENGINE_SR: true, ENGINE_REACTION: true, ENGINE_OB: true, ENGINE_FVG: true, ENTRY: true, STOP: true, TARGETS: true });
  const setOverlay = (key, value) => setOverlayVisibility(prev => ({ ...prev, [key]: value }));
  const [localTf, setLocalTf] = useState(null);
  // Controlled by App when onTfChange is supplied; local fallback keeps standalone use working.
  const effectiveTf = normalizeTf(onTfChange ? tf : (localTf || tf || '30m'));
  const setTf = (next) => { const n = normalizeTf(next); if (onTfChange) onTfChange(n); else setLocalTf(n); setPolledCandles([]); setKeptCandles([]); lastCandleKey.current = ''; lastLevelsKey.current = ''; fittedRef.current = false; };
  useEffect(() => { setPolledCandles([]); setKeptCandles([]); lastCandleKey.current = ''; fittedRef.current = false; }, [effectiveTf, symbol]);
  // INTEGRATED FIX: was analysis?.status only. /api/signal + scanner rows can carry status != validatedStatus.
  // Validated wins — a PENDING_SL with status CONFIRMED no longer draws ENTRY/SL/TP as a clean trade.
  const engineSignal = analysis?.systems?.engine || analysis?.engineSignal || null;
  const geminiSignal = analysis?.systems?.gemini || (analysis?.signalOrigin === 'GEMINI' ? analysis : null);
  const engineStatus = String(engineSignal?.validatedStatus || engineSignal?.status || '').toUpperCase();
  const geminiStatus = String(geminiSignal?.validatedStatus || geminiSignal?.status || '').toUpperCase();
  const effectiveStatus = String(analysis?.validatedStatus || analysis?.status || '').toUpperCase();
  const isPending = effectiveStatus.startsWith('PENDING_');
  const engineConfirmed = engineStatus === 'CONFIRMED';
  const geminiConfirmed = geminiStatus === 'CONFIRMED';
  const isConfirmed = engineConfirmed || geminiConfirmed || effectiveStatus === 'CONFIRMED';
  const isLegitTrade = isConfirmed;
  const primarySignal = geminiConfirmed ? geminiSignal : engineConfirmed ? engineSignal : analysis;
  const labelTF = effectiveTf.toUpperCase(); const symbolTfKey = `${symbol}:${labelTF}`;
  const isVision = !!analysis?.geminiMTF || !!analysis?.geminiSR;
  const entry = isConfirmed ? Number(primarySignal?.entry) || null : null;
  const sl = isConfirmed ? Number(primarySignal?.sl) || null : null;
  const tp1 = isConfirmed ? Number(primarySignal?.tp1) || null : null;
  const tp2 = isConfirmed ? Number(primarySignal?.tp2) || null : null;
  const direction = primarySignal?.direction || primarySignal?.side; const displayPrice = liveTick ?? analysis?.price;
  const distToEntry = entry && displayPrice ? displayPrice - entry : null;
  const distLabel = distToEntry == null ? null : Math.abs(distToEntry) < (Math.abs(entry) * 0.0005) ? '● AT ENTRY' : direction === 'BUY' ? (distToEntry < 0 ? `▼ ${fmt(symbol, Math.abs(distToEntry))} BELOW entry — wait for pullback up` : `▲ ${fmt(symbol, distToEntry)} ABOVE entry — already past it`) : (distToEntry > 0 ? `▼ ${fmt(symbol, Math.abs(distToEntry))} ABOVE entry — wait for pullback down` : `▲ ${fmt(symbol, Math.abs(distToEntry))} BELOW entry — already past it`);
  const goToEntry = () => { if (!chartRef.current || !entry) return; try { chartRef.current.timeScale().fitContent(); } catch {} };
  useEffect(() => {
    if (keptKeyRef.current && keptKeyRef.current !== symbolTfKey) { lastCandleKey.current = ''; lastLevelsKey.current = ''; fittedRef.current = false; setPolledCandles([]); setKeptCandles([]); try { seriesRef.current?.setData([]); } catch {} priceLinesRef.current.forEach(l => { try { seriesRef.current?.removePriceLine(l); } catch {} }); priceLinesRef.current = []; }
    keptKeyRef.current = symbolTfKey;
  }, [symbolTfKey]);
  useEffect(() => {
    if (!containerRef.current) return;
    const chart = createChart(containerRef.current, {
      layout: { background: { type: ColorType.Solid, color: '#0B0B0D' }, textColor: '#A1A1AA', fontFamily: 'Inter, system-ui' },
      grid: { vertLines: { color: '#1A1A1D' }, horzLines: { color: '#1A1A1D' } },
      width: containerRef.current.clientWidth || 800, height: 460,
      rightPriceScale: { borderColor: '#26262A', entireText: true, scaleMargins: { top: 0.1, bottom: 0.1 } },
      // v4.7 INTEGRATED — SCROLLBACK: was default (rightOffset 0, last candle glued to edge).
      // Now: 12 bars of empty space on right so last candle is never cut off, and barSpacing lets you scroll far left.
      timeScale: { borderColor: '#26262A', timeVisible: true, secondsVisible: false, rightOffset: 12, barSpacing: 6, minBarSpacing: 2 },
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
        // v4.7 INTEGRATED: was `/api/candles/${symbol}?tf=${effectiveTf}` — no limit, backend gave 200.
        // Now we ask for 1000 explicitly, with both param names in case backend reads either one.
        const res = await fetch(`${API}/api/candles/${symbol}?tf=${effectiveTf}&limit=${CANDLES_LIMIT}&count=${CANDLES_LIMIT}`);
        const data = await res.json();
        if (dead || !Array.isArray(data) || !data.length) return;
        const mapped = data.map(c => ({ time: toSeconds(c.time ?? c.timestamp ?? c.openTime), open: Number(c.open), high: Number(c.high), low: Number(c.low), close: Number(c.close) })).filter(c => c.time > 0 && Number.isFinite(c.close));
        const deduped = [...new Map(mapped.map(c => [c.time, c])).values()].sort((a, b) => a.time - b.time);
        setPolledCandles(deduped); setKeptCandles(deduped); setLiveTick(deduped[deduped.length - 1]?.close ?? null);
      } catch {}
    };
    load(); const t = setInterval(load, 15000); return () => { dead = true; clearInterval(t); };
  }, [symbol, effectiveTf]);
  useEffect(() => { const stop = connectLivePrices((tick) => { if (tick.symbol !== symbol) return; setLiveTick(tick.price); }); return stop; }, [symbol]);
  const formatted = useMemo(() => {
    const source = polledCandles.length ? polledCandles : (analysis?.candles?.length ? analysis.candles : keptCandles);
    if (!source?.length) return [];
    const mapped = source.map(c => ({ time: toSeconds(c.time ?? c.timestamp ?? c.openTime), open: Number(c.open), high: Number(c.high), low: Number(c.low), close: Number(c.close) })).filter(c => c.time > 0 && Number.isFinite(c.close));
    return [...new Map(mapped.map(c => [c.time, c])).values()].sort((a, b) => a.time - b.time);
  }, [analysis?.candles, keptCandles, polledCandles]);
  useEffect(() => {
    if (!seriesRef.current || formatted.length === 0) return;
    const key = `${symbolTfKey}:${formatted.length}-${formatted[formatted.length - 1]?.time}-${formatted[formatted.length - 1]?.close}`;
    if (key === lastCandleKey.current) return; lastCandleKey.current = key;
    try {
      seriesRef.current.setData(formatted);
      if (!fittedRef.current) {
        fittedRef.current = true;
        // v4.7 INTEGRATED: was fitContent() = shows ALL 1000 candles squashed into one screen.
        // Now: show last 150 candles on load — TradingView-style. Scroll left for the other 850.
        try { chartRef.current?.timeScale().setVisibleLogicalRange({ from: Math.max(0, formatted.length - 150), to: formatted.length + 12 }); } catch { chartRef.current?.timeScale().fitContent(); }
      }
    } catch {}
  }, [formatted, symbolTfKey]);
  useEffect(() => {
    if (!seriesRef.current) return;
    // INTEGRATED: legit = CONFIRMED only, from validatedStatus. Zones below still draw on TESTING.
    const eng = analysis?.systems?.engine || analysis?.engineSignal || null; const gem = analysis?.systems?.gemini || (analysis?.signalOrigin === 'GEMINI' ? analysis : null); const engOk = String(eng?.validatedStatus || eng?.status || '').toUpperCase() === 'CONFIRMED'; const gemOk = String(gem?.validatedStatus || gem?.status || '').toUpperCase() === 'CONFIRMED'; const legit = engOk || gemOk || String(analysis?.validatedStatus || analysis?.status || '').toUpperCase() === 'CONFIRMED';
    const geminiZones = analysis?.reactionZones || []; const geminiSR = analysis?.geminiSR || [];
    const engineStaticSR = eng?.staticSR || analysis?.systems?.engine?.staticSR || analysis?.staticSR || analysis?.analysis?.staticSR || {};
    const asLevels = (value) => Array.isArray(value) ? value : Array.isArray(value?.levels) ? value.levels : Array.isArray(value?.zones) ? value.zones : [];
    const engineSR = [...asLevels(engineStaticSR.weekly || analysis?.srWeekly), ...asLevels(engineStaticSR.daily || analysis?.srDaily), ...asLevels(engineStaticSR.h1 || analysis?.srZones)].filter(z => z && Number.isFinite(Number(z.price)));
    const uniqueEngineSR = [...new Map(engineSR.map(z => [`${z.tf||''}:${z.type||''}:${Number(z.price).toFixed(8)}`, z])).values()];
    const srKey = geminiZones.map(z => `${z.id}-${z.low}-${z.high}-${z.status}-${z.touches}-${z.strength}`).join('|');
    const gemSRKey = geminiSR.map(z => `${z.price}-${z.type}-${z.touches}-${z.strength}`).join('|');
    const engineFallbackKey = uniqueEngineSR.map(z=>`${z.tf}-${z.price}-${z.touches}-${z.type}-${z.status}`).join('|') + `-${eng?.entry}-${eng?.sl}-${eng?.tp1}-${eng?.activeZone?.id||''}`;
    const levelsKey = [labelTF,engOk?eng?.entry:null,engOk?eng?.sl:null,engOk?eng?.tp1:null,gemOk?gem?.entry:null,gemOk?gem?.sl:null,gemOk?gem?.tp1:null,legit?analysis?.entry:null,srKey,gemSRKey,engineFallbackKey,effectiveStatus,analysis?.activeZone?.id,showGeminiZones,showGeminiSR,showEngineSR].join('|');
    if (levelsKey === lastLevelsKey.current) return; lastLevelsKey.current = levelsKey;
    priceLinesRef.current.forEach(l => { try { seriesRef.current.removePriceLine(l); } catch {} }); priceLinesRef.current = [];
    const add = (price, title, color, lineStyle = 2, lineWidth = 1) => { if (!price) return; const line = seriesRef.current.createPriceLine({ price, color, lineWidth, lineStyle, axisLabelVisible: true, title }); priceLinesRef.current.push(line); };
    // Persisted category overlays stay independent: S/R, reaction, OB and FVG
    // each retain their own label and colour family. Price lines are used here
    // as the supported v4 Lightweight Charts fallback (not misrepresented as boxes).
    const registry = analysis?.zoneRegistry || {};
    const overlaySpecs = [
      ['SUPPORT_RESISTANCE', '#D97706', 'S/R'],
      ['REACTION', '#0F9D8A', 'REACTION'],
      ['ORDER_BLOCK', '#8B5CF6', 'OB'],
      ['FVG', '#64748B', 'FVG'],
    ];
    overlaySpecs.forEach(([category, color, label]) => {
      if (!overlayVisibility[category]) return;
      (registry[category] || []).filter(z => !['BROKEN','INVALIDATED'].includes(String(z.lifecycle||z.status||'').toUpperCase()))
        .slice(0, 12).forEach(z => {
          const low = Number(z.low ?? z.price), high = Number(z.high ?? z.price);
          if (!Number.isFinite(low) || !Number.isFinite(high)) return;
          const state = String(z.lifecycle || z.status || 'ACTIVE').toUpperCase();
          const title = `${label} ${z.currentType || z.type || ''} ${state}`.trim().slice(0, 36);
          add(high, `${title} HIGH`, color, 2, 1);
          if (high !== low) add((high + low) / 2, `${title} · ${z.id || ''}`.slice(0, 40), color, 0, 2);
          if (high !== low) add(low, `${title} LOW`, color, 2, 1);
        });
    });
    if (engOk && overlayVisibility.ENTRY) {
      add(eng.entry, `SMC ENGINE ENTRY ${eng.side||eng.direction||''} @ ${fmt(symbol,eng.entry)}`, '#A78BFA', 0, 2);
      if (overlayVisibility.STOP) add(eng.sl, `ENGINE SL @ ${fmt(symbol,eng.sl)}`, '#F43F5E', 2, 1);
      if (overlayVisibility.TARGETS) add(eng.tp1, `ENGINE TP1 @ ${fmt(symbol,eng.tp1)}`, '#8B5CF6', 2, 1);
      if(overlayVisibility.TARGETS && eng.tp2) add(eng.tp2, `ENGINE TP2 @ ${fmt(symbol,eng.tp2)}`, '#8B5CF6', 2, 1);
    }
    if (gemOk && overlayVisibility.ENTRY) {
      add(gem.entry, `GEMINI ENTRY ${gem.side||gem.direction||''} @ ${fmt(symbol,gem.entry)}`, '#C9A227', 0, 2);
      if (overlayVisibility.STOP) add(gem.sl, `GEMINI SL @ ${fmt(symbol,gem.sl)}`, '#F43F5E', 2, 1);
      if (overlayVisibility.TARGETS) add(gem.tp1, `GEMINI TP1 @ ${fmt(symbol,gem.tp1)}`, '#10B981', 2, 1);
      if(overlayVisibility.TARGETS && gem.tp2) add(gem.tp2, `GEMINI TP2 @ ${fmt(symbol,gem.tp2)}`, '#10B981', 2, 1);
    }
    if (!engOk && !gemOk && legit) {
      if (overlayVisibility.ENTRY && analysis?.entryZone?.low != null && analysis?.entryZone?.high != null) { add(Number(analysis.entryZone.high), 'ENTRY ZONE HIGH', '#C9A227', 2, 2); add(Number(analysis.entryZone.low), 'ENTRY ZONE LOW', '#C9A227', 2, 2); }
      if (overlayVisibility.ENTRY && analysis?.entry) add(analysis.entry, `★ ENTRY ${direction || ''} @ ${fmt(symbol, analysis.entry)}`, '#C9A227', 0, 2);
      if (overlayVisibility.STOP && analysis?.sl) add(analysis.sl, `SL @ ${fmt(symbol, analysis.sl)}`, '#F43F5E', 2, 1);
      if (overlayVisibility.TARGETS && analysis?.tp1) add(analysis.tp1, `TP1 @ ${fmt(symbol, analysis.tp1)}`, '#10B981', 2, 1);
      if (overlayVisibility.TARGETS && analysis?.tp2) add(analysis.tp2, `TP2 @ ${fmt(symbol, analysis.tp2)}`, '#10B981', 2, 1);
    }
    // v4.7 INTEGRATED — ZONE MERGE: was slice(0,8) x 2 lines = up to 16 lines, all stacking at 1.30.
    // Now: max 4 zones total, 1 line per zone (midpoint), merged if within 0.15% (~15 pips GBPUSD).
    // 1 SUPPLY above + 1 DEMAND below + active zone + next strongest = clean chart, no stacking.
    const dedupeTol = Math.max((Number(analysis?.atr) || 0) * 0.5, Math.abs(displayPrice || 0) * 0.0015);
    if (showGeminiZones && overlayVisibility.GEMINI_ZONES) {
      const seenZone = []; const isZoneDupe = (price) => { if (seenZone.some(p => Math.abs(p - price) <= dedupeTol)) return true; seenZone.push(price); return false; };
      const sortedZones = [...geminiZones].sort((a, b) => (Number(b.touches || 1) - Number(a.touches || 1)));
      sortedZones.slice(0, 4).forEach(z => {
        const isActive = z.id === analysis?.activeZone?.id;
        const isBullish = z.direction === 'Bullish' || String(z.type || '').includes('DEMAND') || String(z.type || '').includes('BULLISH');
        const touches = Number(z.touches ?? z.reactions ?? 1); const strength = (String(z.strength || '').toUpperCase() || strengthFromTouches(touches));
        const color = zoneColor(isBullish, strength, isActive); const lineWidth = zoneWidth(strength, isActive);
        const shortType = String(z.type || 'ZONE').replace('BULLISH ', '').replace('BEARISH ', '').replace('MAJOR ', '');
        const star = strength === 'VERY STRONG' ? ' ⭐' : ''; const label = `${shortType} ${touches}x ${strength}${star}`.slice(0, 30);
        const low = Number(z.low), high = Number(z.high);
        const mid = Number.isFinite(low) && Number.isFinite(high) ? (low + high) / 2 : (Number(z.low || z.high));
        if (Number.isFinite(low) && Number.isFinite(high) && high > low) {
          // Three labelled boundaries make the full reaction band visible even
          // on lightweight-charts versions without a native rectangle primitive.
          if (!isZoneDupe(mid)) {
            add(high, `${shortType} HIGH`, color, 2, isActive ? 2 : 1);
            add(mid, `▭ ${label}`, color, 0, lineWidth);
            add(low, `${shortType} LOW`, color, 2, isActive ? 2 : 1);
          }
        } else if (mid && !isZoneDupe(mid)) add(mid, `▭ ${label}`, color, 0, lineWidth);
      });
    }
    if (showGeminiSR && overlayVisibility.GEMINI_SR) {
      const seenSR = []; const isSRDupe = (price) => { if (seenSR.some(p => Math.abs(p - price) <= dedupeTol)) return true; seenSR.push(price); return false; };
      // v4.7: SR also capped — was unlimited, now max 4 strongest, so SR doesn't stack on zones.
      [...geminiSR].sort((a, b) => (Number(b.touches || 1) - Number(a.touches || 1))).slice(0, 4).forEach(z => {
        if (isSRDupe(z.price)) return; const t = Number(z.touches || 1); const s = (String(z.strength || '').toUpperCase() || strengthFromTouches(t));
        const short = s === 'VERY STRONG' ? 'V.STRONG ⭐' : s === 'STRONG' ? 'STRONG' : s === 'MEDIUM' ? 'MED' : 'WEAK';
        add(z.price, `Gemini ${z.tf || ''} ${z.type === 'SUPPORT' ? 'SUP' : 'RES'} ${t}x ${short}`, z.type === 'SUPPORT' ? '#38BDF8' : '#A78BFA', 2, 1);
      });
    }
    if (showEngineSR && overlayVisibility.ENGINE_SR) {
      // Engine static S/R is rendered independently from Gemini S/R. Keep its own colour family and labels.
      uniqueEngineSR.filter(z => Number.isFinite(Number(z.price)) && z.status !== 'INVALIDATED').slice(0,12).forEach(z=>add(Number(z.price),`ENGINE ${z.tf||''} ${z.type||'SR'} ${z.touches||1}x`,'#F59E0B',2,2));
      const engineReactionZones=eng?.marketLocations?.reactionZones||eng?.reactionZones||[];
      if (overlayVisibility.ENGINE_REACTION) engineReactionZones.slice(0,3).forEach(z=>{add(z.high,`ENGINE ${z.direction||''} REACTION HIGH`,'#0D9488',2,1);add(z.low,`ENGINE ${z.direction||''} REACTION LOW`,'#0D9488',2,1);});
      const ob=eng?.orderBlocks?.[0]||analysis?.orderBlocks?.[0];
      if(overlayVisibility.ENGINE_OB && ob){add(ob.high,'ENGINE OB CONFLUENCE HIGH','#A78BFA',2,1);add(ob.low,'ENGINE OB CONFLUENCE LOW','#A78BFA',2,1);}
      const fvg=eng?.fvgs?.[0]||analysis?.fvgs?.[0]; if(overlayVisibility.ENGINE_FVG && fvg){add(fvg.high,'ENGINE FVG HIGH','#71717A',2,1);add(fvg.low,'ENGINE FVG LOW','#71717A',2,1);}
    }
  }, [analysis?.systems, analysis?.staticSR, analysis?.engineSignal, analysis?.srWeekly, analysis?.srDaily, analysis?.entry, analysis?.entryZone, analysis?.sl, analysis?.tp1, analysis?.tp2, analysis?.invalidation, analysis?.reactionZones, analysis?.zoneRegistry, analysis?.geminiSR, analysis?.activeZone, analysis?.srZones, analysis?.orderBlocks, analysis?.fvgs, analysis?.status, analysis?.validatedStatus, effectiveStatus, labelTF, showGeminiZones, showGeminiSR, showEngineSR, overlayVisibility]);
  useEffect(() => {
    if (!seriesRef.current || !formatted.length) return;
    const last = formatted[formatted.length - 1];
    const close = liveTick ?? analysis?.lastCandle?.close ?? analysis?.candles?.[analysis.candles.length - 1]?.close ?? last.close;
    if (close == null || close === last.close) return;
    try { seriesRef.current.update({ time: last.time, open: last.open, high: Math.max(last.high, close), low: Math.min(last.low, close), close }); } catch {}
  }, [liveTick, formatted]);
  const isLoading = formatted.length === 0; const srConfluence = analysis?.srConfluence; const htfBlocked = analysis?.htfSRBlocked;
  const pa = analysis?.priceAction || {};
  const paPatterns = pa.candlePatterns?.patterns || [];
  const reactionZones = (analysis?.reactionZones || []).slice(0, 5);
  const regimeLabel = analysis?.regime?.regime || analysis?.regime?.summary || 'Unknown';
  const zoneStatusLabel = analysis?.reactionZone?.activeZone?.status || analysis?.activeZone?.status || 'No active zone';
  const paConfirmation = pa.engulfing?.type || pa.rejection?.type || (pa.followThrough?.confirmed ? `${pa.followThrough.direction} follow-through` : null) || (pa.failedBreakout?.detected ? `Failed breakout ${pa.failedBreakout.direction}` : null) || 'No completed-candle trigger';
  const toggleCls = (on) => on ? 'bg-[#1A1815] text-white border-[#1A1815] font-bold' : 'border-[#EDE6D6] text-zinc-400 line-through bg-white';
  return (
    <div className="bg-white border border-[#EDE6D6] rounded-[24px] overflow-hidden shadow-[0_4px_24px_rgba(0,0,0,0.04)]">
      <div className="h-[3px] bg-gradient-to-r from-[#C9A227] via-sky-400 to-violet-400" />
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 border-b border-[#F3EEE2]">
        <div className="flex items-center gap-2 flex-wrap">
          <span className="font-bold text-[14px] text-[#1A1815]">{symbol}</span>
          <span className="text-[12px] text-zinc-500">{displayPrice ? fmt(symbol, displayPrice) : '—'} • {effectiveStatus || 'Loading...'}</span>
          <span className="text-[11px] px-2 py-0.5 rounded-full bg-sky-50 text-sky-700 border border-sky-200 font-bold">● LIVE</span>
          {isVision && <span className="text-[11px] px-2 py-0.5 rounded-full bg-violet-100 text-violet-700 border border-violet-200 font-bold">👁 Gemini Vision</span>}
          {isPending && <span className="text-[11px] px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 border border-amber-200 font-bold">⏳ PENDING — wick touched, waiting for candle close</span>}
          {isLegitTrade && srConfluence?.atSR && <span className="text-[11px] px-2 py-0.5 rounded-full bg-[#FEF9E7] text-[#8A6D1B] border border-[#F3D97A]/60 font-bold">★ SR + OB Confluence ({srConfluence.touches}x)</span>}
          {isLegitTrade && htfBlocked && <span className="text-[11px] px-2 py-0.5 rounded-full bg-rose-50 text-rose-700 border border-rose-200 font-bold">⛔ HTF SR Blocks TP</span>}
          {isLegitTrade && analysis?.htfSRConfluence && <span className="text-[11px] px-2 py-0.5 rounded-full bg-sky-50 text-sky-700 border border-sky-200 font-bold">HTF SR in Favor</span>}
        </div>
        <div className="flex gap-1 text-[12px]">
          {TF_OPTIONS.map(opt => { const active = normalizeTf(opt.value) === effectiveTf; return (<button key={opt.value} onClick={() => setTf(opt.value)} className={`px-2.5 py-1.5 rounded-lg border font-bold transition ${active ? 'bg-[#1A1815] text-white border-[#1A1815]' : 'border-[#EDE6D6] text-zinc-500 bg-white hover:text-black'}`}>{opt.label}</button>); })}
        </div>
        <div className="flex gap-1.5 text-[12px]">
          <button onClick={() => setShowOverlayControls(v => !v)} aria-expanded={showOverlayControls} className={`px-3 py-1.5 border rounded-lg font-bold ${showOverlayControls ? 'bg-violet-600 text-white border-violet-600' : 'border-violet-200 text-violet-700 bg-violet-50'}`}>⚙ Chart layers</button>
          <button onClick={() => setShowGeminiZones(v => !v)} className={`px-2.5 py-1.5 border rounded-lg ${toggleCls(showGeminiZones)}`}>▭ Gemini Zones</button>
          <button onClick={() => setShowGeminiSR(v => !v)} className={`px-2.5 py-1.5 border rounded-lg ${toggleCls(showGeminiSR)}`}>— Gemini SR</button>
          <button onClick={() => { const next = !systemOverlayMode; setSystemOverlayMode(next); setShowGeminiSR(!next); setShowGeminiZones(!next); setShowEngineSR(next); }} className={`px-2.5 py-1.5 border rounded-lg ${toggleCls(systemOverlayMode)}`}>{systemOverlayMode ? '✓ System SR + Zones' : 'Switch to System SR + Zones'}</button>
        </div>
      </div>
      {showOverlayControls && (
        <div className="px-4 py-3 border-b border-violet-100 bg-gradient-to-r from-violet-50 via-white to-sky-50">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
            <div><p className="text-[12px] font-extrabold text-zinc-800">Chart layer controls</p><p className="text-[10px] text-zinc-500">Hide or show each layer independently. These controls affect chart drawings only, not analysis.</p></div>
            <div className="flex gap-1.5"><button type="button" onClick={() => setOverlayVisibility(Object.fromEntries(Object.keys(overlayVisibility).map(k => [k, true])))} className="px-2.5 py-1 rounded-lg border bg-white text-[10px] font-bold">Show all</button><button type="button" onClick={() => setOverlayVisibility(Object.fromEntries(Object.keys(overlayVisibility).map(k => [k, false])))} className="px-2.5 py-1 rounded-lg border bg-white text-[10px] font-bold">Hide all</button></div>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-2">
            {[
              ['SUPPORT_RESISTANCE','S/R zones','amber'],['REACTION','Reaction zones','teal'],['ORDER_BLOCK','Order blocks','violet'],['FVG','Fair value gaps','slate'],
              ['GEMINI_ZONES','Gemini reaction zones','teal'],['GEMINI_SR','Gemini S/R lines','sky'],['ENGINE_SR','Engine S/R lines','amber'],['ENGINE_REACTION','Engine reaction zones','teal'],
              ['ENGINE_OB','Engine OB line markers','violet'],['ENGINE_FVG','Engine FVG line markers','slate'],['ENTRY','Entry levels','yellow'],['STOP','Stop-loss / invalidation','rose'],['TARGETS','Take-profit levels','emerald'],
            ].map(([key,label]) => <label key={key} className="flex items-center gap-2 rounded-xl border border-white bg-white/90 px-3 py-2 text-[11px] font-semibold text-zinc-700 shadow-sm cursor-pointer"><input type="checkbox" checked={!!overlayVisibility[key]} onChange={e => setOverlay(key,e.target.checked)} className="accent-violet-600 h-4 w-4"/><span>{label}</span></label>)}
          </div>
        </div>
      )}
      {entry ? (
        <div className="flex flex-wrap items-center gap-3 px-4 py-3 bg-gradient-to-r from-[#FEF9E7] via-sky-50 to-violet-50 border-b border-[#F3EEE2]">
          <div className="flex items-center gap-2"><span className={`text-[12px] font-bold px-2.5 py-1 rounded-lg ${direction === 'SELL' ? 'bg-rose-500 text-white' : 'bg-emerald-500 text-white'}`}>{direction || 'TRADE'}</span><span className="text-[11px] text-zinc-500">Place limit at:</span></div>
          <div className="flex flex-wrap gap-4 text-[13px]">
            <span><span className="text-zinc-400 text-[11px] font-bold">ENTRY </span><b className="text-[#A68A2E] text-[16px]">{fmt(symbol, entry)}</b></span>
            {sl && <span><span className="text-zinc-400 text-[11px] font-bold">SL </span><b className="text-rose-600">{fmt(symbol, sl)}</b></span>}
            {tp1 && <span><span className="text-zinc-400 text-[11px] font-bold">TP1 </span><b className="text-emerald-600">{fmt(symbol, tp1)}</b></span>}
            {tp2 && <span><span className="text-zinc-400 text-[11px] font-bold">TP2 </span><b className="text-emerald-600">{fmt(symbol, tp2)}</b></span>}
          </div>
          {isPending && <span className="text-[11px] px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 font-bold">⏳ PENDING — wick touched, waiting for candle close</span>}
          {distLabel && <span className="text-[11px] text-zinc-600 ml-auto font-medium">{distLabel}</span>}
          <button onClick={goToEntry} className="text-[11px] px-3 py-1.5 rounded-full bg-[#1A1815] text-white font-bold hover:bg-black transition">⌖ Go to Entry</button>
        </div>
      ) : (<div className="px-4 py-2.5 text-[12px] text-zinc-500 border-b border-[#F3EEE2]">{effectiveStatus === 'TESTING' ? `TESTING — idea only, zones shown, no trade yet. Waiting for CONFIRMED.` : `No CONFIRMED entry right now — ${effectiveStatus || 'WAITING'}. Don't place a trade, wait for the gold ENTRY line.`}</div>)}
      <div className="relative w-full h-[460px] bg-[#0B0B0D]">
        <div ref={containerRef} className="w-full h-[460px]" />
        {isLoading && (<div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-[#0B0B0D]/80 pointer-events-none"><div className="w-6 h-6 border-2 border-zinc-700 border-t-[#C9A227] rounded-full animate-spin" /><span className="text-[12px] text-zinc-400">Loading {symbol} {effectiveTf} chart...</span></div>)}
        {entry && (<div className="absolute top-3 left-3 pointer-events-none bg-gradient-to-r from-[#C9A227] to-[#E7C95C] text-white text-[12px] font-bold px-2.5 py-1.5 rounded-lg shadow-lg">★ ENTRY {direction} @ {fmt(symbol, entry)}</div>)}
      </div>
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-3 p-4 border-t border-[#F3EEE2] bg-white">
        <div className="rounded-2xl border border-[#EDE6D6] bg-[#FBF9F6] p-3">
          <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-zinc-400">Market regime</p>
          <p className="mt-1 text-[13px] font-bold text-[#1A1815]">{String(regimeLabel).replaceAll('_', ' ')}</p>
          <p className="mt-1 text-[11px] text-zinc-500">{analysis?.regime?.volatility ? `Volatility ${analysis.regime.volatility}` : 'Regime is contextual, not an entry trigger.'}{analysis?.regime?.adx != null ? ` • ADX proxy ${analysis.regime.adx}` : ''}</p>
        </div>
        <div className="rounded-2xl border border-[#EDE6D6] bg-[#FBF9F6] p-3">
          <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-zinc-400">Price Action confirmation</p>
          <p className="mt-1 text-[13px] font-bold text-[#1A1815]">{paConfirmation}</p>
          <p className="mt-1 text-[11px] text-zinc-500">{paPatterns.length ? paPatterns.join(' • ') : pa.slimHints?.candlePatterns || 'No additional candle pattern detected'}{pa.lastClosedCandleTime ? ` • Last candle ${new Date(Number(pa.lastClosedCandleTime) > 1e11 ? Number(pa.lastClosedCandleTime) : Number(pa.lastClosedCandleTime) * 1000).toLocaleTimeString()}` : ''}</p>
        </div>
        <div className="rounded-2xl border border-[#EDE6D6] bg-[#FBF9F6] p-3">
          <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-zinc-400">Reaction zone monitor</p>
          <p className="mt-1 text-[13px] font-bold text-[#1A1815]">{zoneStatusLabel}</p>
          <p className="mt-1 text-[11px] text-zinc-500">{analysis?.reactionZone?.summary || 'Monitoring identified zones; a zone touch alone is not a trade signal.'}</p>
        </div>
      </div>
      {reactionZones.length > 0 && (
        <div className="px-4 pb-4 bg-white">
          <div className="flex items-center justify-between mb-2"><p className="text-[10px] font-bold uppercase tracking-[0.14em] text-zinc-400">AI reaction zones</p><span className="text-[10px] text-zinc-400">Location ≠ confirmation</span></div>
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-2">
            {reactionZones.map((z, i) => {
              const active = z.id && z.id === analysis?.activeZone?.id;
              const bull = String(z.direction || z.type || '').toLowerCase().includes('bull') || String(z.type || '').toLowerCase().includes('demand') || String(z.type || '').toLowerCase().includes('support');
              return <div key={z.id || `${z.type}-${i}`} className={`rounded-xl border p-2.5 ${active ? 'border-[#C9A227] bg-[#FEF9E7]' : 'border-[#EDE6D6] bg-[#FBF9F6]'}`}>
                <div className="flex items-center justify-between gap-2"><span className="text-[11px] font-bold text-[#1A1815] truncate">{z.name || z.type || 'Reaction zone'}</span><span className={`text-[9px] font-bold ${bull ? 'text-emerald-700' : 'text-rose-700'}`}>{z.direction || (bull ? 'Bullish' : 'Bearish')}</span></div>
                <p className="text-[12px] font-mono font-bold text-[#1A1815] mt-1">{fmt(symbol, z.low)} – {fmt(symbol, z.high)}</p>
                <p className="text-[10px] text-zinc-500 mt-1">{z.timeframe || z.tf || '—'} • {z.quality || z.strength || 'Unrated'} • {z.freshness || `${z.touches ?? 0} touches`} • {z.status || 'FAR'}</p>
              </div>;
            })}
          </div>
        </div>
      )}
      <div className="flex flex-wrap gap-4 px-4 py-2.5 text-[11px] text-zinc-500 border-t border-[#F3EEE2] bg-[#FBF9F6]">
        <span><i className="text-[#C9A227] not-italic font-bold">■</i> Entry (Gemini)</span>
        <span><i className="text-rose-500 not-italic font-bold">■</i> SL / Invalidation</span>
        <span><i className="text-emerald-500 not-italic font-bold">■</i> ▭ Zone — 1x WEAK faded | 3x STRONG bright | 5x+ VERY STRONG ⭐ thickest</span>
        <span><i className="text-sky-500 not-italic font-bold">■</i> — Gemini Support</span>
        <span><i className="text-violet-400 not-italic font-bold">■</i> — Gemini Resistance</span>
        <span>White = Active Zone</span>
        <span className="ml-auto text-zinc-400">Chart TF is view-only — AI decides on 30m+</span>
      </div>
    </div>
  );
}
