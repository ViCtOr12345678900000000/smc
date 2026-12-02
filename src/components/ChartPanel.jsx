import { useEffect, useRef, useMemo } from 'react';
import { createChart, ColorType } from 'lightweight-charts';

export default function ChartPanel({ symbol = 'XAUUSD', tf = '15m', analysis }) {
  const containerRef = useRef(null);
  const chartRef = useRef(null);
  const seriesRef = useRef(null);
  const priceLinesRef = useRef([]);
  const lastLevelsKey = useRef('');
  const lastCandleKey = useRef('');

  // 1. Create chart ONCE
  useEffect(() => {
    if (!containerRef.current) return;
    const chart = createChart(containerRef.current, {
      layout: { background: { type: ColorType.Solid, color: '#0B0D10' }, textColor: '#9CA3AF', fontFamily: 'Inter, system-ui' },
      grid: { vertLines: { color: '#16191E' }, horzLines: { color: '#16191E' } },
      width: containerRef.current.clientWidth,
      height: 460,
      rightPriceScale: { borderColor: '#23262D' },
      timeScale: { borderColor: '#23262D', timeVisible: true, secondsVisible: false },
    });
    const series = chart.addCandlestickSeries({ upColor: '#10B981', downColor: '#F43F5E', wickUpColor: '#10B981', wickDownColor: '#F43F5E', borderVisible: false });
    chartRef.current = chart;
    seriesRef.current = series;

    const ro = new ResizeObserver(() => {
      if (containerRef.current) chart.applyOptions({ width: containerRef.current.clientWidth });
    });
    ro.observe(containerRef.current);
    return () => { ro.disconnect(); chart.remove(); chartRef.current = null; seriesRef.current = null; };
  }, []);

  // 2. Format candles ONLY when candles array actually changes
  const formatted = useMemo(() => {
    if (!analysis?.candles?.length) return [];
    const mapped = analysis.candles.map(c => ({ time: Math.floor(c.time / 1000), open: c.open, high: c.high, low: c.low, close: c.close }));
    return [...new Map(mapped.map(c => [c.time, c])).values()].sort((a, b) => a.time - b.time);
  }, [analysis?.candles]);

  // 3. Set data ONLY when candle count or last candle changes - not on every price tick
  useEffect(() => {
    if (!seriesRef.current || formatted.length === 0) return;
    const key = `${formatted.length}-${formatted[formatted.length - 1]?.time}-${formatted[formatted.length - 1]?.close}`;
    if (key === lastCandleKey.current) return;
    lastCandleKey.current = key;
    seriesRef.current.setData(formatted);
  }, [formatted]);

  // 4. Price lines ONLY when levels change
  useEffect(() => {
    if (!seriesRef.current) return;
    const levelsKey = [analysis?.entry, analysis?.sl, analysis?.tp1, analysis?.tp2, analysis?.invalidation, analysis?.orderBlocks?.[0]?.high, analysis?.orderBlocks?.[0]?.low, analysis?.fvgs?.[0]?.top, analysis?.fvgs?.[0]?.bottom].join('|');
    if (levelsKey === lastLevelsKey.current) return;
    lastLevelsKey.current = levelsKey;

    priceLinesRef.current.forEach(l => { try { seriesRef.current.removePriceLine(l); } catch {} });
    priceLinesRef.current = [];
    const add = (price, title, color) => {
      if (!price) return;
      const line = seriesRef.current.createPriceLine({ price, color, lineWidth: 1, lineStyle: 2, axisLabelVisible: true, title });
      priceLinesRef.current.push(line);
    };
    if (analysis?.entry) add(analysis.entry, 'ENTRY', '#F59E0B');
    if (analysis?.sl) add(analysis.sl, 'SL', '#F43F5E');
    if (analysis?.tp1) add(analysis.tp1, 'TP1', '#10B981');
    if (analysis?.tp2) add(analysis.tp2, 'TP2', '#10B981');
    if (analysis?.orderBlocks?.[0]) { add(analysis.orderBlocks[0].high, 'OB HIGH', '#10B981'); add(analysis.orderBlocks[0].low, 'OB LOW', '#10B981'); }
    if (analysis?.fvgs?.[0]) { add(analysis.fvgs[0].top, 'FVG TOP', '#F59E0B'); add(analysis.fvgs[0].bottom, 'FVG BOT', '#F59E0B'); }
    if (analysis?.invalidation) add(analysis.invalidation, 'INVALIDATION', '#F43F5E');
  }, [analysis?.entry, analysis?.sl, analysis?.tp1, analysis?.tp2, analysis?.invalidation, analysis?.orderBlocks, analysis?.fvgs]);

  // 5. Live tick - update last candle only, never setData
  useEffect(() => {
    if (!seriesRef.current || !analysis?.lastCandle) return;
    const c = analysis.lastCandle;
    try {
      seriesRef.current.update({ time: Math.floor(c.time / 1000), open: c.open, high: c.high, low: c.low, close: c.close });
    } catch {}
  }, [analysis?.lastCandle]);

  const isLoading = !analysis?.candles?.length;

  return (
    <div className="bg-[#0E1114] border border-[#1E2228] rounded-[10px] overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 border-b border-[#1E2228]">
        <div className="flex items-center gap-2">
          <span className="font-semibold text-[14px]">{symbol}</span>
          <span className="text-[12px] text-zinc-500">{analysis?.price?.toLocaleString() ?? '—'} • {analysis?.status ?? 'Loading...'}</span>
          <span className="text-[11px] px-1.5 py-0.5 rounded bg-emerald-500/10 text-emerald-400 border border-emerald-500/20">LIVE</span>
        </div>
        <div className="flex gap-1.5 text-[12px] text-zinc-400"><span className="px-2 py-1 border border-[#23262D] rounded-md">OB</span><span className="px-2 py-1 border border-[#23262D] rounded-md">FVG</span><span className="px-2 py-1 border border-[#23262D] rounded-md">SMC Zones: ON</span></div>
      </div>
      <div className="relative w-full h-[460px]">
        <div ref={containerRef} className="w-full h-[460px]" />
        {isLoading && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-[#0B0D10]">
            <div className="w-6 h-6 border-2 border-zinc-700 border-t-emerald-400 rounded-full animate-spin" />
            <span className="text-[12px] text-zinc-500">Loading {symbol} {tf} chart...</span>
          </div>
        )}
      </div>
      <div className="flex flex-wrap gap-4 px-4 py-2 text-[11px] text-zinc-500 border-t border-[#1E2228]"><span><i className="text-emerald-400">■</i> OB / TP</span><span><i className="text-amber-400">■</i> Entry / FVG</span><span><i className="text-rose-400">■</i> SL / Invalidation</span><span>Source: Twelve Data / Binance • Engine + Gemini 3.5 Flash Lite</span></div>
    </div>
  );
}