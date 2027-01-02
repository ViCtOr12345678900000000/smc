import { useEffect, useMemo, useRef, useState } from 'react';
import { RefreshCw, Search, Activity, Bot, Cpu, Clock3, FlaskConical, BadgeCheck, Eye } from 'lucide-react';
import { fetchScanner, connectLivePrices, createHistoryTrade } from '../lib/api';
import { selectSystemScore } from '../lib/scoreSelection';

const fmt = (v, d=2) => v == null || !Number.isFinite(Number(v)) ? '—' : Number(v).toFixed(d);
const dec = s => ({BTCUSD:0,EURUSD:5,GBPUSD:5,USDJPY:3,ETHUSD:2}[s] ?? 2);
const getSystems = row => row?.systems || (row?.systemResults && {engine:row.systemResults.ENGINE,gemini:row.systemResults.GEMINI}) || {engine:row?.engineSignal || null,gemini:row?.signalOrigin === 'GEMINI' ? row : null};
const statusOf = data => String(data?.validatedStatus || data?.status || 'WAITING').toUpperCase();
const sectionFor = status => status === 'CONFIRMED' ? 'CONFIRMED' : status === 'TESTING' ? 'TESTING' : status === 'WATCHING' ? 'WATCHING' : 'WAITING';
function SystemCard({name, data, symbol}) {
  const engine = name === 'SMC ENGINE';
  const [takeState, setTakeState] = useState('idle'); // idle | saving | taken | error
  const [takeError, setTakeError] = useState('');
  const status = statusOf(data);
  const side = String(data?.side || data?.direction || '—').toUpperCase();
  const score = selectSystemScore(data, engine ? 'ENGINE' : 'GEMINI');
  const lowScore = status === 'CONFIRMED' && Number(score ?? 0) < 15;
  // TS shows only on a Gemini card in the Testing section that already has an entry, stop and TP1.
  const canTake = !engine && status === 'TESTING' && ['BUY', 'SELL'].includes(side) && [data?.entry, data?.sl, data?.tp1].every(v => Number.isFinite(Number(v)) && Number(v) > 0);
  const takeSetup = async () => {
    setTakeState('saving'); setTakeError('');
    const entry = Number(data.entry), sl = Number(data.sl), tp1 = Number(data.tp1);
    const tp2 = Number(data?.tp2) > 0 ? Number(data.tp2) : null;
    const now = new Date().toISOString();
    const trade = { id: `TS-${symbol}-${Date.now()}`, symbol, side, direction: side, system: 'GEMINI', signalOrigin: 'MANUAL', source: 'taken-from-scanner', entry, sl, tp1, tp2, rr: data?.rr ?? null, status: 'CONFIRMED', validatedStatus: 'CONFIRMED', timestamp: now, createdAt: now, reason: data?.reason || data?.aiExplanation || '', note: data?.reason || data?.aiExplanation || '', score20: Number.isFinite(Number(score)) ? Number(score) : null, counterTrend: data?.counterTrendApproved === true, chochLevel: data?.chochLevel ?? null, trendMode: data?.trendMode || null };
    try { await createHistoryTrade(trade); setTakeState('taken'); }
    catch (e) { setTakeState('error'); setTakeError(e?.message || 'Could not save this setup.'); }
  };
  const statusTone = status === 'CONFIRMED' ? 'text-[var(--smc-accent-text)] bg-[var(--smc-subtle)]' : status === 'TESTING' ? 'text-amber-800 bg-[var(--smc-subtle)]' : status === 'WATCHING' ? 'text-[var(--smc-accent-text)] bg-[var(--smc-subtle)] border border-sky-200' : ['UNAVAILABLE','OFF'].includes(status) ? 'text-rose-700 bg-[var(--smc-subtle)]' : 'text-zinc-600 bg-[var(--smc-subtle)]';
  return <div className={`rounded-xl border p-3 ${engine?'border-violet-200 bg-[var(--smc-subtle)]/30':'border-amber-200 bg-[var(--smc-subtle)]/30'}`}>
    <div className="flex items-center justify-between gap-2"><span className={`flex items-center gap-1.5 text-[10px] font-extrabold tracking-wider ${engine?'text-violet-700':'text-amber-800'}`}>{engine?<Cpu size={13}/>:<Bot size={13}/>} {name}</span><span className={`rounded-full px-2 py-1 text-[9px] font-extrabold ${statusTone}`}>{status}</span></div>
    {lowScore && <div className="mt-2 rounded-lg border border-amber-300 bg-[var(--smc-subtle)] px-2 py-1.5 text-[9px] font-extrabold text-amber-800">⚠ LOW SCORE — {score}/20 (below 15). Review manually.</div>}
    <div className="mt-2 flex items-baseline justify-between"><span className={`text-sm font-extrabold ${side.includes('SELL')||side.includes('BEAR')?'text-rose-700':side.includes('BUY')||side.includes('BULL')?'text-[var(--smc-accent-text)]':'text-zinc-500'}`}>{side}</span><span className="text-[11px] font-bold text-zinc-500">{score == null ? '—' : `${score}/20`}</span></div>
    <div className="mt-2 grid grid-cols-3 gap-2 text-[10px]"><div><p className="text-zinc-400">Entry</p><b className="font-mono">{fmt(data?.entry,dec(symbol))}</b></div><div><p className="text-zinc-400">SL</p><b className="font-mono">{fmt(data?.sl,dec(symbol))}</b></div><div><p className="text-zinc-400">TP1</p><b className="font-mono">{fmt(data?.tp1,dec(symbol))}</b></div></div>
    <div className="mt-2 text-[10px] text-zinc-500">R:R {data?.rr == null ? '—' : `${fmt(data.rr,2)}R`}</div>
    {canTake && <button onClick={takeSetup} disabled={takeState === 'saving' || takeState === 'taken'} className="mt-2 w-full rounded-full bg-emerald-700 px-3 py-2 text-[11px] font-extrabold text-white disabled:opacity-50">{takeState === 'taken' ? 'Taken ✓' : takeState === 'saving' ? 'Saving…' : takeState === 'error' ? 'Retry TS' : 'TS'}</button>}
    {data?.activeZone && <p className="mt-2 text-[10px] text-zinc-500">Location: {data.activeZone.name||data.activeZone.type||'Mapped zone'} · {data.activeZone.status||data.reactionEvent?.status||'WATCHING'}</p>}
    {data?.reason && <p className="mt-2 text-[10px] leading-relaxed text-zinc-500 line-clamp-2">{data.reason}</p>}
    {takeState === 'error' && takeError && <p className="mt-2 text-[10px] text-rose-600 line-clamp-2">Not saved: {takeError}</p>}
    {data?.error && <p className="mt-2 text-[10px] text-rose-600 line-clamp-2">{data.error}</p>}
  </div>;
}
const tabs = [
  {id:'CONFIRMED',label:'Confirmed',icon:BadgeCheck,help:'Confirmed trade candidates from either independent system.'},
  {id:'TESTING',label:'Testing',icon:FlaskConical,help:'Setups being evaluated; not published as trades.'},
  {id:'WATCHING',label:'Watching',icon:Eye,help:'Unconfirmed ideas being watched, including counter-trend ideas when enabled. Not trades.'},
  {id:'WAITING',label:'Waiting',icon:Clock3,help:'No confirmation yet. Keep these under observation.'},
];
export default function Scanner({onSelect, selected}) {
  const [rows,setRows]=useState([]); const [loading,setLoading]=useState(true); const hasLoaded=useRef(false); const [error,setError]=useState(''); const [query,setQuery]=useState(''); const [updated,setUpdated]=useState(null); const [stale,setStale]=useState(false); const [refreshError,setRefreshError]=useState(''); const [activeTab,setActiveTab]=useState('CONFIRMED'); const requestRef=useRef(false);
  const load=async(force=false)=>{if(requestRef.current)return;requestRef.current=true;if(force||!hasLoaded.current)setLoading(true);try{const result=await fetchScanner(force);const data=Array.isArray(result)?result:result?.data||[];if(data.length||!hasLoaded.current)setRows(data);hasLoaded.current=true;setStale(!!result?.stale);setRefreshError(result?.refreshError||'');setError('');if(!result?.stale)setUpdated(result?.generatedAt?new Date(result.generatedAt):new Date());}catch(e){setError(e.message||'Scanner unavailable');setStale(true);}finally{requestRef.current=false;setLoading(false);}};
  useEffect(()=>{load();const t=setInterval(()=>load(),60000);const stop=connectLivePrices(tick=>{if(tick?.type==='price'){setRows(prev=>prev.map(r=>r.symbol===tick.symbol?{...r,price:tick.price,livePrice:tick.price,currentPrice:tick.price}:r));return;}if(tick?.type==='alert'&&tick.symbol){const origin=String(tick.signalOrigin||'').toUpperCase();const key=origin==='ENGINE'?'engine':origin==='GEMINI'?'gemini':null;setRows(prev=>{const idx=prev.findIndex(r=>r.symbol===tick.symbol);const base=idx>=0?prev[idx]:{symbol:tick.symbol};const systems=key?{...(base.systems||{}),[key]:{...(base.systems?.[key]||{}),...tick,system:origin}}:base.systems;const nextRow={...base,...(systems?{systems}:{}),price:tick.livePrice??tick.price??base.price,livePrice:tick.livePrice??tick.price??base.livePrice};if(idx<0)return [...prev,nextRow];const next=[...prev];next[idx]=nextRow;return next;});}});return()=>{clearInterval(t);stop?.();};},[]);
  const filtered=useMemo(()=>rows.filter(r=>String(r.symbol||'').toUpperCase().includes(query.toUpperCase())),[rows,query]);
  const grouped=useMemo(()=>{const result={CONFIRMED:[],TESTING:[],WATCHING:[],WAITING:[]};filtered.forEach(row=>{const systems=getSystems(row);const statuses=['engine','gemini'].map(k=>statusOf(systems[k]));const bucket=statuses.includes('CONFIRMED')?'CONFIRMED':statuses.includes('TESTING')?'TESTING':statuses.includes('WATCHING')?'WATCHING':'WAITING';result[bucket].push(row);});return result;},[filtered]);
  const active=grouped[activeTab]||[];
  return <section className="rounded-2xl border border-[var(--smc-border)] bg-[var(--smc-surface)] overflow-hidden shadow-sm">
    <div className="flex flex-wrap items-center gap-3 p-4 border-b border-[var(--smc-border)]"><div className="flex items-center gap-2 font-bold"><Activity size={17}/> Independent System Scanner</div><span className="text-[10px] text-zinc-400">{stale?'DATA STALE — refresh failed':updated?`Updated ${updated.toLocaleTimeString()}`:'Loading market data'}</span><button onClick={()=>load(true)} disabled={loading} className="ml-auto flex items-center gap-1.5 rounded-full border px-3 py-2 text-xs font-bold disabled:opacity-50"><RefreshCw size={13} className={loading?'animate-spin':''}/> Refresh</button><div className="flex items-center gap-2 rounded-full bg-[var(--smc-surface)] px-3 py-2"><Search size={13} className="text-zinc-400"/><input value={query} onChange={e=>setQuery(e.target.value)} placeholder="Search symbol" className="w-28 bg-transparent text-xs outline-none"/></div></div>
    <div className="grid grid-cols-4 gap-2 border-b border-[var(--smc-border)] p-3">{tabs.map(tab=>{const Icon=tab.icon;const count=grouped[tab.id].length;return <button key={tab.id} onClick={()=>setActiveTab(tab.id)} aria-pressed={activeTab===tab.id} className={`flex items-center justify-center gap-2 rounded-xl border px-2 py-3 text-xs font-extrabold transition ${activeTab===tab.id?'smc-btn-blue border-blue-600 bg-blue-600 text-white':'border-[var(--smc-border)] bg-[var(--smc-surface)] text-zinc-600 hover:bg-[var(--smc-surface)]'}`}><Icon size={14}/><span>{tab.label}</span><span className={`rounded-full px-1.5 py-0.5 text-[10px] ${activeTab===tab.id?'bg-[var(--smc-surface)]':'bg-[var(--smc-surface)]'}`}>{count}</span></button>;})}</div>
    <div className="px-4 pt-3 text-[10px] text-zinc-400">{tabs.find(t=>t.id===activeTab)?.help} Engine and Gemini are displayed independently; a signal in one system does not confirm the other.</div>
    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 p-4">{active.map(row=>{const systems=getSystems(row);return <article key={row.symbol} className="rounded-2xl border border-[var(--smc-border)] p-3"><button onClick={()=>onSelect?.({symbol:row.symbol,price:row.price??row.livePrice??row.currentPrice??0})} className="mb-3 flex w-full items-center justify-between text-left"><span className="font-extrabold tracking-wide">{row.symbol}</span><span className="font-mono text-xs text-zinc-500">{fmt(row.price??row.livePrice??row.currentPrice,dec(row.symbol))}</span></button><div className="grid grid-cols-1 md:grid-cols-2 gap-2"><SystemCard name="SMC ENGINE" data={systems.engine||{status:'WAITING',reason:'No Engine candidate currently.'}} symbol={row.symbol}/><SystemCard name="GEMINI" data={systems.gemini||{status:'WAITING',reason:'No Gemini candidate currently.'}} symbol={row.symbol}/></div></article>;})}</div>
    {!active.length&&<div className="p-10 text-center text-sm text-zinc-500">{loading?'Loading independent analyses…':`No ${activeTab.toLowerCase()} scanner results match this search.`}</div>}{(error||refreshError)&&<p className="px-4 pb-4 text-xs text-rose-600">{error||`Refresh failed: ${refreshError}. Showing last successful scan; do not treat it as a fresh confirmation.`}</p>}{stale&&<p className="px-4 pb-3 text-xs font-bold text-rose-700">Cached results only. New trading confirmations require a successful fresh analysis.</p>}
  </section>;
}
