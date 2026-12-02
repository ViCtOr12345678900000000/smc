import { useEffect, useRef } from 'react';
import { createChart, ColorType } from 'lightweight-charts';
export default function ChartPanel({ symbol='XAUUSD', tf='15m', analysis }){
  const containerRef=useRef(null); const chartRef=useRef(null); const seriesRef=useRef(null); const priceLinesRef=useRef([]);
  useEffect(()=>{
    if(!containerRef.current) return;
    const chart=createChart(containerRef.current,{ layout:{ background:{type:ColorType.Solid,color:'#0B0D10'}, textColor:'#9CA3AF', fontFamily:'Inter, system-ui' }, grid:{ vertLines:{color:'#16191E'}, horzLines:{color:'#16191E'} }, width: containerRef.current.clientWidth, height: 460, rightPriceScale:{ borderColor:'#23262D' }, timeScale:{ borderColor:'#23262D', timeVisible:true, secondsVisible:false } });
    const series=chart.addCandlestickSeries({ upColor:'#10B981', downColor:'#F43F5E', wickUpColor:'#10B981', wickDownColor:'#F43F5E', borderVisible:false });
    chartRef.current=chart; seriesRef.current=series;
    const onResize=()=>chart.applyOptions({ width: containerRef.current.clientWidth });
    window.addEventListener('resize',onResize);
    return ()=>{ window.removeEventListener('resize',onResize); chart.remove(); };
  },[]);
  useEffect(()=>{
    if(!seriesRef.current || !analysis?.candles) return;
    const formatted=analysis.candles.map(c=>({ time: Math.floor(c.time/1000), open:c.open, high:c.high, low:c.low, close:c.close }));
    const dedup=[...new Map(formatted.map(c=>[c.time,c])).values()].sort((a,b)=>a.time-b.time);
    seriesRef.current.setData(dedup);
    priceLinesRef.current.forEach(l=>{ try{ seriesRef.current.removePriceLine(l); }catch{} }); priceLinesRef.current=[];
    const add=(price,title,color)=>{ if(!price) return; const line=seriesRef.current.createPriceLine({ price, color, lineWidth:1, lineStyle:2, axisLabelVisible:true, title }); priceLinesRef.current.push(line); };
    if(analysis.entry) add(analysis.entry,'ENTRY','#F59E0B');
    if(analysis.sl) add(analysis.sl,'SL','#F43F5E');
    if(analysis.tp1) add(analysis.tp1,'TP1','#10B981');
    if(analysis.tp2) add(analysis.tp2,'TP2','#10B981');
    if(analysis.orderBlocks?.[0]){ add(analysis.orderBlocks[0].high,'OB HIGH','#10B981'); add(analysis.orderBlocks[0].low,'OB LOW','#10B981'); }
    if(analysis.fvgs?.[0]){ add(analysis.fvgs[0].top,'FVG TOP','#F59E0B'); add(analysis.fvgs[0].bottom,'FVG BOT','#F59E0B'); }
    if(analysis.invalidation) add(analysis.invalidation,'INVALIDATION','#F43F5E');
  },[analysis]);
  useEffect(()=>{ if(!seriesRef.current || !analysis?.lastCandle) return; const c=analysis.lastCandle; seriesRef.current.update({ time: Math.floor(c.time/1000), open:c.open, high:c.high, low:c.low, close:c.close }); },[analysis?.lastCandle]);
  return (
    <div className="bg-[#0E1114] border border-[#1E2228] rounded-[10px] overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 border-b border-[#1E2228]"><div className="flex items-center gap-2"><span className="font-semibold text-[14px]">{symbol}</span><span className="text-[12px] text-zinc-500">{analysis?.price?.toLocaleString() ?? '—'} • {analysis?.status ?? 'Loading...'}</span><span className="text-[11px] px-1.5 py-0.5 rounded bg-emerald-500/10 text-emerald-400 border border-emerald-500/20">LIVE</span></div><div className="flex gap-1.5 text-[12px] text-zinc-400"><span className="px-2 py-1 border border-[#23262D] rounded-md">OB</span><span className="px-2 py-1 border border-[#23262D] rounded-md">FVG</span><span className="px-2 py-1 border border-[#23262D] rounded-md">SMC Zones: ON</span></div></div>
      <div ref={containerRef} className="w-full h-[460px]" />
      <div className="flex flex-wrap gap-4 px-4 py-2 text-[11px] text-zinc-500 border-t border-[#1E2228]"><span><i className="text-emerald-400">■</i> OB / TP</span><span><i className="text-amber-400">■</i> Entry / FVG</span><span><i className="text-rose-400">■</i> SL / Invalidation</span><span>Source: Twelve Data / Binance • Engine + Gemini 3.5 Flash Lite</span></div>
    </div>
  );
}