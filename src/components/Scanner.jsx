import { useEffect, useMemo, useState } from 'react';
import { RefreshCw, Search, Activity, Bot, Cpu } from 'lucide-react';
import { fetchScanner, connectLivePrices } from '../lib/api';

const fmt = (v, d=2) => v == null || !Number.isFinite(Number(v)) ? '—' : Number(v).toFixed(d);
const dec = s => ({BTCUSD:0,EURUSD:5,GBPUSD:5,USDJPY:3,ETHUSD:2}[s] ?? 2);
const getSystems = row => row?.systems || row?.systemResults && {engine:row.systemResults.ENGINE,gemini:row.systemResults.GEMINI} || {engine:row?.engineSignal || null,gemini:row?.signalOrigin === 'GEMINI' ? row : null};
function SystemCard({name, data, tone, symbol}) {
  const engine = name === 'SMC ENGINE';
  const status = String(data?.validatedStatus || data?.status || 'WAITING').toUpperCase();
  const side = String(data?.side || data?.direction || '—').toUpperCase();
  const score = data?.score20 ?? data?.score?.total;
  const color = engine ? 'violet' : 'amber';
  const lowScore = status === 'CONFIRMED' && Number(score ?? 0) < 15;
  const statusTone = status === 'CONFIRMED' ? 'text-emerald-700 bg-emerald-50' : status === 'UNAVAILABLE' || status === 'OFF' ? 'text-rose-700 bg-rose-50' : 'text-zinc-600 bg-zinc-100';
  return <div className={`rounded-xl border p-3 ${engine?'border-violet-200 bg-violet-50/30':'border-amber-200 bg-amber-50/30'}`}>
    <div className="flex items-center justify-between gap-2"><span className={`flex items-center gap-1.5 text-[10px] font-extrabold tracking-wider ${engine?'text-violet-700':'text-amber-800'}`}>{engine?<Cpu size={13}/>:<Bot size={13}/>} {name}</span><span className={`rounded-full px-2 py-1 text-[9px] font-extrabold ${statusTone}`}>{status}</span></div>
    {lowScore && <div className="mt-2 rounded-lg border border-amber-300 bg-amber-50 px-2 py-1.5 text-[9px] font-extrabold text-amber-800">⚠ LOW SCORE — {score}/20 (below 15). Review manually.</div>}
    <div className="mt-2 flex items-baseline justify-between"><span className={`text-sm font-extrabold ${side.includes('SELL')||side.includes('BEAR')?'text-rose-700':side.includes('BUY')||side.includes('BULL')?'text-emerald-700':'text-zinc-500'}`}>{side}</span><span className="text-[11px] font-bold text-zinc-500">{score == null ? '—' : `${score}/20`}</span></div>
    <div className="mt-2 grid grid-cols-3 gap-2 text-[10px]"><div><p className="text-zinc-400">Entry</p><b className="font-mono">{fmt(data?.entry,dec(symbol))}</b></div><div><p className="text-zinc-400">SL</p><b className="font-mono">{fmt(data?.sl,dec(symbol))}</b></div><div><p className="text-zinc-400">TP1</p><b className="font-mono">{fmt(data?.tp1,dec(symbol))}</b></div></div>
    <div className="mt-2 text-[10px] text-zinc-500">R:R {data?.rr == null ? '—' : `${fmt(data.rr,2)}R`}</div>
    {data?.activeZone && <p className="mt-2 text-[10px] text-zinc-500">Location: {data.activeZone.name||data.activeZone.type||'Mapped zone'} · {data.activeZone.status||data.reactionEvent?.status||'WATCHING'}</p>}
    {data?.reason && <p className="mt-2 text-[10px] leading-relaxed text-zinc-500 line-clamp-2">{data.reason}</p>}
    {data?.error && <p className="mt-2 text-[10px] text-rose-600 line-clamp-2">{data.error}</p>}
  </div>;
}
export default function Scanner({onSelect, selected}) {
  const [rows,setRows]=useState([]); const [loading,setLoading]=useState(true); const [error,setError]=useState(''); const [query,setQuery]=useState(''); const [updated,setUpdated]=useState(null);
  const load=async(force=false)=>{setLoading(true);try{const result=await fetchScanner(force);const data=Array.isArray(result)?result:result?.data||[];setRows(data);setError('');setUpdated(new Date());}catch(e){setError(e.message||'Scanner unavailable');}finally{setLoading(false);}};
  useEffect(()=>{load();const t=setInterval(()=>load(),60000);const stop=connectLivePrices(tick=>{if(tick?.type==='price'){setRows(prev=>prev.map(r=>r.symbol===tick.symbol?{...r,price:tick.price,livePrice:tick.price,currentPrice:tick.price}:r));return;}if(tick?.type==='alert'&&tick.symbol){const origin=String(tick.signalOrigin||'').toUpperCase();const key=origin==='ENGINE'?'engine':origin==='GEMINI'?'gemini':null;setRows(prev=>{const idx=prev.findIndex(r=>r.symbol===tick.symbol);const base=idx>=0?prev[idx]:{symbol:tick.symbol};const systems=key?{...(base.systems||{}),[key]:{...(base.systems?.[key]||{}),...tick,system:origin}}:base.systems;const nextRow={...base,...(systems?{systems}:{}),price:tick.livePrice??tick.price??base.price,livePrice:tick.livePrice??tick.price??base.livePrice};if(idx<0)return [...prev,nextRow];const next=[...prev];next[idx]=nextRow;return next;});}});return()=>{clearInterval(t);stop?.();};},[]);
  const filtered=useMemo(()=>rows.filter(r=>String(r.symbol||'').includes(query.toUpperCase())),[rows,query]);
  return <section className="rounded-2xl border border-[#EDE6D6] bg-white overflow-hidden shadow-sm">
    <div className="flex flex-wrap items-center gap-3 p-4 border-b border-[#F0EBE2]"><div className="flex items-center gap-2 font-bold"><Activity size={17}/> Independent System Scanner</div><span className="text-[10px] text-zinc-400">{updated?`Updated ${updated.toLocaleTimeString()}`:'Loading market data'}</span><button onClick={()=>load(true)} disabled={loading} className="ml-auto flex items-center gap-1.5 rounded-full border px-3 py-2 text-xs font-bold disabled:opacity-50"><RefreshCw size={13} className={loading?'animate-spin':''}/> Refresh</button><div className="flex items-center gap-2 rounded-full bg-[#FBF9F6] px-3 py-2"><Search size={13} className="text-zinc-400"/><input value={query} onChange={e=>setQuery(e.target.value)} placeholder="Search symbol" className="w-28 bg-transparent text-xs outline-none"/></div></div>
    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 p-4">{filtered.map(row=>{const systems=getSystems(row);return <article key={row.symbol} className="rounded-2xl border border-[#EEE8DC] p-3"><button onClick={()=>onSelect?.({symbol:row.symbol,price:row.price??row.livePrice??row.currentPrice??0})} className="mb-3 flex w-full items-center justify-between text-left"><span className="font-extrabold tracking-wide">{row.symbol}</span><span className="font-mono text-xs text-zinc-500">{fmt(row.price??row.livePrice??row.currentPrice,dec(row.symbol))}</span></button><div className="grid grid-cols-1 md:grid-cols-2 gap-2"><SystemCard name="SMC ENGINE" data={systems.engine} symbol={row.symbol}/><SystemCard name="GEMINI" data={systems.gemini} symbol={row.symbol}/></div></article>;})}</div>
    {!filtered.length&&<div className="p-10 text-center text-sm text-zinc-500">{loading?'Loading independent analyses…':'No scanner results match this search.'}</div>}{error&&<p className="px-4 pb-4 text-xs text-rose-600">{error}</p>}
  </section>;
}
