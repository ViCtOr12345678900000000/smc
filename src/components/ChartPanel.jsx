/* eslint-disable react-hooks/exhaustive-deps */
import { useEffect, useRef, useMemo, useState } from 'react';
import { createChart, ColorType } from 'lightweight-charts';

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

  const isLegitTrade = analysis?.status === 'CONFIRMED' || analysis?.status === 'TESTING';
  const labelTF = (analysis?.tf || tf || '30m').toUpperCase();
  const symbolTfKey = `${symbol}:${labelTF}`;

  useEffect(() => {
    if (keptKeyRef.current && keptKeyRef.current !== symbolTfKey) {
      setKeptCandles([]);
      lastCandleKey.current = '';
      lastLevelsKey.current = '';
      fittedRef.current = false;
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

  const formatted = useMemo(() => {
    const source = analysis?.candles?.length ? analysis.candles : keptCandles;
    if (!source?.length) return [];
    const mapped = source
      .map(c => ({ time: toSeconds(c.time), open: c.open, high: c.high, low: c.low, close: c.close }))
      .filter(c => c.time > 0);
    return [...new Map(mapped.map(c => [c.time, c])).values()].sort((a, b) => a.time - b.time);
  }, [analysis?.candles, keptCandles]);

  useEffect(() => {
    if (!analysis?.candles?.length) return;
    const mapped = analysis.candles
      .map(c => ({ time: toSeconds(c.time), open: c.open, high: c.high, low: c.low, close: c.close }))
      .filter(c => c.time > 0);
    const deduped = [...new Map(mapped.map(c => [c.time, c])).values()].sort((a, b) => a.time - b.time);
    setKeptCandles(deduped);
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
    const srKey = (analysis?.srZones || []).map(z => `${z.price}-${z.touches}`).join('|');
    const dlyKey = (analysis?.srDaily || []).map(z => `${z.price}-${z.touches}`).join('|');
    const wklyKey = (analysis?.srWeekly || []).map(z => `${z.price}-${z.touches}`).join('|');
    const prevKey = (analysis?.srPrevious || []).map(z => `${z.price}-${z.tf}`).join('|');
    const levelsKey = [labelTF, legit ? analysis?.entry : null, legit ? analysis?.sl : null, legit ? analysis?.tp1 : null, legit ? analysis?.tp2 : null, legit ? analysis?.invalidation : null, analysis?.orderBlocks?.[0]?.high, analysis?.orderBlocks?.[0]?.low, analysis?.fvgs?.[0]?.top, analysis?.fvgs?.[0]?.bottom, srKey, dlyKey, wklyKey, prevKey, analysis?.htfSRBlocked, analysis?.srConfluence?.atSR, analysis?.status].join('|');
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
      if (analysis?.entry) add(analysis.entry, 'ENTRY', '#F59E0B');
      if (analysis?.sl) add(analysis.sl, 'SL', '#F43F5E');
      if (analysis?.tp1) add(analysis.tp1, 'TP1', '#10B981');
      if (analysis?.tp2) add(analysis.tp2, 'TP2', '#10B981');
      if (analysis?.invalidation) add(analysis.invalidation, 'INVALIDATION', '#F43F5E');
    }
    if (analysis?.orderBlocks?.[0]) { add(analysis.orderBlocks[0].high, 'OB H', '#10B981'); add(analysis.orderBlocks[0].low, 'OB L', '#10B981'); }
    if (analysis?.fvgs?.[0]) { add(analysis.fvgs[0].top, 'FVG T', '#F59E0B'); add(analysis.fvgs[0].bottom, 'FVG B', '#F59E0B'); }
    (analysis?.srZones || []).forEach(z => {
      const isSupport = z.type === 'SUPPORT';
      const isConfluent = legit && analysis?.srConfluence?.atSR && Math.abs((analysis?.srConfluence?.zone?.price ?? 0) - z.price) < 0.000001;
      const color = isConfluent ? '#FFFFFF' : isSupport ? '#60A5FA' : '#F472B6';
      const zoneTF = (z.tf || labelTF).toUpperCase();
      add(z.price, `${isSupport ? 'SUP' : 'RES'} ${zoneTF}${isConfluent ? ' ★' : ''}`, color, isConfluent ? 0 : 2, isConfluent ? 2 : 1);
    });
    (analysis?.srDaily || []).forEach(z => {
      const isBlocking = legit && analysis?.htfSRBlockingZone?.price === z.price && analysis?.htfSRBlockingZone?.tf === '1D';
      add(z.price, `DLY ${z.type === 'SUPPORT' ? 'SUP' : 'RES'}${isBlocking ? ' ⛔' : ''}`, isBlocking ? '#EF4444' : '#FB923C', 0, isBlocking ? 2 : 1);
    });
    (analysis?.srWeekly || []).forEach(z => {
      const isBlocking = legit && analysis?.htfSRBlockingZone?.price === z.price && analysis?.htfSRBlockingZone?.tf === '1W';
      add(z.price, `WKLY ${z.type === 'SUPPORT' ? 'SUP' : 'RES'}${isBlocking ? ' ⛔' : ''}`, isBlocking ? '#EF4444' : '#A78BFA', 0, 2);
    });
    (analysis?.srPrevious || []).forEach(z => {
      const isBlocking = legit && analysis?.htfSRBlockingZone?.price === z.price && analysis?.htfSRBlockingZone?.tf === z.tf;
      add(z.price, `${z.tf} ${z.type === 'SUPPORT' ? 'SUP' : 'RES'}${isBlocking ? ' ⛔' : ''}`, isBlocking ? '#EF4444' : '#C6A664', 0, isBlocking ? 2 : 1);
    });
  }, [analysis?.entry, analysis?.sl, analysis?.tp1, analysis?.tp2, analysis?.invalidation, analysis?.orderBlocks, analysis?.fvgs, analysis?.srZones, analysis?.srDaily, analysis?.srWeekly, analysis?.srPrevious, analysis?.srConfluence, analysis?.htfSRBlocked, analysis?.status, labelTF]);

  useEffect(() => {
    if (!seriesRef.current) return;
    const c = analysis?.lastCandle || analysis?.candles?.[analysis.candles.length - 1];
    if (!c) return;
    try { seriesRef.current.update({ time: toSeconds(c.time), open: c.open, high: c.high, low: c.low, close: c.close }); } catch {}
  }, [analysis?.lastCandle, analysis?.candles]);

  const isLoading = formatted.length === 0;
  const srConfluence = analysis?.srConfluence;
  const htfBlocked = analysis?.htfSRBlocked;

  // INTEGRATED FIX: Was one giant one-line return — WhatsApp dropped a </div> and ESLint saw adjacent JSX.
  // Now: ONE outer <div>, everything nested inside, one element per line.
  return (
    <div className="bg-[#0E1114] border border-[#1E2228] rounded-[10px] overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 border-b border-[#1E2228]">
        <div className="flex items-center gap-2">
          <span className="font-semibold text-[14px]">{symbol}</span>
          <span className="text-[12px] text-zinc-500">
            {analysis?.price ? fmt(symbol, analysis.price) : '—'} • {analysis?.status ?? 'Loading...'}
          </span>
          <span className="text-[11px] px-1.5 py-0.5 rounded bg-emerald-500/10 text-emerald-400 border border-emerald-500/20">LIVE</span>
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
          <span className="px-2 py-1 border border-[#23262D] rounded-md">OB</span>
          <span className="px-2 py-1 border border-[#23262D] rounded-md">FVG</span>
          <span className="px-2 py-1 border border-[#23262D] rounded-md">SR: ON</span>
        </div>
      </div>

      <div className="relative w-full h-[460px]">
        <div ref={containerRef} className="w-full h-[460px]" />
        {isLoading && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-[#0B0D10]/80 pointer-events-none">
            <div className="w-6 h-6 border-2 border-zinc-700 border-t-emerald-400 rounded-full animate-spin" />
            <span className="text-[12px] text-zinc-500">Loading {symbol} {tf} chart...</span>
          </div>
        )}
      </div>

      <div className="flex flex-wrap gap-4 px-4 py-2 text-[11px] text-zinc-500 border-t border-[#1E2228]">
        <span><i className="text-emerald-400">■</i> OB / TP</span>
        <span><i className="text-amber-400">■</i> Entry / FVG</span>
        <span><i className="text-rose-400">■</i> SL / Invalidation</span>
        <span><i className="text-blue-400">■</i> {labelTF} Support</span>
        <span><i className="text-pink-400">■</i> {labelTF} Resistance</span>
        <span><i className="text-orange-400">■</i> Daily SR</span>
        <span><i className="text-purple-400">■</i> Weekly SR</span>
        <span><i className="text-yellow-400">■</i> PDH / PDL / PWH / PWL</span>
        <span>★ = SR + OB Confluence</span>
      </div>
    </div>
  );
}