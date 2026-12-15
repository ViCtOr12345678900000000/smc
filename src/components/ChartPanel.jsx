/* eslint-disable react-hooks/exhaustive-deps */
import { useEffect, useRef, useMemo, useState } from 'react';
import { createChart, ColorType } from 'lightweight-charts';
import { API_URL, connectLivePrices } from '../lib/api';

const API = API_URL.replace(/\/$/, '');
const DECIMALS = { XAUUSD: 2, XAGUSD: 2, BTCUSD: 0, ETHUSD: 2, EURUSD: 5, GBPUSD: 5, AUDUSD: 5, USDJPY: 3 };
const TF_OPTIONS = [
  { label: '15m', value: '15m' },
  { label: '30m', value: '30m' },
  { label: '1H', value: '1H' },
  { label: '2H', value: '2H' },
  { label: '4H', value: '4H' },
];
const CANDLES_LIMIT = 1000;
const INITIAL_CANDLES_LIMIT = 200;
// Session-memory cache: avoids refetching a full chart when revisiting an instrument/timeframe.
const candleSnapshotCache = new Map();

const CHART_THEME_VARS = {
  '--smc-grad-hero': 'linear-gradient(135deg, #0b101b 0%, #152238 55%, #1f2e48 100%)',
  '--smc-grad-accent': 'linear-gradient(135deg, #b8922a 0%, #e0c15e 52%, #9d7919 100%)',
  '--smc-grad-surface': 'linear-gradient(180deg, rgba(255,255,255,0.98) 0%, rgba(249,246,239,0.94) 100%)',
};

