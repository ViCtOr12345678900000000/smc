/* eslint-disable react-hooks/exhaustive-deps */
import { useEffect, useRef, useMemo, useState } from 'react';
import { createChart, ColorType } from 'lightweight-charts';
import { connectLivePrices, API_URL } from '../lib/api';
const API = API_URL;
const DECIMALS = { XAUUSD: 2, XAGUSD: 2, BTCUSD: 0, ETHUSD: 2, EURUSD: 5, GBPUSD: 5, AUDUSD: 5, USDJPY: 3 };
const TF_OPTIONS = [
  { label: '30m', value: '30m' }, { label: '1H', value: '1H' }, { label: '4H', value: '4H' },
];
// v4.7 INTEGRATED — HISTORY: was no limit param, backend defaulted to 200.
// 200 x 30m = 4 days. That's the wall you hit scrolling left.
// Now we explicitly ask for 1000. Backend must honour ?limit= / ?count= — see marketData.js note below.
const CANDLES_LIMIT = 1000;
function normalizeTf(tf) {
  const t = String(tf || '4H').toLowerCase();
  if (t === '30m') return '30m'; if (t === '1h') return '1H'; if (t === '4h') return '4H';
  return '4H';
}
function fmt(symbol, price) { if (price === null || price === undefined || isNaN(Number(price))) return '—'; return Number(price).toFixed(DECIMALS[symbol] ?? 2); }
function toSeconds(t) { const n = Number(t); if (!n) return 0; return n > 1e11 ? Math.floor(n / 1000) : Math.floor(n); }
function strengthFromTouches(touches) { if (touches >= 5) return 'VERY STRONG'; if (touches >= 3) return 'STRONG'; if (touches === 2) return 'MEDIUM'; return 'WEAK'; }
// One colour pair per zone type, so each kind of zone is recognisable at a glance.
const ZONE_PALETTE = {
  REACTION: { bull: '#2563EB', bear: '#DC2626' },      // institutional reaction zones: blue / red
  GEMINI: { bull: '#14B8A6', bear: '#9F1239' },        // Gemini's own saved zones: teal / maroon
  ORDER_BLOCK: { bull: '#7C3AED', bear: '#DB2777' },   // order blocks: violet / pink
  FVG: { bull: '#6B7280', bear: '#374151' },           // fair value gaps: gray / charcoal
  SR: { support: '#16A34A', resistance: '#EA580C' },   // support / resistance lines: green / orange
};
function zoneColor(isBullish, palette) {
  return isBullish ? palette.bull : palette.bear;
}
function isBullishZone(z) { return /BULL|DEMAND|SUPPORT/i.test(String(z?.currentType || z?.type || z?.direction || '')); }
function institutionalConfluenceRank(z, currentPrice) {
  const explicit = Number(z?.confluenceScore);
  if (Number.isFinite(explicit)) return explicit;
  const evidence = z?.evidence || {};
  return (z?.fvg || z?.hasAdjacentFvg ? 2 : 0)
    + (Number(z?.departureATR ?? evidence?.departureATR) >= 1.5 ? 2 : 1)
    + (evidence?.structureBreak || z?.structureBreak ? 3 : 0)
    + (Number(z?.ageCandles ?? evidence?.ageCandles) <= 30 ? 1 : 0)
    + (Number(z?.mitigationCount ?? evidence?.mitigationCount) === 0 ? 1 : 0);
}
function selectInstitutionalDisplayZones(zones, currentPrice) {
  const active = (Array.isArray(zones) ? zones : []).filter(z =>
    !['BROKEN', 'INVALIDATED', 'EXPIRED'].includes(String(z?.lifecycle || z?.status || '').toUpperCase())
    && Number.isFinite(Number(z?.low ?? z?.bottom))
    && Number.isFinite(Number(z?.high ?? z?.top)));
  const unique = new Map();
  for (const z of active) {
    const low = Math.min(Number(z.low ?? z.bottom), Number(z.high ?? z.top));
    const high = Math.max(Number(z.low ?? z.bottom), Number(z.high ?? z.top));
    const key = z.id || `${isBullishZone(z) ? 'B' : 'S'}:${low.toFixed(5)}:${high.toFixed(5)}`;
    if (!unique.has(key)) unique.set(key, z);
  }
  return ['BULL', 'BEAR'].flatMap(side => [...unique.values()]
    .filter(z => side === 'BULL' ? isBullishZone(z) : !isBullishZone(z))
    .sort((a, b) => institutionalConfluenceRank(b, currentPrice) - institutionalConfluenceRank(a, currentPrice)
      || Number(b?.departureATR || 0) - Number(a?.departureATR || 0)
      || Number(a?.distanceToPrice ?? Math.abs(((Number(a.low ?? a.bottom) + Number(a.high ?? a.top)) / 2) - Number(currentPrice || 0)))
        - Number(b?.distanceToPrice ?? Math.abs(((Number(b.low ?? b.bottom) + Number(b.high ?? b.top)) / 2) - Number(currentPrice || 0))))
    .slice(0, 2));
}
function zoneWidth(strength, isActive) { if (isActive) return 3; if (strength === 'VERY STRONG') return 3; if (strength === 'STRONG') return 2; return 1; }
const TF_MS = { '30m': 30 * 60 * 1000, '1H': 60 * 60 * 1000, '4H': 4 * 60 * 60 * 1000 };
// Time left until the current candle closes. Candles are assumed to align to UTC boundaries.
function CandleCountdown({ tf }) {
  const ms = TF_MS[tf] || TF_MS['4H'];
  const [left, setLeft] = useState(() => ms - (Date.now() % ms));
  useEffect(() => {
    const tick = () => setLeft(ms - (Date.now() % ms));
    tick();
    const t = setInterval(tick, 1000);
    return () => clearInterval(t);
  }, [ms]);
  const total = Math.max(0, Math.floor(left / 1000));
  const h = Math.floor(total / 3600), m = Math.floor((total % 3600) / 60), sec = total % 60;
  const pad = n => String(n).padStart(2, '0');
  const text = ms >= TF_MS['1H'] ? `${pad(h)}:${pad(m)}:${pad(sec)}` : `${pad(m)}:${pad(sec)}`;
  return (
    <span title="Time until this candle closes" className="text-[11px] px-2 py-0.5 rounded-full bg-[var(--smc-subtle)] text-[var(--smc-accent-text)] border border-[var(--smc-border)] font-bold tabular-nums">⏱ {text}</span>
  );
}