function normalizeTf(tf) {
  const t = String(tf || '4H').toLowerCase();
  if (t === '15m') return '15m';
  if (t === '30m') return '30m';
  if (t === '1h') return '1H';
  if (t === '2h') return '2H';
  if (t === '4h') return '4H';
  return '4H';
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

export default function ChartPanel({ symbol = 'XAUUSD', tf = '4H', analysis, onTfChange }) {
  const containerRef = useRef(null);
  const chartRef = useRef(null);
  const seriesRef = useRef(null);
  const priceLinesRef = useRef([]);
  const lastLevelsKey = useRef('');
  const lastCandleKey = useRef('');
  const fittedRef = useRef(false);
  const keptKeyRef = useRef('');

  const [keptCandles, setKeptCandles] = useState([]);
  const [currentTime, setCurrentTime] = useState(() => new Date());
  const [polledCandles, setPolledCandles] = useState([]);
  const [chartLoadError, setChartLoadError] = useState('');
  const [liveTick, setLiveTick] = useState(null);
  const [showOverlayControls, setShowOverlayControls] = useState(false);
  const [chartSource, setChartSource] = useState('GEMINI');
  const [overlayVisibility, setOverlayVisibility] = useState({
    SUPPORT_RESISTANCE: true,
    REACTION: true,
    ORDER_BLOCK: false,
    FVG: false,
    ENTRY: false,
    STOP: false,
    TARGETS: false,
  });
  const setOverlay = (key, value) => setOverlayVisibility((prev) => ({ ...prev, [key]: value }));

  const [localTf, setLocalTf] = useState(null);

  useEffect(() => {
    const timer = setInterval(() => setCurrentTime(new Date()), 1000);
    return () => clearInterval(timer);
  }, []);
  const effectiveTf = normalizeTf(onTfChange ? tf : (localTf || tf || '4H'));
  const setTf = (next) => {
    const n = normalizeTf(next);
    if (onTfChange) onTfChange(n);
    else setLocalTf(n);
    lastCandleKey.current = '';
    lastLevelsKey.current = '';
    fittedRef.current = false;
  };

  useEffect(() => {
    // Keep the current plot visible while the next instrument/timeframe loads.
    lastCandleKey.current = '';
    fittedRef.current = false;
  }, [effectiveTf, symbol]);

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
  const labelTF = effectiveTf.toUpperCase();
  const symbolTfKey = `${symbol}:${labelTF}`;
  const isVision = !!analysis?.geminiMTF || !!analysis?.geminiSR;

  const entry = isConfirmed ? Number(primarySignal?.entry) || null : null;
  const sl = isConfirmed ? Number(primarySignal?.sl) || null : null;
  const tp1 = isConfirmed ? Number(primarySignal?.tp1) || null : null;
  const tp2 = isConfirmed ? Number(primarySignal?.tp2) || null : null;
  const direction = primarySignal?.direction || primarySignal?.side;
  const displayPrice = liveTick ?? analysis?.price;

  const distToEntry = entry && displayPrice ? displayPrice - entry : null;
  const distLabel =
    distToEntry == null
      ? null
      : Math.abs(distToEntry) < Math.abs(entry) * 0.0005
      ? '● AT ENTRY'
      : direction === 'BUY'
      ? distToEntry < 0
        ? `▼ ${fmt(symbol, Math.abs(distToEntry))} BELOW entry — wait for pullback up`
        : `▲ ${fmt(symbol, distToEntry)} ABOVE entry — already past it`
      : distToEntry > 0
      ? `▼ ${fmt(symbol, Math.abs(distToEntry))} ABOVE entry — wait for pullback down`
      : `▲ ${fmt(symbol, Math.abs(distToEntry))} BELOW entry — already past it`;

  const goToEntry = () => {
    if (!chartRef.current || !entry) return;
    try {
      chartRef.current.timeScale().fitContent();
    } catch {}
  };

  useEffect(() => {
    if (keptKeyRef.current && keptKeyRef.current !== symbolTfKey) {
      lastCandleKey.current = '';
      lastLevelsKey.current = '';
      fittedRef.current = false;
      // Do not blank the chart during an instrument switch. The keyed cache
      // below replaces it as soon as cached/new candles are available.
      priceLinesRef.current.forEach((l) => {
        try { seriesRef.current?.removePriceLine(l); } catch {}
      });
      priceLinesRef.current = [];
    }
    keptKeyRef.current = symbolTfKey;
  }, [symbolTfKey]);

  useEffect(() => {
    if (!containerRef.current) return;
    const chart = createChart(containerRef.current, {
      layout: {
        background: { type: ColorType.Solid, color: '#FFFFFF' },
        textColor: '#52525B',
        fontFamily: 'Inter, system-ui',
      },
      grid: { vertLines: { color: '#E5E7EB' }, horzLines: { color: '#E5E7EB' } },
      width: containerRef.current.clientWidth || 800,
      height: 460,
      rightPriceScale: { borderColor: '#D4D4D8', entireText: true, scaleMargins: { top: 0.1, bottom: 0.1 } },
      timeScale: {
        borderColor: '#D4D4D8',
        timeVisible: true,
        secondsVisible: false,
        rightOffset: 12,
        barSpacing: 6,
        minBarSpacing: 2,
      },
    });
    const series = chart.addCandlestickSeries({
      upColor: '#10B981',
      downColor: '#F43F5E',
      wickUpColor: '#10B981',
      wickDownColor: '#F43F5E',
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
    return () => {
      ro.disconnect();
      chart.remove();
      chartRef.current = null;
      seriesRef.current = null;
    };
  }, []);

  useEffect(() => {
    let dead = false;
    let inFlight = false;
    let historyLoading = false;
    let consecutiveFailures = 0;
    const cacheKey = `${symbol}:${effectiveTf}`;
    let candleCache = candleSnapshotCache.get(cacheKey) || [];
    let hasInitialLoad = candleCache.length > 0;
    setChartLoadError('');

    const applyCandles = (data, replace = false) => {
      if (dead || !Array.isArray(data) || !data.length) return;
      const mapped = data.map((c) => ({
        time: toSeconds(c.time ?? c.timestamp ?? c.openTime),
        open: Number(c.open), high: Number(c.high), low: Number(c.low), close: Number(c.close),
      })).filter((c) => c.time > 0 && Number.isFinite(c.open) && Number.isFinite(c.high)
        && Number.isFinite(c.low) && Number.isFinite(c.close));
      if (!mapped.length) return;
      const merged = replace ? [...mapped, ...candleCache] : [...candleCache, ...mapped];
      candleCache = [...new Map(merged.map((c) => [c.time, c])).values()]
        .sort((a, b) => a.time - b.time).slice(-CANDLES_LIMIT);
      candleSnapshotCache.set(cacheKey, candleCache);
      hasInitialLoad = true;
      consecutiveFailures = 0;
      setPolledCandles(candleCache);
      setKeptCandles(candleCache);
      setLiveTick(candleCache[candleCache.length - 1]?.close ?? null);
    };

    // Paint a previously viewed instrument immediately from session memory.
    if (candleCache.length) {
      setPolledCandles(candleCache);
      setKeptCandles(candleCache);
      setLiveTick(candleCache[candleCache.length - 1]?.close ?? null);
    } else {
      // Never leave the previous instrument's candles under the new symbol.
      setPolledCandles([]);
      setKeptCandles([]);
      try { seriesRef.current?.setData([]); } catch {}
    }

    const load = async () => {
      if (dead || inFlight) return;
      inFlight = true;
      try {
        if (!hasInitialLoad) {
          // Fast first paint: fetch a small recent window before full history.
          const quick = await fetch(`${API}/api/candles/${symbol}?tf=${encodeURIComponent(effectiveTf)}&limit=${INITIAL_CANDLES_LIMIT}&count=${INITIAL_CANDLES_LIMIT}`, { cache: 'no-store' });
          if (!quick.ok) throw new Error(`Candle request failed (${quick.status})`);
          const quickData = await quick.json();
          if (!Array.isArray(quickData) || quickData.length === 0) throw new Error(`No ${effectiveTf} candles returned for ${symbol}`);
          applyCandles(quickData);
          inFlight = false;
          if (!dead && !historyLoading) {
            historyLoading = true;
            // Complete the 1,000-candle history in the background.
            fetch(`${API}/api/candles/${symbol}?tf=${encodeURIComponent(effectiveTf)}&limit=${CANDLES_LIMIT}&count=${CANDLES_LIMIT}`, { cache: 'no-store' })
              .then((res) => { if (!res.ok) throw new Error(`History request failed (${res.status})`); return res.json(); })
              .then((data) => { if (Array.isArray(data) && data.length) applyCandles(data, true); })
              .catch(() => {})
              .finally(() => { historyLoading = false; });
          }
          return;
        }

        const lastTime = candleCache.length ? candleCache[candleCache.length - 1].time : null;
        const query = lastTime ? `since=${lastTime * 1000}&limit=${CANDLES_LIMIT}` : `limit=${CANDLES_LIMIT}&count=${CANDLES_LIMIT}`;
        const res = await fetch(`${API}/api/candles/${symbol}?tf=${encodeURIComponent(effectiveTf)}&${query}`, { cache: 'no-store' });
        if (!res.ok) throw new Error(`Candle request failed (${res.status})`);
        const data = await res.json();
        if (!Array.isArray(data)) throw new Error(`Invalid ${effectiveTf} candle response`);
        if (data.length) applyCandles(data);
      } catch (error) {
        if (!dead && !hasInitialLoad) setChartLoadError(error?.message || `Unable to load ${effectiveTf} candles`);
        consecutiveFailures += 1;
        // If incremental polling repeatedly fails, allow a fresh quick snapshot.
        if (consecutiveFailures >= 3) hasInitialLoad = false;
      } finally {
        inFlight = false;
      }
    };

    load();
    const t = setInterval(load, 15000);
    return () => { dead = true; clearInterval(t); };
  }, [symbol, effectiveTf]);

  useEffect(() => {
    const stop = connectLivePrices((tick) => {
      if (tick.symbol !== symbol) return;
      setLiveTick(tick.price);
    });
    return stop;
  }, [symbol]);

  const formatted = useMemo(() => {
    // Chart candles must come from the selected timeframe endpoint/cache.
    // Falling back to analysis.candles here can silently display the analysis
    // timeframe (often 4H) after a 2H/1H chart request fails.
    const source = polledCandles.length ? polledCandles : keptCandles;
    if (!source?.length) return [];
    const mapped = source
      .map((c) => ({
        time: toSeconds(c.time ?? c.timestamp ?? c.openTime),
        open: Number(c.open),
        high: Number(c.high),
        low: Number(c.low),
        close: Number(c.close),
      }))
      .filter((c) => c.time > 0 && Number.isFinite(c.close));
    return [...new Map(mapped.map((c) => [c.time, c])).values()].sort((a, b) => a.time - b.time);
  }, [analysis?.candles, keptCandles, polledCandles]);

  useEffect(() => {
    if (!seriesRef.current || formatted.length === 0) return;
    const key = `${symbolTfKey}:${formatted.length}-${formatted[formatted.length - 1]?.time}-${formatted[formatted.length - 1]?.close}`;
    if (key === lastCandleKey.current) return;
    lastCandleKey.current = key;
    try {
      seriesRef.current.setData(formatted);
      if (!fittedRef.current) {
        fittedRef.current = true;
        try {
          chartRef.current?.timeScale().setVisibleLogicalRange({
            from: Math.max(0, formatted.length - 120),
            to: formatted.length + 12,
          });
        } catch {
          chartRef.current?.timeScale().fitContent();
        }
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
    const geminiZones = Array.isArray(gem?.reactionZones)
      ? gem.reactionZones
      : (Array.isArray(analysis?.reactionZones) ? analysis.reactionZones : []);
    const asLevels = (value) =>
      Array.isArray(value) ? value : Array.isArray(value?.levels) ? value.levels : Array.isArray(value?.zones) ? value.zones : [];
    const geminiSRRaw = [...asLevels(gem?.geminiSR), ...asLevels(analysis?.geminiSR)];
    const geminiSR = asLevels(geminiSRRaw);
    const engineEvidence = eng?.smcEvidence || eng?.smc || eng?.analysis?.smcEvidence || {};
    const engineMap = eng?.htfMarketMap || eng?.engine4HZoneMap || engineEvidence?.htfMarketMap || {};
    const engineLocations = eng?.marketLocations || engineEvidence?.marketLocations || engineMap?.marketLocations || {};
    const engineStaticSR = eng?.staticSR || analysis?.staticSR || analysis?.analysis?.staticSR || {};
    // The Engine owns a dedicated 4H location map. Accept its native S/R list
    // as well as the static-SR response shape so chart controls never depend
    // on a single response wrapper.
    const engineSRRaw = [
      ...asLevels(engineStaticSR.h4),
      ...asLevels(engineLocations.supportResistance),
      ...asLevels(engineMap.supportResistance),
      ...asLevels(eng?.srZonesHTF),
    ];
    const engineSRAll = engineSRRaw
      .filter((z) => String(z?.tf || z?.timeframe || '4H').toUpperCase() === '4H')
      .filter((z) => Number.isFinite(Number(z?.price ?? z?.level)) || (Number.isFinite(Number(z?.low ?? z?.bottom)) && Number.isFinite(Number(z?.high ?? z?.top))));
    const strengthOf = (z) => {
      const evidence = z?.evidence || {};
      const number = (...values) => values.map(Number).find(Number.isFinite) || 0;
      const grade = String(z?.strength || z?.classification || z?.importance || '').toUpperCase();
      return number(z?.reactionTouches, evidence.distinctReactionTouches) * 4
        + number(z?.pivotTouches, evidence.pivotTouches) * 3
        + number(z?.touches, evidence.totalTouches) * 2
        + number(z?.departureATR, evidence.departureATR) * 2
        + (grade.includes('MAJOR') || grade.includes('STRONG') ? 8 : grade.includes('MEDIUM') ? 4 : 0);
    };
    // Four strongest distinct 4H levels overall, not merely one per side.
    const engineSR = [...new Map(engineSRAll.map(z => [`${String(z.type||z.side||'LEVEL').toUpperCase()}:${Number(z.price ?? z.level ?? ((Number(z.low)+Number(z.high))/2)).toFixed(5)}`, z])).values()]
      .sort((a,b) => strengthOf(b)-strengthOf(a) || Number(b.touches||0)-Number(a.touches||0))
      .slice(0,4);
    const engineReaction = [...asLevels(eng?.engine4HReactionZones), ...asLevels(engineMap?.reactionZones), ...asLevels(engineLocations?.reactionZones), ...asLevels(eng?.reactionZones), ...asLevels(engineEvidence?.reactionZones), ...asLevels(eng?.reactionZone?.zones)];
    const engineReaction4H = engineReaction.filter((z) => String(z?.tf || z?.timeframe || '4H').toUpperCase() === '4H');
    const engineOBs = [...asLevels(eng?.orderBlocks), ...asLevels(engineEvidence?.orderBlocks), ...asLevels(eng?.smc?.orderBlocks), ...asLevels(analysis?.orderBlocks)];
    const engineFVGs = [...asLevels(eng?.fvgs), ...asLevels(engineEvidence?.fvgs), ...asLevels(eng?.smc?.fvgs), ...asLevels(analysis?.fvgs)];
    const gemSMC = gem?.smc || gem?.geminiSMC || {};
    const gemOBs = [...asLevels(gem?.orderBlocks), ...asLevels(gemSMC?.orderBlocks), ...asLevels(gem?.obZones), ...asLevels(analysis?.orderBlocks)];
    const gemFVGs = [...asLevels(gem?.fvgs), ...asLevels(gemSMC?.fvgs), ...asLevels(gem?.fvgZones), ...asLevels(analysis?.fvgs)];

    const entryValue = Number(signal?.entry ?? analysis?.entry);
    const slValue = Number(signal?.sl ?? analysis?.sl ?? analysis?.invalidation);
    const tp1Value = Number(signal?.tp1 ?? analysis?.tp1);
    const tp2Value = Number(signal?.tp2 ?? analysis?.tp2);

    const levelsKey = [
      chartSource,
      JSON.stringify(overlayVisibility),
      status,
      entryValue,
      slValue,
      tp1Value,
      tp2Value,
      geminiZones.length,
      JSON.stringify(geminiSR),
      JSON.stringify(gem?.reactionZoneCandidates || analysis?.reactionZoneCandidates || []),
      JSON.stringify(engineSR),
      engineReaction.length,
      JSON.stringify(engineReaction4H),
      JSON.stringify(engineOBs),
      JSON.stringify(engineFVGs),
      gemOBs.length,
      gemFVGs.length,
      analysis?.zoneRegistry?.updatedAt || '',
      analysis?.geminiZonePair?.updatedAt || '',
    ].join('|');
    if (levelsKey === lastLevelsKey.current) return;
    lastLevelsKey.current = levelsKey;

    priceLinesRef.current.forEach((line) => {
      try {
        seriesRef.current.removePriceLine(line);
      } catch {}
    });
    priceLinesRef.current = [];

    const add = (rawPrice, title, color, lineStyle = 2, lineWidth = 1) => {
      const value = Number(rawPrice);
      if (!Number.isFinite(value) || value <= 0) return;
      const line = seriesRef.current.createPriceLine({
        price: value,
        color,
        lineWidth,
        lineStyle,
        axisLabelVisible: !!String(title || '').trim(),
        title: title || '',
      });
      priceLinesRef.current.push(line);
    };

    const drawSRLevels = (levels, sourceLabel) => {
      const seen = new Set();
      levels.forEach((z) => {
        const type = String(z?.type || z?.side || '').toUpperCase();
        const isSupport = /SUPPORT|DEMAND|BULL/.test(type);
        const isResistance = /RESISTANCE|SUPPLY|BEAR/.test(type);
        const classification = String(z?.classification || z?.importance || z?.grade || '').toUpperCase();
        const major = classification.includes('MAJOR');
        const price = Number(z?.price ?? z?.level);
        const rawLow = Number(z?.low ?? z?.bottom ?? z?.lower);
        const rawHigh = Number(z?.high ?? z?.top ?? z?.upper);
        const hasBand = Number.isFinite(rawLow) && Number.isFinite(rawHigh) && rawHigh > rawLow;
        const low = hasBand ? Math.min(rawLow, rawHigh) : price;
        const high = hasBand ? Math.max(rawLow, rawHigh) : price;
        if (!Number.isFinite(low) || !Number.isFinite(high) || low <= 0 || high <= 0) return;
        const state = String(z?.lifecycle || z?.status || 'ACTIVE').toUpperCase();
        if (['BROKEN', 'INVALIDATED', 'EXPIRED'].includes(state)) return;
        const key = `${type}:${low.toFixed(6)}:${high.toFixed(6)}`;
        if (seen.has(key)) return;
        seen.add(key);
        const color = sourceLabel === 'GEMINI'
          ? (isSupport ? '#38BDF8' : isResistance ? '#A78BFA' : '#94A3B8')
          : (isSupport ? '#0D9488' : isResistance ? '#D97706' : '#64748B');
        const grade = major ? 'MAJOR' : 'MINOR';
        const pivotTouches = Number(z?.pivotTouches ?? z?.evidence?.pivotTouches);
        const reactionTouches = Number(z?.reactionTouches ?? z?.evidence?.distinctReactionTouches);
        const totalTouches = Number(z?.touches ?? z?.evidence?.totalTouches);
        const departure = Number(z?.departureATR ?? z?.evidence?.departureATR);
        const timeframe = String(z?.tf || z?.timeframe || '');
        const evidence = [
          timeframe,
          Number.isFinite(pivotTouches) ? `${pivotTouches} pivots` : '',
          Number.isFinite(reactionTouches) ? `${reactionTouches} reactions` : (Number.isFinite(totalTouches) ? `${totalTouches} touches` : ''),
          Number.isFinite(departure) ? `${departure.toFixed(2)} ATR` : '',
        ].filter(Boolean).join(' · ');
        const title = `${sourceLabel} ${grade} ${type || 'S/R'}${evidence ? ` · ${evidence}` : ''}`;
        if (hasBand) {
          // Keep one labelled midpoint. Upper/lower are quiet band boundaries,
          // not three independently-labelled S/R levels.
          add(high, '', color, 2, major ? 2 : 1);
          add((low + high) / 2, title, color, major ? 0 : 3, major ? 2 : 1);
          add(low, '', color, 2, major ? 2 : 1);
        } else {
          add(price, title, color, major ? 0 : 3, major ? 2 : 1);
        }
      });
    };

    const reactionZoneColor = (zone) => {
      const descriptor = [zone?.direction, zone?.currentType, zone?.type, zone?.name, zone?.label]
        .filter(Boolean).join(' ').toLowerCase();
      if (/bear|supply|resistance|sell/.test(descriptor)) return '#DC2626';
      if (/bull|demand|support|buy/.test(descriptor)) return '#2563EB';
      return '#64748B';
    };

    const drawZones = (zones, label, color, max = 5, directional = false) => {
      const seen = new Set();
      zones.slice(0, max).forEach((z) => {
        const low = Number(z?.low ?? z?.bottom ?? z?.price);
        const high = Number(z?.high ?? z?.top ?? z?.price);
        if (!Number.isFinite(low) || !Number.isFinite(high)) return;
        const key = `${Math.min(low, high).toFixed(6)}:${Math.max(low, high).toFixed(6)}`;
        if (seen.has(key)) return;
        seen.add(key);
        const lo = Math.min(low, high);
        const hi = Math.max(low, high);
        const state = String(z?.lifecycle || z?.status || 'ACTIVE').toUpperCase();
        if (['BROKEN', 'INVALIDATED', 'EXPIRED'].includes(state)) return;
        const title = `${label} ${z?.currentType || z?.type || z?.direction || ''} ${state}`.trim().slice(0, 34);
        const zoneColor = directional ? reactionZoneColor(z) : color;
        add(hi, `${title} HIGH`, zoneColor, 2, 1);
        if (hi !== lo) add((hi + lo) / 2, title, zoneColor, 0, 2);
        if (hi !== lo) add(lo, `${title} LOW`, zoneColor, 2, 1);
      });
    };

    if (chartSource === 'GEMINI') {
      const lockedPair = analysis?.geminiZonePair?.pair;
      if (lockedPair) {
        const drawLockedSide = (zone, side) => {
          if (!zone) return;
          const low = Number(zone.low);
          const high = Number(zone.high);
          if (!Number.isFinite(low) || !Number.isFinite(high) || high <= low) return;
          const state = String(zone.lifecycle || zone.status || 'ACTIVE').toUpperCase();
          const broken = ['BROKEN','INVALIDATED','EXPIRED'].includes(state);
          const color = broken ? '#F97316' : side === 'BULLISH' ? '#16A34A' : '#DC2626';
          const timeframe = String(zone.timeframe || zone.tf || '4H').toUpperCase();
          const stateLabel = broken ? ` ${state}` : '';
          add(high, `${timeframe} ${side} REACTION${stateLabel} HIGH`, color, 2, 2);
          add(low, `${timeframe} ${side} REACTION${stateLabel} LOW`, color, 2, 2);
        };
        drawLockedSide(lockedPair.bullish, 'BULLISH');
        drawLockedSide(lockedPair.bearish, 'BEARISH');
      }
      // Developing structural candidates are visible but explicitly labelled;
      // they are not presented as validated or day-locked reaction zones.
      drawZones(asLevels(gem?.reactionZoneCandidates || analysis?.reactionZoneCandidates), 'GEMINI DEVELOPING', '#D97706', 2, true);
      if (overlayVisibility.SUPPORT_RESISTANCE) drawSRLevels(geminiSR, 'GEMINI');
      if (overlayVisibility.ORDER_BLOCK) drawZones(gemOBs, 'GEMINI OB', '#A78BFA', 4);
      if (overlayVisibility.FVG) drawZones(gemFVGs, 'GEMINI FVG', '#94A3B8', 4);
    } else {
      if (overlayVisibility.SUPPORT_RESISTANCE) drawSRLevels(engineSR, 'ENGINE');
      if (overlayVisibility.REACTION) drawZones(engineReaction4H, 'ENGINE 4H REACTION', '#64748B', 2, true);
      if (overlayVisibility.ORDER_BLOCK) drawZones(engineOBs, 'ENGINE OB', '#8B5CF6', 4);
      if (overlayVisibility.FVG) drawZones(engineFVGs, 'ENGINE FVG', '#64748B', 4);
    }

    const hasSetupLevels = [entryValue, slValue, tp1Value, tp2Value].some((v) => Number.isFinite(v) && v > 0);
    if (hasSetupLevels && overlayVisibility.ENTRY && Number.isFinite(entryValue) && entryValue > 0) {
      const provisional = status !== 'CONFIRMED';
      const prefix = chartSource === 'GEMINI' ? 'GEMINI' : 'ENGINE';
      add(entryValue, `${prefix} ${provisional ? 'IDEA' : 'ENTRY'} @ ${fmt(symbol, entryValue)}`, '#C9A227', 0, 2);
      if (overlayVisibility.STOP && Number.isFinite(slValue) && slValue > 0)
        add(slValue, `${prefix} ${provisional ? 'IDEA ' : ''}SL @ ${fmt(symbol, slValue)}`, '#F43F5E', 2, 1);
      if (overlayVisibility.TARGETS && Number.isFinite(tp1Value) && tp1Value > 0)
        add(tp1Value, `${prefix} TP1 @ ${fmt(symbol, tp1Value)}`, '#10B981', 2, 1);
      if (overlayVisibility.TARGETS && Number.isFinite(tp2Value) && tp2Value > 0)
        add(tp2Value, `${prefix} TP2 @ ${fmt(symbol, tp2Value)}`, '#10B981', 2, 1);
    }
  }, [analysis, chartSource, displayPrice, symbol, labelTF, overlayVisibility]);

  useEffect(() => {
    if (!seriesRef.current || !formatted.length) return;
    const last = formatted[formatted.length - 1];
    const close = liveTick ?? analysis?.lastCandle?.close ?? analysis?.candles?.[analysis.candles.length - 1]?.close ?? last.close;
    if (close == null || close === last.close) return;
    try {
      seriesRef.current.update({
        time: last.time,
        open: last.open,
        high: Math.max(last.high, close),
        low: Math.min(last.low, close),
        close,
      });
    } catch {}
  }, [liveTick, formatted]);

  const isLoading = formatted.length === 0;
  const srConfluence = analysis?.srConfluence;
  const htfBlocked = analysis?.htfSRBlocked;
  const pa = analysis?.priceAction || {};
  const paPatterns = pa.candlePatterns?.patterns || [];
  const lockedReactionPair = analysis?.geminiZonePair?.pair;
  const reactionZones = lockedReactionPair
    ? [lockedReactionPair.bullish, lockedReactionPair.bearish].filter(Boolean)
    : [];
  const regimeLabel = analysis?.regime?.regime || analysis?.regime?.summary || 'Unknown';
  const zoneStatusLabel = analysis?.reactionZone?.activeZone?.status || analysis?.activeZone?.status || 'No active zone';
  const paConfirmation =
    pa.engulfing?.type ||
    pa.rejection?.type ||
    (pa.followThrough?.confirmed ? `${pa.followThrough.direction} follow-through` : null) ||
    (pa.failedBreakout?.detected ? `Failed breakout ${pa.failedBreakout.direction}` : null) ||
    'No completed-candle trigger';

  return (
    <div
      style={CHART_THEME_VARS}
      className="smc-chart-workbench smc-page-chart smc-component-chart bg-white border border-[#E6DEC8] rounded-[24px] overflow-hidden shadow-[0_8px_30px_rgba(11,16,27,0.05)] font-sans antialiased"
    >
      <div className="h-[3px]" style={{ backgroundImage: 'var(--smc-grad-accent)' }} />
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 border-b border-[#F3EEE2]">
        <div className="flex items-center gap-2 flex-wrap">
          <span className="font-mono font-bold text-[14px] text-[#1A1815]">{symbol}</span>
          <span className="text-[12px] font-mono tabular-nums text-zinc-500">
            {displayPrice ? fmt(symbol, displayPrice) : '—'} • {effectiveStatus || 'Loading...'}
          </span>
          <span className="text-[11px] font-mono px-2 py-0.5 rounded-full bg-sky-50 text-sky-700 border border-sky-200 font-bold">
            ● LIVE
          </span>
          {isVision && (
            <span className="text-[11px] px-2 py-0.5 rounded-full bg-violet-100 text-violet-700 border border-violet-200 font-bold">
              👁 Gemini Vision
            </span>
          )}
          {isPending && (
            <span className="text-[11px] px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 border border-amber-200 font-bold">
              ⏳ PENDING — wick touched, waiting for candle close
            </span>
          )}
          {isLegitTrade && srConfluence?.atSR && (
            <span className="text-[11px] font-mono tabular-nums px-2 py-0.5 rounded-full bg-[#FEF9E7] text-[#8A6D1B] border border-[#F3D97A]/60 font-bold">
              ★ SR + OB Confluence ({srConfluence.touches}x)
            </span>
          )}
          {isLegitTrade && htfBlocked && (
            <span className="text-[11px] px-2 py-0.5 rounded-full bg-rose-50 text-rose-700 border border-rose-200 font-bold">
              ⛔ HTF SR Blocks TP
            </span>
          )}
          {isLegitTrade && analysis?.htfSRConfluence && (
            <span className="text-[11px] px-2 py-0.5 rounded-full bg-sky-50 text-sky-700 border border-sky-200 font-bold">
              HTF SR in Favor
            </span>
          )}
        </div>

        <div className="flex gap-1 text-[12px] font-mono">
          {TF_OPTIONS.map((opt) => {
            const active = normalizeTf(opt.value) === effectiveTf;
            return (
              <button
                key={opt.value}
                type="button"
                onClick={() => setTf(opt.value)}
                className={`px-2.5 py-1.5 rounded-lg border font-bold transition ${
                  active
                    ? 'bg-[#1A1815] text-white border-[#1A1815]'
                    : 'border-[#EDE6D6] text-zinc-500 bg-white hover:text-black'
                }`}
              >
                {opt.label}
              </button>
            );
          })}
        </div>

        <div className="flex gap-1.5 text-[12px]">
          <button
            type="button"
            onClick={() => setShowOverlayControls((v) => !v)}
            aria-expanded={showOverlayControls}
            className={`px-3 py-1.5 border rounded-lg font-bold transition ${
              showOverlayControls
                ? 'bg-violet-600 text-white border-violet-600'
                : 'border-violet-200 text-violet-700 bg-violet-50'
            }`}
          >
            ⚙ Chart layers
          </button>
        </div>
      </div>

      {showOverlayControls && (
        <div className="px-4 py-3 border-b border-violet-100 bg-gradient-to-r from-violet-50/80 via-white to-sky-50/80">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
            <div>
              <p className="text-[12px] font-extrabold text-zinc-800">Chart layer controls</p>
              <p className="text-[10px] text-zinc-500">
                Choose one source at a time, then control each chart category independently.
              </p>
            </div>
            <div className="flex gap-1.5">
              <button
                type="button"
                onClick={() =>
                  setOverlayVisibility(Object.fromEntries(Object.keys(overlayVisibility).map((k) => [k, true])))
                }
                className="px-2.5 py-1 rounded-lg border bg-white text-[10px] font-bold"
              >
                Show all
              </button>
              <button
                type="button"
                onClick={() =>
                  setOverlayVisibility(Object.fromEntries(Object.keys(overlayVisibility).map((k) => [k, false])))
                }
                className="px-2.5 py-1 rounded-lg border bg-white text-[10px] font-bold"
              >
                Hide all
              </button>
            </div>
          </div>
          <div className="flex flex-wrap gap-2 mb-3">
            <button
              type="button"
              onClick={() => setChartSource('GEMINI')}
              className={`px-3 py-2 rounded-lg border text-[11px] font-bold ${
                chartSource === 'GEMINI'
                  ? 'bg-violet-600 text-white border-violet-600'
                  : 'bg-white text-zinc-600 border-zinc-200'
              }`}
            >
              Gemini zones (default)
            </button>
            <button
              type="button"
              onClick={() => setChartSource('ENGINE')}
              className={`px-3 py-2 rounded-lg border text-[11px] font-bold ${
                chartSource === 'ENGINE'
                  ? 'bg-amber-500 text-white border-amber-500'
                  : 'bg-white text-zinc-600 border-zinc-200'
              }`}
            >
              Engine fallback
            </button>
            <span className="self-center text-[10px] text-zinc-500">
              Showing {chartSource === 'GEMINI' ? 'Gemini zones' : 'Engine zones'} — never both.
            </span>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-2">
            {[
              ['SUPPORT_RESISTANCE', 'S/R levels'],
              ['REACTION', 'Reaction zones'],
              ['ORDER_BLOCK', 'Order blocks'],
              ['FVG', 'Fair value gaps'],
              ['ENTRY', 'Entry level'],
              ['STOP', 'Stop-loss / invalidation'],
              ['TARGETS', 'Take-profit levels'],
            ].map(([key, label]) => (
              <label
                key={key}
                className="flex items-center gap-2 rounded-xl border border-white bg-white/90 px-3 py-2 text-[11px] font-semibold text-zinc-700 shadow-xs cursor-pointer"
              >
                <input
                  type="checkbox"
                  checked={!!overlayVisibility[key]}
                  onChange={(e) => setOverlay(key, e.target.checked)}
                  className="accent-violet-600 h-4 w-4"
                />
                <span>{label}</span>
              </label>
            ))}
          </div>
        </div>
      )}

      {entry ? (
        <div className="flex flex-wrap items-center gap-3 px-4 py-3 bg-gradient-to-r from-[#FEF9E7] via-amber-50/50 to-stone-50 border-b border-[#F3EEE2]">
          <div className="flex items-center gap-2">
            <span
              className={`text-[12px] font-mono font-bold px-2.5 py-1 rounded-lg ${
                direction === 'SELL' ? 'bg-rose-600 text-white' : 'bg-emerald-600 text-white'
              }`}
            >
              {direction || 'TRADE'}
            </span>
            <span className="text-[11px] text-zinc-500">Place limit at:</span>
          </div>
          <div className="flex flex-wrap gap-4 text-[13px] font-mono tabular-nums">
            <span>
              <span className="text-zinc-400 text-[11px] font-bold">ENTRY </span>
              <b className="text-[#9A7B22] text-[15px]">{fmt(symbol, entry)}</b>
            </span>
            {sl && (
              <span>
                <span className="text-zinc-400 text-[11px] font-bold">SL </span>
                <b className="text-rose-600">{fmt(symbol, sl)}</b>
              </span>
            )}
            {tp1 && (
              <span>
                <span className="text-zinc-400 text-[11px] font-bold">TP1 </span>
                <b className="text-emerald-600">{fmt(symbol, tp1)}</b>
              </span>
            )}
            {tp2 && (
              <span>
                <span className="text-zinc-400 text-[11px] font-bold">TP2 </span>
                <b className="text-emerald-600">{fmt(symbol, tp2)}</b>
              </span>
            )}
          </div>
          {isPending && (
            <span className="text-[11px] px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 font-bold">
              ⏳ PENDING — wick touched, waiting for candle close
            </span>
          )}
          {distLabel && <span className="text-[11px] font-mono tabular-nums text-zinc-600 ml-auto font-medium">{distLabel}</span>}
          <button
            type="button"
            onClick={goToEntry}
            className="text-[11px] px-3 py-1.5 rounded-full bg-[#1A1815] text-white font-bold hover:bg-black transition"
          >
            ⌖ Go to Entry
          </button>
        </div>
      ) : (
        <div className="px-4 py-2.5 text-[12px] text-zinc-500 border-b border-[#F3EEE2]">
          {effectiveStatus === 'TESTING'
            ? 'TESTING — idea only, zones shown, no trade yet. Waiting for CONFIRMED.'
            : `No CONFIRMED entry right now — ${effectiveStatus || 'WAITING'}. Don't place a trade, wait for the gold ENTRY line.`}
        </div>
      )}

      <div className="relative w-full h-[460px] bg-white">
        <div ref={containerRef} className="w-full h-[460px]" />
        {isLoading && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-white/90 pointer-events-none">
            <div className="w-6 h-6 border-2 border-zinc-200 border-t-[#C9A227] rounded-full animate-spin" />
            <span className="text-[12px] font-mono text-zinc-600">
              {chartLoadError ? `${effectiveTf} chart unavailable: ${chartLoadError}` : `Loading ${symbol} ${effectiveTf} chart...`}
            </span>
          </div>
        )}
        {entry && (
          <div
            style={{ backgroundImage: 'var(--smc-grad-accent)' }}
            className="absolute top-3 left-3 pointer-events-none text-[#111318] font-mono tabular-nums text-[12px] font-bold px-2.5 py-1.5 rounded-lg shadow-lg"
          >
            ★ ENTRY {direction} @ {fmt(symbol, entry)}
          </div>
        )}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-3 p-4 border-t border-[#F3EEE2] bg-white">
        <div className="rounded-2xl border border-[#EDE6D6] bg-[#FBF9F6] p-3">
          <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-zinc-400">Market regime</p>
          <p className="mt-1 text-[13px] font-bold text-[#1A1815]">{String(regimeLabel).replaceAll('_', ' ')}</p>
          <p className="mt-1 text-[11px] font-mono tabular-nums text-zinc-500">
            {analysis?.regime?.volatility ? `Volatility ${analysis.regime.volatility}` : 'Regime is contextual, not an entry trigger.'}
            {analysis?.regime?.adx != null ? ` • ADX proxy ${analysis.regime.adx}` : ''}
          </p>
        </div>
        <div className="rounded-2xl border border-[#EDE6D6] bg-[#FBF9F6] p-3">
          <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-zinc-400">Price Action confirmation</p>
          <p className="mt-1 text-[13px] font-bold text-[#1A1815]">{paConfirmation}</p>
          <p className="mt-1 text-[11px] text-zinc-500">
            {paPatterns.length ? paPatterns.join(' • ') : pa.slimHints?.candlePatterns || 'No additional candle pattern detected'}
          </p>
          <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[10px] text-zinc-500">
            <span>
              Candle closed: {pa.lastClosedCandleTime
                ? new Date(
                    Number(pa.lastClosedCandleTime) > 1e11
                      ? Number(pa.lastClosedCandleTime)
                      : Number(pa.lastClosedCandleTime) * 1000
                  ).toLocaleTimeString('en-NG', { timeZone: 'Africa/Lagos', hour: 'numeric', minute: '2-digit' })
                : '—'}
            </span>
            <span className="font-semibold text-emerald-700" aria-live="off">
              Updated: {currentTime.toLocaleTimeString('en-NG', { timeZone: 'Africa/Lagos', hour: 'numeric', minute: '2-digit' })} WAT
            </span>
          </div>
        </div>
        <div className="rounded-2xl border border-[#EDE6D6] bg-[#FBF9F6] p-3">
          <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-zinc-400">Reaction zone monitor</p>
          <p className="mt-1 text-[13px] font-bold text-[#1A1815]">{zoneStatusLabel}</p>
          <p className="mt-1 text-[11px] text-zinc-500">
            {analysis?.reactionZone?.summary || 'Monitoring identified zones; a zone touch alone is not a trade signal.'}
          </p>
        </div>
        {analysis?.geminiZonePair && (
          <div className="mt-2 rounded-2xl border border-[#E8DDBD] bg-[#FFFCF2] p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-[#80651B]">Gemini active 4H zone pair · shown on every chart timeframe</p>
              <span className={`text-[9px] font-bold ${analysis.geminiZonePair.locked ? 'text-emerald-700' : 'text-amber-700'}`}>{analysis.geminiZonePair.locked ? 'LOCKED' : analysis.geminiZonePair.position}</span>
            </div>
            <p className="mt-1 text-[11px] font-semibold text-[#1A1815]">{analysis.geminiZonePair.status}</p>
            {analysis.geminiZonePair.pair && <div className="mt-2 grid grid-cols-1 sm:grid-cols-2 gap-2 text-[10px]">
              {[['Bullish', analysis.geminiZonePair.pair.bullish], ['Bearish', analysis.geminiZonePair.pair.bearish]].map(([label, z]) => z && <div key={label} className="rounded-lg border border-[#EDE6D6] bg-white p-2">
                <div className="flex justify-between gap-2"><b>{label} · {z.tf}</b><span>{z.qualityScore}/100</span></div>
                <p className="mt-1 font-mono">{fmt(symbol, z.low)} – {fmt(symbol, z.high)}</p>
                <p className="mt-1 text-zinc-500">{z.freshness} · {Number(z.touches || 0)} recorded touches</p>
              </div>)}
            </div>}
            <p className="mt-1 text-[10px] text-zinc-500">Price: {fmt(symbol, analysis.geminiZonePair.currentPrice)} · {analysis.geminiZonePair.position}</p>
          </div>
        )}
      </div>

      {reactionZones.length > 0 && (
        <div className="px-4 pb-4 bg-white">
          <div className="flex items-center justify-between mb-2">
            <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-zinc-400">AI reaction zones</p>
            <span className="text-[10px] text-zinc-400">Location ≠ confirmation</span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-2">
            {reactionZones.map((z, i) => {
              const active = z.id && z.id === analysis?.activeZone?.id;
              const bull =
                String(z.direction || z.type || '').toLowerCase().includes('bull') ||
                String(z.type || '').toLowerCase().includes('demand') ||
                String(z.type || '').toLowerCase().includes('support');
              return (
                <div
                  key={z.id || `${z.type}-${i}`}
                  className={`rounded-xl border p-2.5 ${
                    ['BROKEN','INVALIDATED','EXPIRED'].includes(String(z.lifecycle || z.status || '').toUpperCase())
                      ? 'border-orange-400 bg-orange-50'
                      : active ? 'border-[#C9A227] bg-[#FEF9E7]' : 'border-[#EDE6D6] bg-[#FBF9F6]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-bold text-[#1A1815] truncate">
                      {z.name || z.type || 'Reaction zone'}
                    </span>
                    <span className={`text-[9px] font-bold ${['BROKEN','INVALIDATED','EXPIRED'].includes(String(z.lifecycle || z.status || '').toUpperCase()) ? 'text-orange-600' : bull ? 'text-emerald-700' : 'text-rose-700'}`}>
                      {z.direction || (bull ? 'Bullish' : 'Bearish')} · {String(z.timeframe || z.tf || '4H').toUpperCase()} · {String(z.lifecycle || z.status || 'ACTIVE').toUpperCase()}
                    </span>
                  </div>
                  <p className="text-[12px] font-mono font-bold tabular-nums text-[#1A1815] mt-1">
                    {fmt(symbol, z.low)} – {fmt(symbol, z.high)}
                  </p>
                  <p className="text-[10px] font-mono tabular-nums text-zinc-500 mt-1">
                    {z.timeframe || z.tf || '—'} • {z.quality || z.strength || 'Unrated'} •{' '}
                    {z.freshness || `${z.touches ?? 0} touches`} • {z.status || 'FAR'}
                  </p>
                </div>
              );
            })}
          </div>
        </div>
      )}

      <div className="flex flex-wrap gap-4 px-4 py-2.5 text-[11px] text-zinc-500 border-t border-[#F3EEE2] bg-[#FBF9F6]">
        <span>
          <i className="text-[#C9A227] not-italic font-bold">■</i> Entry (Gemini)
        </span>
        <span>
          <i className="text-rose-500 not-italic font-bold">■</i> SL / Invalidation
        </span>
        <span>
          <i className="text-blue-600 not-italic font-bold">■</i> Bullish reaction zone
        </span>
        <span>
          <i className="text-sky-500 not-italic font-bold">■</i> — Gemini Support
        </span>
        <span>
          <i className="text-violet-400 not-italic font-bold">■</i> — Gemini Resistance
        </span>
        <span><i className="text-red-600 not-italic font-bold">■</i> Bearish reaction zone</span>
        <span className="ml-auto text-zinc-400">4H zones stay locked across 15m, 30m, 1H, 2H and 4H views</span>
      </div>
    </div>
  );
}