export default function ChartPanel({ symbol = 'XAUUSD', tf = '4H', analysis, onTfChange, enabledSymbols = [], onSymbolChange }) {
  const containerRef = useRef(null); const chartRef = useRef(null); const seriesRef = useRef(null);
  const priceLinesRef = useRef([]); const lastLevelsKey = useRef(''); const lastCandleKey = useRef('');
  const fittedRef = useRef(false); const keptKeyRef = useRef('');
  const [keptCandles, setKeptCandles] = useState([]); const [polledCandles, setPolledCandles] = useState([]); const [liveTick, setLiveTick] = useState(null);
  const [showGeminiZones, setShowGeminiZones] = useState(true); const [showGeminiSR, setShowGeminiSR] = useState(true); const [showEngineSR, setShowEngineSR] = useState(true); const [systemOverlayMode, setSystemOverlayMode] = useState(false);
  const [showOverlayControls, setShowOverlayControls] = useState(false);
  // One chart source at a time: Gemini is the default; Engine is the deliberate fallback.
  const [chartSource, setChartSource] = useState('GEMINI');
  const overlayStorageKey = 'smc.chart.overlayVisibility.v2';
  const [overlayVisibility, setOverlayVisibility] = useState(() => { const defaults = { SUPPORT_RESISTANCE: true, REACTION: true, ORDER_BLOCK: false, FVG: false, ENTRY: false, STOP: false, TARGETS: false }; try { const saved = JSON.parse(localStorage.getItem(overlayStorageKey) || 'null'); return saved && typeof saved === 'object' ? { ...defaults, ...saved, SUPPORT_RESISTANCE: saved.SUPPORT_RESISTANCE !== false, REACTION: saved.REACTION !== false } : defaults; } catch { return defaults; } });
  useEffect(() => { try { localStorage.setItem(overlayStorageKey, JSON.stringify(overlayVisibility)); } catch {} }, [overlayVisibility]);
  const setOverlay = (key, value) => setOverlayVisibility(prev => ({ ...prev, [key]: value }));
  const [localTf, setLocalTf] = useState(null);
  // Controlled by App when onTfChange is supplied; local fallback keeps standalone use working.
  const effectiveTf = normalizeTf(onTfChange ? tf : (localTf || tf || '4H'));
  const setTf = (next) => { const n = normalizeTf(next); if (onTfChange) onTfChange(n); else setLocalTf(n); setPolledCandles([]); setKeptCandles([]); lastCandleKey.current = ''; lastLevelsKey.current = ''; fittedRef.current = false; };
  useEffect(() => { setPolledCandles([]); setKeptCandles([]); lastCandleKey.current = ''; fittedRef.current = false; }, [effectiveTf, symbol]);
  // INTEGRATED FIX: was analysis?.status only. /api/signal + scanner rows can carry status != validatedStatus.
  // Validated wins — a PENDING_SL with status CONFIRMED no longer draws ENTRY/SL/TP as a clean trade.
  const engineSignal = analysis?.systems?.engine || analysis?.engineSignal || null;
  const engineZoneDiagnostics = analysis?.institutionalZones?.diagnostics || analysis?.institutionalReactionZones?.diagnostics || null;
  const engineInstitutionalZones = analysis?.institutionalZones?.zones || analysis?.institutionalReactionZones?.zones || [];
  const missingEngineDirections = Array.isArray(engineZoneDiagnostics?.missingDirections) ? engineZoneDiagnostics.missingDirections : [];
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
    // Isolate the chart's internal table/canvas from the dashboard's global CSS.
    // The host remains responsive; the chart owns every pixel inside the shadow root.
    const host = containerRef.current;
    const shadow = host.shadowRoot || host.attachShadow({ mode: 'open' });
    const chartElement = document.createElement('div');
    chartElement.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;overflow:hidden;';
    shadow.replaceChildren(chartElement);
    const chart = createChart(chartElement, {
      layout: { background: { type: ColorType.Solid, color: '#FFFFFF' }, textColor: '#475569', fontFamily: 'Inter, system-ui' },
      grid: { vertLines: { color: '#EEF1F5' }, horzLines: { color: '#EEF1F5' } },
      width: host.clientWidth, height: host.clientHeight,
      rightPriceScale: { visible: true, autoScale: true, minimumWidth: 72, borderVisible: true, borderColor: '#D7DEE8', entireText: true, scaleMargins: { top: 0.1, bottom: 0.1 } },
      // v4.7 INTEGRATED — SCROLLBACK: was default (rightOffset 0, last candle glued to edge).
      // Now: 12 bars of empty space on right so last candle is never cut off, and barSpacing lets you scroll far left.
      timeScale: { borderColor: '#D7DEE8', timeVisible: true, secondsVisible: false, rightOffset: 12, barSpacing: 6, minBarSpacing: 2 },
    });
    const series = chart.addCandlestickSeries({ upColor: '#16A34A', downColor: '#DC2626', wickUpColor: '#16A34A', wickDownColor: '#DC2626', borderVisible: false });
    chartRef.current = chart; seriesRef.current = series;
    const resizeChart = () => {
      const el = containerRef.current;
      if (!el) return;
      const width = el.clientWidth;
      const height = el.clientHeight;
      if (width > 0 && height > 0) chart.applyOptions({ width, height });
    };
    const ro = new ResizeObserver(resizeChart);
    ro.observe(containerRef.current);
    resizeChart();
    return () => { ro.disconnect(); chart.remove(); shadow.replaceChildren(); chartRef.current = null; seriesRef.current = null; };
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
    // Never substitute engine candles here: analysis.candles may be H4 while the
    // user has selected 30m/1H. Keep only data fetched for this exact chart timeframe.
    const source = polledCandles.length ? polledCandles : keptCandles;
    if (!source?.length) return [];
    const mapped = source.map(c => ({ time: toSeconds(c.time ?? c.timestamp ?? c.openTime), open: Number(c.open), high: Number(c.high), low: Number(c.low), close: Number(c.close) })).filter(c => c.time > 0 && Number.isFinite(c.close));
    return [...new Map(mapped.map(c => [c.time, c])).values()].sort((a, b) => a.time - b.time);
  }, [keptCandles, polledCandles]);
  useEffect(() => {
    if (!seriesRef.current || formatted.length === 0) return;
    const key = `${symbolTfKey}:${formatted.length}-${formatted[formatted.length - 1]?.time}-${formatted[formatted.length - 1]?.close}`;
    if (key === lastCandleKey.current) return; lastCandleKey.current = key;
    try {
      seriesRef.current.setData(formatted);
      if (!fittedRef.current) {
        fittedRef.current = true;
        // On each instrument/timeframe load, fit the complete fetched history.
        // This gives the default 4H chart the wide structural context requested.
        try { chartRef.current?.timeScale().fitContent(); } catch {}
      }
    } catch {}
  }, [formatted, symbolTfKey]);
  useEffect(() => {
    if (!seriesRef.current) return;
    const eng = analysis?.systems?.engine || analysis?.engineSignal || null;
    const gem = analysis?.systems?.gemini || (analysis?.signalOrigin === 'GEMINI' ? analysis : null);
    const source = chartSource === 'GEMINI' ? gem : eng;
    const sourceAvailable = !!source;
    const status = String(source?.validatedStatus || source?.status || '').toUpperCase();
    const signal = sourceAvailable ? source : analysis;
    const price = Number(displayPrice || analysis?.price || 0);
    // Saved Gemini zones (Supabase) are the persistent map on the chart.
    // Saved zones plus the zones Gemini marked itself on this reply.
    const geminiZones = [...(gem?.geminiZones || analysis?.geminiZones || []), ...(Array.isArray(gem?.reactionZones) ? gem.reactionZones : [])];
    const geminiSRRaw = gem?.geminiSR ?? analysis?.geminiSR ?? [];
    const asLevels = (value) => Array.isArray(value) ? value : Array.isArray(value?.levels) ? value.levels : Array.isArray(value?.zones) ? value.zones : [];
    const geminiSR = asLevels(geminiSRRaw);
    const engineStaticSR = eng?.staticSR || analysis?.staticSR || analysis?.analysis?.staticSR || {};
    const persistentSR = Array.isArray(analysis?.zoneRegistry?.SUPPORT_RESISTANCE) ? analysis.zoneRegistry.SUPPORT_RESISTANCE : [];
    // The API exposes persisted zones under zoneRegistry; older responses may only
    // include the flattened persistentZones array. Never reference an undeclared
    // registry variable here: this effect runs for every chart render/source.
    const savedReactionRegistry = Array.isArray(analysis?.zoneRegistry?.REACTION)
      ? analysis.zoneRegistry.REACTION
      : (Array.isArray(analysis?.persistentZones)
        ? analysis.persistentZones.filter(z => String(z?.category || '').toUpperCase() === 'REACTION')
        : []);
    const engineSR = [...asLevels(engineStaticSR.weekly), ...asLevels(engineStaticSR.daily), ...asLevels(engineStaticSR.h4), ...asLevels(engineStaticSR.h1), ...asLevels(eng?.srZones), ...persistentSR.filter(z => String(z.tf || z.timeframe || '').toUpperCase() === '4H')].filter(z => Number.isFinite(Number(z?.price)));
    const engineReaction = [...(eng?.marketLocations?.reactionZones || eng?.reactionZones || []), ...savedReactionRegistry.filter(z => String(z?.owner || '').toUpperCase() === 'ENGINE' && String(z?.tf || z?.timeframe || '4H').toUpperCase() === '4H')];
    const institutionalZoneSource = [eng?.institutionalZones?.zones, analysis?.institutionalZones?.zones, analysis?.institutionalReactionZones?.zones].find(z => Array.isArray(z) && z.length) || savedReactionRegistry.filter(z => String(z?.source || '').includes('4H_DISPLACEMENT_STRUCTURE_BREAK_ORIGIN') || String(z?.id || '').startsWith('ENGINE-4H-'));
    const institutionalZones = selectInstitutionalDisplayZones(institutionalZoneSource, displayPrice);
    const engineOBs = asLevels(analysis?.zoneRegistry?.ORDER_BLOCK || eng?.orderBlocks || eng?.smc?.orderBlocks || analysis?.orderBlocks);
    const engineFVGs = asLevels(analysis?.zoneRegistry?.FVG || eng?.fvgs || eng?.smc?.fvgs || analysis?.fvgs);
    const gemSMC = gem?.smc || gem?.geminiSMC || {};
    const gemOBs = asLevels(gem?.orderBlocks || gemSMC?.orderBlocks || gem?.obZones || analysis?.orderBlocks);
    const gemFVGs = asLevels(gem?.fairValueGaps || gem?.fvgs || gemSMC?.fvgs || gem?.fvgZones || analysis?.fvgs);
    const entryValue = Number(signal?.entry ?? analysis?.entry);
    const slValue = Number(signal?.sl ?? analysis?.sl ?? analysis?.invalidation);
    const tp1Value = Number(signal?.tp1 ?? analysis?.tp1);
    const tp2Value = Number(signal?.tp2 ?? analysis?.tp2);
    const levelsKey = [chartSource, JSON.stringify(overlayVisibility), status, entryValue, slValue, tp1Value, tp2Value,
      geminiZones.map(z => z.id).join(','), geminiSR.length, engineSR.length, engineReaction.length, institutionalZones.length, gemOBs.length, gemFVGs.length,
      analysis?.zoneRegistry?.updatedAt || ''].join('|');
    if (levelsKey === lastLevelsKey.current) return;
    lastLevelsKey.current = levelsKey;
    priceLinesRef.current.forEach(line => { try { seriesRef.current.removePriceLine(line); } catch {} });
    priceLinesRef.current = [];
    const add = (rawPrice, title, color, lineStyle = 2, lineWidth = 1) => {
      const value = Number(rawPrice);
      if (!Number.isFinite(value) || value <= 0) return;
      const line = seriesRef.current.createPriceLine({ price: value, color, lineWidth, lineStyle, axisLabelVisible: true, title });
      priceLinesRef.current.push(line);
    };
    const drawZones = (zones, label, palette, max = 5) => {
      const seen = new Set();
      zones.slice(0, max).forEach(z => {
        const low = Number(z?.low ?? z?.bottom ?? z?.price);
        const high = Number(z?.high ?? z?.top ?? z?.price);
        if (!Number.isFinite(low) || !Number.isFinite(high)) return;
        const key = `${Math.min(low, high).toFixed(6)}:${Math.max(low, high).toFixed(6)}`;
        if (seen.has(key)) return; seen.add(key);
        const lo = Math.min(low, high), hi = Math.max(low, high);
        const state = String(z?.lifecycle || z?.status || 'ACTIVE').toUpperCase();
        if (['BROKEN','INVALIDATED','EXPIRED'].includes(state)) return;
        const title = `${label} ${z?.currentType || z?.type || z?.direction || ''} ${state}`.trim().slice(0, 34);
        const basis = String(z?.basis || '').toUpperCase();
        const kindPalette = basis.includes('FVG') ? ZONE_PALETTE.FVG : basis.includes('ORDER_BLOCK') ? ZONE_PALETTE.ORDER_BLOCK : palette;
        const zoneTint = zoneColor(isBullishZone(z), kindPalette);
        add(hi, `${title} HIGH`, zoneTint, 2, 1);
        if (hi !== lo) add((hi + lo) / 2, title, zoneTint, 0, 2);
        if (hi !== lo) add(lo, `${title} LOW`, zoneTint, 2, 1);
      });
    };
    // Strict source isolation: only the selected provider is drawn. No mixed Gemini+Engine stack.
    if (chartSource === 'GEMINI') {
      const kindOf = z => String(z?.basis || '').toUpperCase();
      const gemReaction = geminiZones.filter(z => !kindOf(z).includes('ORDER_BLOCK') && !kindOf(z).includes('FVG'));
      const gemOB = geminiZones.filter(z => kindOf(z).includes('ORDER_BLOCK'));
      const gemFVG = geminiZones.filter(z => kindOf(z).includes('FVG'));
      if (overlayVisibility.REACTION) drawZones(gemReaction, 'GEMINI', ZONE_PALETTE.GEMINI, 6);
      if (overlayVisibility.ORDER_BLOCK) drawZones(gemOB, 'GEMINI OB', ZONE_PALETTE.ORDER_BLOCK, 6);
      if (overlayVisibility.FVG) drawZones(gemFVG, 'GEMINI FVG', ZONE_PALETTE.FVG, 6);
      if (overlayVisibility.SUPPORT_RESISTANCE) {
        geminiSR.slice(0, 6).forEach(z => add(z.price, `GEMINI ${z.tf || z.timeframe || ''} ${String(z.type || '').toUpperCase()}`, z.type === 'SUPPORT' ? ZONE_PALETTE.SR.support : ZONE_PALETTE.SR.resistance, 2, 1));
      }
    } else {
      if (overlayVisibility.SUPPORT_RESISTANCE) engineSR.slice(0, 12).forEach(z => { const bull = /SUPPORT|BULL/i.test(String(z.currentType || z.type || z.direction || '')); add(z.price, `ENGINE ${z.tf || ''} ${z.type || 'S/R'}`, bull ? ZONE_PALETTE.SR.support : ZONE_PALETTE.SR.resistance, 2, 1); });
      if (overlayVisibility.REACTION) drawZones(institutionalZones, 'INSTITUTIONAL 4H', ZONE_PALETTE.REACTION, 4);
      if (overlayVisibility.ORDER_BLOCK) drawZones(engineOBs, 'ENGINE OB', ZONE_PALETTE.ORDER_BLOCK, 8);
      if (overlayVisibility.FVG) drawZones(engineFVGs, 'ENGINE FVG', ZONE_PALETTE.FVG, 8);
    }
    // Draw trade levels from the selected source when prices exist, including TESTING ideas.
    // TESTING labels remain explicitly provisional; they are not an execution signal.
    const hasSetupLevels = [entryValue, slValue, tp1Value, tp2Value].some(v => Number.isFinite(v) && v > 0);
    if (hasSetupLevels && overlayVisibility.ENTRY && Number.isFinite(entryValue) && entryValue > 0) {
      const provisional = status !== 'CONFIRMED';
      const prefix = chartSource === 'GEMINI' ? 'GEMINI' : 'ENGINE';
      add(entryValue, `${prefix} ${provisional ? 'IDEA' : 'ENTRY'} @ ${fmt(symbol, entryValue)}`, '#C9A227', 0, 2);
      if (overlayVisibility.STOP && Number.isFinite(slValue) && slValue > 0) add(slValue, `${prefix} ${provisional ? 'IDEA ' : ''}SL @ ${fmt(symbol, slValue)}`, '#F43F5E', 2, 1);
      if (overlayVisibility.TARGETS && Number.isFinite(tp1Value) && tp1Value > 0) add(tp1Value, `${prefix} TP1 @ ${fmt(symbol, tp1Value)}`, '#10B981', 2, 1);
      if (overlayVisibility.TARGETS && Number.isFinite(tp2Value) && tp2Value > 0) add(tp2Value, `${prefix} TP2 @ ${fmt(symbol, tp2Value)}`, '#10B981', 2, 1);
    }
  }, [analysis, chartSource, displayPrice, symbol, labelTF, overlayVisibility]);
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
  const reactionZoneSource = [analysis?.institutionalZones?.zones, analysis?.institutionalReactionZones?.zones].find(z => Array.isArray(z) && z.length)
    || (Array.isArray(analysis?.zoneRegistry?.REACTION) ? analysis.zoneRegistry.REACTION.filter(z => String(z?.source || '').includes('4H_DISPLACEMENT_STRUCTURE_BREAK_ORIGIN') || String(z?.id || '').startsWith('ENGINE-4H-')) : []);
  const reactionZones = selectInstitutionalDisplayZones(reactionZoneSource, displayPrice);
  const regimeLabel = analysis?.regime?.regime || analysis?.regime?.summary || 'Unknown';
  const zoneStatusLabel = analysis?.reactionZone?.activeZone?.status || analysis?.activeZone?.status || 'No active zone';
  const paConfirmation = pa.engulfing?.type || pa.rejection?.type || (pa.followThrough?.confirmed ? `${pa.followThrough.direction} follow-through` : null) || (pa.failedBreakout?.detected ? `Failed breakout ${pa.failedBreakout.direction}` : null) || 'No completed-candle trigger';
  const toggleCls = (on) => on ? 'smc-btn-blue bg-blue-600 text-white border-blue-600 font-bold' : 'border-[var(--smc-border)] text-zinc-400 line-through bg-[var(--smc-surface)]';
  return (
    <div className="min-w-0 w-full max-w-full bg-[var(--smc-surface)] border border-[var(--smc-border)] rounded-[24px] overflow-hidden shadow-[0_4px_24px_rgba(0,0,0,0.04)]">
      {chartSource === 'GEMINI' && (analysis?.geminiZones || []).length === 0 && (() => {
        const st = analysis?.geminiZoneStatus;
        if (!st) return <div className="px-4 py-2 text-[12px] font-semibold bg-[var(--smc-subtle)] text-amber-800">Gemini has no saved zones for this instrument yet. No scan has been recorded.</div>;
        const why = Object.entries(st.rejected || {}).map(([k, v]) => `${k.replace(/_/g, ' ')} ${v}`).join(', ') || 'none';
        return <div className="px-4 py-2 text-[12px] font-semibold bg-[var(--smc-subtle)] text-amber-800">Gemini has no saved zones. Last scan {new Date(st.at).toUTCString()}: {st.h4Candles} 4H candles, {st.proposed} proposed, {st.accepted} accepted. Rejected: {why}.{st.error ? ` Error: ${st.error}` : ''}</div>;
      })()}
      <div className="h-[3px] bg-gradient-to-r from-[var(--smc-accent)] via-sky-400 to-violet-400" />
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 border-b border-[var(--smc-border)]">
        <div className="flex items-center gap-2 flex-wrap">
          <span className="font-bold text-[14px] text-[var(--smc-text)]">{symbol}</span>
          {enabledSymbols?.length > 0 && <label className="flex items-center gap-1.5 text-[11px] font-semibold text-zinc-500"><span>Instrument</span><select aria-label="Chart instrument" value={symbol} onChange={e => onSymbolChange?.(e.target.value)} className="border border-[var(--smc-border)] rounded-lg bg-[var(--smc-surface)] text-[var(--smc-text)] px-2 py-1.5 text-[12px] font-bold">{enabledSymbols.map(sym => <option key={sym} value={sym}>{sym}</option>)}</select></label>}
          <span className="text-[12px] text-zinc-500">{displayPrice ? fmt(symbol, displayPrice) : '—'} • {effectiveStatus || 'Loading...'}</span>
          <span className="text-[11px] px-2 py-0.5 rounded-full bg-[var(--smc-subtle)] text-[var(--smc-accent-text)] border border-sky-200 font-bold">● LIVE</span>
          <CandleCountdown tf={effectiveTf} />
          {isVision && <span className="text-[11px] px-2 py-0.5 rounded-full bg-[var(--smc-subtle)] text-violet-700 border border-violet-200 font-bold">👁 Gemini Vision</span>}
          {isPending && <span className="text-[11px] px-2 py-0.5 rounded-full bg-[var(--smc-subtle)] text-amber-800 border border-amber-200 font-bold">⏳ PENDING — wick touched, waiting for candle close</span>}
          {isLegitTrade && srConfluence?.atSR && <span className="text-[11px] px-2 py-0.5 rounded-full bg-[var(--smc-surface)] text-[var(--smc-accent-text)] border border-[var(--smc-accent)]/60 font-bold">★ SR + OB Confluence ({srConfluence.touches}x)</span>}
          {isLegitTrade && htfBlocked && <span className="text-[11px] px-2 py-0.5 rounded-full bg-[var(--smc-subtle)] text-rose-700 border border-rose-200 font-bold">⛔ HTF SR Blocks TP</span>}
          {isLegitTrade && analysis?.htfSRConfluence && <span className="text-[11px] px-2 py-0.5 rounded-full bg-[var(--smc-subtle)] text-[var(--smc-accent-text)] border border-sky-200 font-bold">HTF SR in Favor</span>}
        </div>
        <div className="flex gap-1 text-[12px]">
          {TF_OPTIONS.map(opt => { const active = normalizeTf(opt.value) === effectiveTf; return (<button key={opt.value} onClick={() => setTf(opt.value)} className={`px-2.5 py-1.5 rounded-lg border font-bold transition ${active ? 'smc-btn-blue bg-blue-600 text-white border-blue-600' : 'border-[var(--smc-border)] text-zinc-500 bg-[var(--smc-surface)] hover:text-black'}`}>{opt.label}</button>); })}
        </div>
        <div className="flex gap-1.5 text-[12px]">
          <button onClick={() => setShowOverlayControls(v => !v)} aria-expanded={showOverlayControls} className={`px-3 py-1.5 border rounded-lg font-bold ${showOverlayControls ? 'bg-violet-600 text-white border-violet-600' : 'border-violet-200 text-violet-700 bg-[var(--smc-subtle)]'}`}>⚙ Chart layers</button>
        </div>
      </div>
      {showOverlayControls && (
        <div className="px-4 py-3 border-b border-violet-100 bg-gradient-to-r from-violet-50 via-white to-sky-50">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
            <div><p className="text-[12px] font-extrabold text-zinc-800">Chart layer controls</p><p className="text-[10px] text-zinc-500">Choose one source at a time, then control each chart category independently.</p></div>
            <div className="flex gap-1.5"><button type="button" onClick={() => setOverlayVisibility(Object.fromEntries(Object.keys(overlayVisibility).map(k => [k, true])))} className="px-2.5 py-1 rounded-lg border bg-[var(--smc-surface)] text-[10px] font-bold">Show all</button><button type="button" onClick={() => setOverlayVisibility(Object.fromEntries(Object.keys(overlayVisibility).map(k => [k, ['REACTION','SUPPORT_RESISTANCE'].includes(k)])))} className="px-2.5 py-1 rounded-lg border bg-[var(--smc-surface)] text-[10px] font-bold">Hide all</button></div>
          </div>
          <div className="flex flex-wrap gap-2 mb-3">
            <button type="button" onClick={() => setChartSource('GEMINI')} className={`px-3 py-2 rounded-lg border text-[11px] font-bold ${chartSource === 'GEMINI' ? 'bg-violet-600 text-white border-violet-600' : 'bg-[var(--smc-surface)] text-zinc-600 border-zinc-200'}`}>Gemini zones (primary)</button>
            <button type="button" onClick={() => setChartSource('ENGINE')} className={`px-3 py-2 rounded-lg border text-[11px] font-bold ${chartSource === 'ENGINE' ? 'bg-amber-500 text-white border-amber-500' : 'bg-[var(--smc-surface)] text-zinc-600 border-zinc-200'}`}>Engine zones</button>
            <span className="self-center text-[10px] text-zinc-500">Showing {chartSource === 'GEMINI' ? `Gemini’s saved zones (${(analysis?.systems?.gemini?.geminiZones || analysis?.geminiZones || []).length} active)` : 'Engine zones (reference only)'}</span>
          </div>
          {chartSource === 'ENGINE' && (
            <div className={`mb-3 rounded-xl border px-3 py-2 text-[11px] ${engineInstitutionalZones.length ? 'border-emerald-200 bg-[var(--smc-subtle)] text-[var(--smc-accent-text)]' : 'border-amber-200 bg-[var(--smc-subtle)] text-amber-900'}`}>
              <b>Engine 4H reaction zones:</b> {engineInstitutionalZones.length ? `${engineInstitutionalZones.length} qualifying zone(s) found` : 'No qualifying fresh zones in the current 4H candle history.'}
              {missingEngineDirections.length > 0 && <span> Missing: {missingEngineDirections.join(' and ')}.</span>}
              {engineZoneDiagnostics?.reason && <span> {String(engineZoneDiagnostics.reason).replaceAll('_', ' ').toLowerCase()}.</span>}
              {engineZoneDiagnostics?.rejectedBySide && <span> Filters: {Object.entries(engineZoneDiagnostics.rejectedBySide).map(([side, counts]) => `${side.toLowerCase()} ${Object.entries(counts).filter(([,count]) => Number(count) > 0).map(([key,count]) => `${key.replaceAll(/([A-Z])/g, ' $1').toLowerCase()} ${count}`).join(', ') || 'none'}`).join(' · ')}.</span>}
            </div>
          )}
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-2">
            {[
              ['SUPPORT_RESISTANCE','S/R lines'],['REACTION','Reaction zones'],['ORDER_BLOCK','Order blocks'],['FVG','Fair value gaps'],
              ['ENTRY','Entry level'],['STOP','Stop-loss / invalidation'],['TARGETS','Take-profit levels'],
            ].map(([key,label]) => <label key={key} className="flex items-center gap-2 rounded-xl border border-white bg-[var(--smc-surface)] px-3 py-2 text-[11px] font-semibold text-zinc-700 shadow-sm cursor-pointer"><input type="checkbox" checked={!!overlayVisibility[key]} onChange={e => setOverlay(key,e.target.checked)} className="accent-violet-600 h-4 w-4"/><span>{label}</span></label>)}
          </div>
        </div>
      )}
      {entry ? (
        <div className="flex flex-wrap items-center gap-3 px-4 py-3 bg-gradient-to-r from-[var(--smc-surface)] via-sky-50 to-violet-50 border-b border-[var(--smc-border)]">
          <div className="flex items-center gap-2"><span className={`text-[12px] font-bold px-2.5 py-1 rounded-lg ${direction === 'SELL' ? 'bg-rose-500 text-white' : 'bg-emerald-500 text-white'}`}>{direction || 'TRADE'}</span><span className="text-[11px] text-zinc-500">Place limit at:</span></div>
          <div className="flex flex-wrap gap-4 text-[13px]">
            <span><span className="text-zinc-400 text-[11px] font-bold">ENTRY </span><b className="text-[var(--smc-accent-text)] text-[16px]">{fmt(symbol, entry)}</b></span>
            {sl && <span><span className="text-zinc-400 text-[11px] font-bold">SL </span><b className="text-rose-600">{fmt(symbol, sl)}</b></span>}
            {tp1 && <span><span className="text-zinc-400 text-[11px] font-bold">TP1 </span><b className="text-[var(--smc-accent-text)]">{fmt(symbol, tp1)}</b></span>}
            {tp2 && <span><span className="text-zinc-400 text-[11px] font-bold">TP2 </span><b className="text-[var(--smc-accent-text)]">{fmt(symbol, tp2)}</b></span>}
          </div>
          {isPending && <span className="text-[11px] px-2 py-0.5 rounded-full bg-[var(--smc-subtle)] text-amber-800 font-bold">⏳ PENDING — wick touched, waiting for candle close</span>}
          {distLabel && <span className="text-[11px] text-zinc-600 ml-auto font-medium">{distLabel}</span>}
          <button onClick={goToEntry} className="text-[11px] px-3 py-1.5 rounded-full smc-btn-blue bg-blue-600 text-white font-bold hover:bg-blue-500 transition">⌖ Go to Entry</button>
        </div>
      ) : (<div className="px-4 py-2.5 text-[12px] text-zinc-500 border-b border-[var(--smc-border)]">{effectiveStatus === 'TESTING' ? `TESTING — idea only, zones shown, no trade yet. Waiting for CONFIRMED.` : `No CONFIRMED entry right now — ${effectiveStatus || 'WAITING'}. Don't place a trade, wait for the gold ENTRY line.`}</div>)}
      <div className="smc-chart-host relative w-full min-w-0 max-w-full h-[460px] overflow-hidden bg-[var(--smc-surface)]">
        <div ref={containerRef} className="absolute inset-0 w-full min-w-0 overflow-hidden" style={{ height: '100%', maxWidth: '100%', padding: 0, margin: 0, border: 0 }} />
        {isLoading && (<div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-[var(--smc-surface)] pointer-events-none"><div className="w-6 h-6 border-2 border-slate-200 border-t-[#C9A227] rounded-full animate-spin" /><span className="text-[12px] text-slate-500">Loading {symbol} {effectiveTf} chart...</span></div>)}
        {entry && (<div className="absolute top-3 left-3 pointer-events-none bg-gradient-to-r from-[var(--smc-accent)] to-[var(--smc-accent)] text-white text-[12px] font-bold px-2.5 py-1.5 rounded-lg shadow-lg">★ ENTRY {direction} @ {fmt(symbol, entry)}</div>)}
      </div>
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-3 p-4 border-t border-[var(--smc-border)] bg-[var(--smc-surface)]">
        <div className="rounded-2xl border border-[var(--smc-border)] bg-[var(--smc-surface)] p-3">
          <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-zinc-400">Market regime</p>
          <p className="mt-1 text-[13px] font-bold text-[var(--smc-text)]">{String(regimeLabel).replaceAll('_', ' ')}</p>
          <p className="mt-1 text-[11px] text-zinc-500">{analysis?.regime?.volatility ? `Volatility ${analysis.regime.volatility}` : 'Regime is contextual, not an entry trigger.'}{analysis?.regime?.adx != null ? ` • ADX proxy ${analysis.regime.adx}` : ''}</p>
        </div>
        <div className="rounded-2xl border border-[var(--smc-border)] bg-[var(--smc-surface)] p-3">
          <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-zinc-400">Price Action confirmation</p>
          <p className="mt-1 text-[13px] font-bold text-[var(--smc-text)]">{paConfirmation}</p>
          <p className="mt-1 text-[11px] text-zinc-500">{paPatterns.length ? paPatterns.join(' • ') : pa.slimHints?.candlePatterns || 'No additional candle pattern detected'}{pa.lastClosedCandleTime ? ` • Last candle ${new Date(Number(pa.lastClosedCandleTime) > 1e11 ? Number(pa.lastClosedCandleTime) : Number(pa.lastClosedCandleTime) * 1000).toLocaleTimeString()}` : ''}</p>
        </div>
        <div className="rounded-2xl border border-[var(--smc-border)] bg-[var(--smc-surface)] p-3">
          <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-zinc-400">Reaction zone monitor</p>
          <p className="mt-1 text-[13px] font-bold text-[var(--smc-text)]">{zoneStatusLabel}</p>
          <p className="mt-1 text-[11px] text-zinc-500">{analysis?.reactionZone?.summary || 'Monitoring identified zones; a zone touch alone is not a trade signal.'}</p>
        </div>
      </div>
      {reactionZones.length > 0 && (
        <div className="px-4 pb-4 bg-[var(--smc-surface)]">
          <div className="flex items-center justify-between mb-2"><p className="text-[10px] font-bold uppercase tracking-[0.14em] text-zinc-400">Top institutional reaction zones</p><span className="text-[10px] text-zinc-400">Location ≠ confirmation</span></div>
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-2">
            {reactionZones.map((z, i) => {
              const active = z.id && z.id === analysis?.activeZone?.id;
              const bull = String(z.currentType || z.type || z.direction || '').toLowerCase().includes('bull') || String(z.currentType || z.type || '').toLowerCase().includes('demand') || String(z.currentType || z.type || '').toLowerCase().includes('support');
              return <div key={z.id || `${z.type}-${i}`} className={`rounded-xl border p-2.5 ${active ? 'border-[var(--smc-accent)] bg-[var(--smc-surface)]' : 'border-[var(--smc-border)] bg-[var(--smc-surface)]'}`}>
                <div className="flex items-center justify-between gap-2"><span className="text-[11px] font-bold text-[var(--smc-text)] truncate">{z.name || z.type || 'Reaction zone'}</span><span className={`text-[9px] font-bold ${bull ? 'text-[var(--smc-accent-text)]' : 'text-red-700'}`}>{bull ? 'Bullish' : 'Bearish'}</span></div>
                <p className="text-[12px] font-mono font-bold text-[var(--smc-text)] mt-1">{fmt(symbol, z.low)} – {fmt(symbol, z.high)}</p>
                <p className="text-[10px] text-zinc-500 mt-1">{z.timeframe || z.tf || '4H'} • Confluence {institutionalConfluenceRank(z, displayPrice)} • {z.freshness || `${z.touches ?? 0} touches`} • {z.status || z.lifecycle || 'FRESH'}</p>
              </div>;
            })}
          </div>
        </div>
      )}
      <div className="flex flex-wrap gap-4 px-4 py-2.5 text-[11px] text-zinc-500 border-t border-[var(--smc-border)] bg-[var(--smc-surface)]">
        <span><i className="text-[var(--smc-accent-text)] not-italic font-bold">■</i> Entry (Gemini)</span>
        <span><i className="text-rose-500 not-italic font-bold">■</i> SL / Invalidation</span>
        <span><i className="text-[var(--smc-accent-text)] not-italic font-bold">■</i> Reaction zones: blue bullish / red bearish · <i className="text-teal-500 not-italic font-bold">■</i> Gemini zones: teal / maroon · <i className="text-violet-600 not-italic font-bold">■</i> Order blocks: violet / pink · <i className="text-gray-500 not-italic font-bold">■</i> FVG: gray · <i className="text-green-600 not-italic font-bold">■</i> Support: green · <i className="text-orange-600 not-italic font-bold">■</i> Resistance: orange</span>
        <span><i className="text-[var(--smc-accent-text)] not-italic font-bold">■</i> — Bullish</span>
        <span><i className="text-red-600 not-italic font-bold">■</i> — Bearish</span>
        <span>White = Active Zone</span>
        <span className="ml-auto text-zinc-400">Chart timeframe is view-only; Engine owns the structural zone map</span>
      </div>
    </div>
  );
}
