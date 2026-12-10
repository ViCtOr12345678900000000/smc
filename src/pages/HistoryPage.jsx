import { useCallback, useEffect, useMemo, useState } from 'react';
import { fetchHistory, closeHistoryTrade, beHistoryTrade, cancelHistoryTrade, deleteHistoryTrade, cleanHistoryDuplicates } from '../lib/api';
import { CalendarDays, ChevronLeft, ChevronRight, RefreshCw, TrendingUp, TrendingDown, Minus, Trash2, CheckCircle2, ShieldCheck, XCircle, ListFilter } from 'lucide-react';

const MAX_MONTH = new Date(2030, 11, 1);
const RESULT = t => String(t.result || t.status || '').toUpperCase();
const CLOSED = new Set(['WIN','LOSS','BE']);
const dateOf = t => t.closedAt || t.closed_at || t.closeTime || t.close_time || t.resultAt || t.result_at || (CLOSED.has(RESULT(t)) ? (t.updatedAt || t.updated_at) : null) || t.timestamp || t.createdAt || t.created_at;
const dayKey = d => `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
const moneyR = n => `${n > 0 ? '+' : ''}${Number(n || 0).toFixed(2)}R`;
const pnlOf = t => { const raw = t.pnlR ?? t.pnl_r ?? t.realizedR ?? t.realized_r; if (raw == null || raw === '') return null; const n = Number(raw); return Number.isFinite(n) ? n : null; };
const fmt = (v, n=2) => Number.isFinite(Number(v)) ? Number(v).toFixed(n) : '—';

export default function HistoryPage() {
  const now = new Date();
  const [month, setMonth] = useState(new Date(now.getFullYear(), now.getMonth(), 1));
  const [selectedDay, setSelectedDay] = useState(dayKey(now));
  const [trades, setTrades] = useState([]);
  const [stats, setStats] = useState({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const [filter, setFilter] = useState('ALL');

  const load = useCallback(async () => {
    setLoading(true); setError('');
    try {
      const res = await fetchHistory();
      const rows = Array.isArray(res) ? res : (res?.trades || res?.data || []);
      setTrades(rows); setStats(res?.stats || {});
    } catch (e) { setError(e.message || 'Could not load trading history.'); }
    finally { setLoading(false); }
  }, []);
  useEffect(() => {
    load();
    const timer = setInterval(load, 15000);
    const refreshOnFocus = () => { if (document.visibilityState === 'visible') load(); };
    window.addEventListener('focus', refreshOnFocus);
    document.addEventListener('visibilitychange', refreshOnFocus);
    return () => { clearInterval(timer); window.removeEventListener('focus', refreshOnFocus); document.removeEventListener('visibilitychange', refreshOnFocus); };
  }, [load]);

  const closedTrades = useMemo(() => trades.filter(t => CLOSED.has(RESULT(t))), [trades]);
  // Confirmed signals remain OPEN in the ledger until the user records an actual exit.
  // Keep them visible here instead of silently filtering them out of the journal.
  const activeTrades = useMemo(() => trades.filter(t => !CLOSED.has(RESULT(t)) && (String(t.validatedStatus || t.status || '').toUpperCase() === 'CONFIRMED' || t.entry != null)).sort((a,b) => new Date(dateOf(b) || 0) - new Date(dateOf(a) || 0)), [trades]);
  const byDay = useMemo(() => {
    const map = new Map();
    for (const trade of closedTrades) {
      const raw = dateOf(trade); if (!raw) continue;
      const date = new Date(raw); if (Number.isNaN(date.getTime())) continue;
      const key = dayKey(date); const item = map.get(key) || { trades: [], gains: 0, lossesR: 0, net: 0, wins: 0, losses: 0, be: 0 };
      const result = RESULT(trade);
      const rawR = pnlOf(trade);
      // Legacy closed rows may lack pnlR. Keep them visible and use a conservative
      // outcome fallback rather than silently turning every missing value into 0R.
      const realizedR = rawR != null ? rawR : result === 'WIN' ? Math.abs(Number(trade.rr ?? trade.rrAchieved) || 0) : result === 'LOSS' ? -1 : 0;
      item.trades.push(trade);
      // Signed realized R is authoritative for calendar colour and daily W/L.
      // This prevents stale/mismatched result labels from keeping a losing day green.
      if (realizedR > 0) { item.wins++; item.gains += realizedR; }
      else if (realizedR < 0) { item.losses++; item.lossesR += Math.abs(realizedR); }
      else { item.be++; }
      item.net = item.gains - item.lossesR;
      map.set(key, item);
    }
    return map;
  }, [closedTrades]);

  const monthDays = useMemo(() => {
    const first = new Date(month.getFullYear(), month.getMonth(), 1);
    const start = new Date(first); start.setDate(1 - first.getDay());
    return Array.from({ length: 42 }, (_, i) => { const d = new Date(start); d.setDate(start.getDate()+i); return d; });
  }, [month]);
  const selected = byDay.get(selectedDay);
  const todayResult = byDay.get(dayKey(now)) || { net: 0, wins: 0, losses: 0, be: 0, trades: [] };
  const dayTone = item => !item ? 'none' : item.lossesR > item.gains ? 'red' : item.gains > item.lossesR ? 'green' : 'flat';
  const selectedTrades = (selected?.trades || []).filter(t => filter === 'ALL' || RESULT(t) === filter).sort((a,b)=>new Date(dateOf(b)||0)-new Date(dateOf(a)||0));
  const monthSummary = useMemo(() => {
    let green=0, red=0, neutral=0, net=0, count=0;
    for (const [key, item] of byDay) if (key.startsWith(`${month.getFullYear()}-${String(month.getMonth()+1).padStart(2,'0')}-`)) { count++; net += item.net; if(item.lossesR>item.gains)red++; else if(item.gains>item.lossesR)green++; else neutral++; }
    return {green,red,neutral,net,count};
  }, [byDay, month]);
  const moveMonth = delta => setMonth(current => { const next = new Date(current.getFullYear(), current.getMonth()+delta, 1); if(next > MAX_MONTH) return MAX_MONTH; if(next < new Date(2000,0,1)) return new Date(2000,0,1); return next; });
  const act = async (id, fn) => { setBusy(id); setError(''); try { await fn(); await load(); } catch(e) { setError(e.message || 'Action failed.'); } finally { setBusy(''); } };
  const close = (t) => {
    const exitRaw = window.prompt(`Actual exit price for ${t.symbol} (entry ${t.entry})`);
    if (exitRaw == null) return;
    const exitPrice = Number(exitRaw);
    const originalStop = t.initialSl ?? t.originalSL ?? t.sl;
    const risk = Math.abs(Number(t.entry) - Number(originalStop));
    if (!Number.isFinite(exitPrice) || exitPrice <= 0 || !Number.isFinite(risk) || risk <= 0) { setError('Enter a valid exit price. This setup needs its original structural stop-loss to calculate realized R. If it was moved to breakeven before the original stop was saved, record the exit in Trade Tracker using the original risk.'); return; }
    const direction = String(t.side || t.direction || '').toUpperCase();
    const isSell = direction.includes('SELL') || direction.includes('SHORT') || direction.includes('BEAR');
    const signedR = (isSell ? Number(t.entry) - exitPrice : exitPrice - Number(t.entry)) / risk;
    const partials = Array.isArray(t.partials) ? t.partials : [];
    const closedPct = partials.reduce((sum, part) => sum + Number(part.percentClosed || 0), 0);
    const remaining = Math.max(0, 100 - closedPct);
    if (!remaining) { setError('All position size has already been closed in partial exits.'); return; }
    const pnlR = Number(signedR.toFixed(4));
    return act(t.id, () => closeHistoryTrade(t.id, { exitPrice, pnlR }));
  };

  return <main className="space-y-5">
    <section className="overflow-hidden rounded-[26px] border border-[#EDE6D6] bg-white shadow-sm">
      <div className="bg-gradient-to-br from-[#101827] via-[#18283a] to-[#263c4c] p-5 text-white sm:p-7">
        <div className="flex flex-wrap items-start justify-between gap-4"><div><p className="flex items-center gap-2 text-[10px] font-bold uppercase tracking-[.22em] text-cyan-300"><CalendarDays size={14}/> Performance journal</p><h1 className="mt-2 text-2xl font-black tracking-tight sm:text-3xl">Trading Calendar</h1><p className="mt-1 max-w-xl text-xs text-slate-300">Confirmed setups and every closed trading day, with the realized result and trade details.</p></div><button onClick={load} disabled={loading} className="flex items-center gap-2 rounded-xl border border-white/20 bg-white/10 px-3 py-2 text-xs font-bold"><RefreshCw size={14} className={loading?'animate-spin':''}/> Refresh</button></div>
        <div className="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-5"><div className="rounded-2xl border border-white/10 bg-white/[.07] p-3"><p className="text-[10px] text-slate-300">Closed setups</p><b className="mt-1 block text-2xl">{stats.closed ?? closedTrades.length}</b></div><div className="rounded-2xl border border-white/10 bg-white/[.07] p-3"><p className="text-[10px] text-slate-300">Active setups</p><b className="mt-1 block text-2xl text-amber-200">{activeTrades.length}</b></div><div className="rounded-2xl border border-white/10 bg-white/[.07] p-3"><p className="text-[10px] text-slate-300">Win rate</p><b className="mt-1 block text-2xl">{stats.winRate ?? '—'}{stats.winRate != null?'%':''}</b></div><div className="rounded-2xl border border-white/10 bg-white/[.07] p-3"><p className="text-[10px] text-slate-300">Today's net</p><b className={`mt-1 block text-2xl ${(todayResult.net||0)>=0?'text-emerald-300':'text-rose-300'}`}>{todayResult.trades.length ? moneyR(todayResult.net||0) : '—'}</b><span className="mt-1 block text-[9px] text-slate-400">{todayResult.wins}W · {todayResult.losses}L · {todayResult.be} BE</span></div><div className="rounded-2xl border border-white/10 bg-white/[.07] p-3"><p className="text-[10px] text-slate-300">Green / Red days</p><b className="mt-1 block text-2xl"><span className="text-emerald-300">{[...byDay.values()].filter(x=>x.net>0).length}</span><span className="text-slate-400"> / </span><span className="text-rose-300">{[...byDay.values()].filter(x=>x.net<0).length}</span></b></div></div>
      </div>
      <section className="border-b border-[#EEE8DC] bg-[#FCFBF8] p-4 sm:p-6">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div><p className="text-[10px] font-bold uppercase tracking-[.16em] text-[#92752F]">Confirmed signal ledger</p><h2 className="mt-1 text-lg font-black text-[#1A1815]">Active setups <span className="ml-1 rounded-full bg-amber-100 px-2 py-0.5 text-xs text-amber-800">{activeTrades.length}</span></h2><p className="mt-1 text-[11px] text-zinc-500">Confirmed Engine and Gemini setups stay here until you record an exit or cancel them.</p></div>
          <span className="text-[10px] text-zinc-400">Synced from trade history</span>
        </div>
        {activeTrades.length ? <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">{activeTrades.map((t,i) => { const origin=String(t.signalOrigin || t.system || 'UNKNOWN').toUpperCase(); const direction=String(t.side || t.direction || '').toUpperCase(); const status=String(t.status || t.validatedStatus || 'CONFIRMED').toUpperCase(); return <article key={t.id || i} className="min-w-0 rounded-2xl border border-[#E8E0D3] bg-white p-4 shadow-sm">
          <div className="flex items-start justify-between gap-2"><div><div className="flex flex-wrap items-center gap-2"><b className="text-sm text-zinc-900">{t.symbol}</b><span className={`rounded-full px-2 py-1 text-[9px] font-black ${origin==='ENGINE'?'bg-violet-50 text-violet-700':origin==='GEMINI'?'bg-amber-50 text-amber-800':'bg-zinc-100 text-zinc-600'}`}>{origin}</span></div><p className={`mt-1 text-[10px] font-bold ${direction.includes('SELL') || direction.includes('BEAR') || direction.includes('SHORT')?'text-rose-700':'text-emerald-700'}`}>{direction || '—'} · {t.tf || t.entryTf || '—'}</p></div><span className="rounded-full bg-emerald-50 px-2 py-1 text-[9px] font-black text-emerald-700">{status}</span></div>
          <div className="mt-3 grid grid-cols-3 gap-2 text-[10px]"><div><p className="text-zinc-400">Entry</p><b className="font-mono">{fmt(t.entry)}</b></div><div><p className="text-zinc-400">Stop loss</p><b className="font-mono">{fmt(t.sl)}</b></div><div><p className="text-zinc-400">Target 1</p><b className="font-mono">{fmt(t.tp1)}</b></div></div>
          <div className="mt-3 flex flex-wrap gap-2 border-t border-zinc-100 pt-3"><button disabled={busy===t.id} onClick={()=>close(t)} className="rounded-lg bg-emerald-700 px-3 py-2 text-[10px] font-bold text-white disabled:opacity-50">Record exit</button><button disabled={busy===t.id} onClick={()=>act(t.id,()=>beHistoryTrade(t.id,t))} className="rounded-lg bg-sky-50 px-3 py-2 text-[10px] font-bold text-sky-700 disabled:opacity-50">Move SL to BE</button><button disabled={busy===t.id} onClick={()=>{if(confirm(`Cancel ${t.symbol} ${direction} setup?`))act(t.id,()=>cancelHistoryTrade(t.id));}} className="rounded-lg bg-zinc-100 px-3 py-2 text-[10px] font-bold text-zinc-600 disabled:opacity-50">Cancel</button><button disabled={busy===t.id} onClick={()=>{if(confirm('Delete this setup permanently?'))act(t.id,()=>deleteHistoryTrade(t.id));}} className="ml-auto rounded-lg px-2 py-2 text-rose-500 disabled:opacity-50" aria-label={`Delete ${t.symbol} setup`}><Trash2 size={14}/></button></div>
        </article>;})}</div> : <div className="rounded-xl border border-dashed border-zinc-300 bg-white p-6 text-center"><ShieldCheck className="mx-auto text-zinc-300" size={24}/><p className="mt-2 text-xs font-bold text-zinc-600">No active confirmed setups</p><p className="mt-1 text-[10px] text-zinc-400">New confirmed Engine or Gemini signals will appear here automatically.</p></div>}
      </section>
      <div className="grid gap-5 p-4 sm:p-6 lg:grid-cols-[1.2fr_.8fr]">
        <div className="min-w-0">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3"><div><p className="text-[10px] font-bold uppercase tracking-[.16em] text-zinc-400">Your trading timeline</p><h2 className="mt-1 text-xl font-black text-[#1A1815]">{month.toLocaleDateString(undefined,{month:'long',year:'numeric'})}</h2></div><div className="flex items-center gap-2"><button aria-label="Previous month" onClick={()=>moveMonth(-1)} className="rounded-xl border border-zinc-200 p-2 hover:bg-zinc-50"><ChevronLeft size={17}/></button><button onClick={()=>setMonth(new Date(now.getFullYear(),now.getMonth(),1))} className="rounded-xl border border-zinc-200 px-3 py-2 text-xs font-bold">Today</button><button aria-label="Next month" disabled={month>=MAX_MONTH} onClick={()=>moveMonth(1)} className="rounded-xl border border-zinc-200 p-2 hover:bg-zinc-50 disabled:opacity-30"><ChevronRight size={17}/></button></div></div>
          <div className="smc-calendar-weekdays mb-2 grid grid-cols-7 text-center text-[10px] font-extrabold uppercase tracking-wider text-zinc-400">{['Sun','Mon','Tue','Wed','Thu','Fri','Sat'].map(d=><div key={d} className="py-2">{d}</div>)}</div>
          <div className="smc-calendar-grid grid grid-cols-7 gap-1.5 sm:gap-2">{monthDays.map((d,i)=>{const key=dayKey(d), item=byDay.get(key), inMonth=d.getMonth()===month.getMonth(), isSelected=key===selectedDay, tone=dayTone(item)==='green'?'day-green':dayTone(item)==='red'?'day-red':'day-neutral'; return <button key={key} onClick={()=>setSelectedDay(key)} className={`relative flex min-h-[66px] flex-col items-center justify-start rounded-xl border p-1.5 transition sm:min-h-[82px] sm:rounded-2xl sm:p-2 ${!inMonth?'opacity-35':''} ${isSelected?'border-[#B58B21] bg-[#FBF6E7] ring-2 ring-[#D8B64A]/30':item? tone==='day-green'?'border-emerald-200 bg-emerald-50/80 hover:bg-emerald-100':tone==='day-red'?'border-rose-200 bg-rose-50/80 hover:bg-rose-100':'border-zinc-200 bg-zinc-50':'border-[#F0ECE5] bg-white hover:bg-zinc-50'}`}><span className={`text-xs font-bold ${isSelected?'text-[#8A6814]':'text-zinc-700'}`}>{d.getDate()}</span>{item&&<><span className={`mt-1 text-[9px] font-black sm:text-[11px] ${dayTone(item)==='green'?'text-emerald-700':dayTone(item)==='red'?'text-rose-700':'text-zinc-500'}`}>{moneyR(item.net)}</span><span className="mt-auto text-[8px] text-zinc-400">{item.trades.length} setup{item.trades.length===1?'':'s'}</span></>}{!item&&inMonth&&d<=now&&<span className="mt-auto text-[8px] text-zinc-300">—</span>}</button>;})}</div>
          <div className="mt-4 flex flex-wrap gap-3 text-[10px] font-semibold text-zinc-500"><span className="flex items-center gap-1.5"><i className="h-2.5 w-2.5 rounded-full bg-emerald-500"/> Green day</span><span className="flex items-center gap-1.5"><i className="h-2.5 w-2.5 rounded-full bg-rose-500"/> Red day</span><span className="flex items-center gap-1.5"><i className="h-2.5 w-2.5 rounded-full bg-zinc-300"/> Break-even</span></div>
          <div className="mt-5 grid grid-cols-4 gap-2"><div className="rounded-xl bg-[#F8F6F1] p-2.5"><p className="text-[9px] text-zinc-500">Active days</p><b className="text-lg">{monthSummary.count}</b></div><div className="rounded-xl bg-emerald-50 p-2.5"><p className="text-[9px] text-emerald-700">Green</p><b className="text-lg text-emerald-800">{monthSummary.green}</b></div><div className="rounded-xl bg-rose-50 p-2.5"><p className="text-[9px] text-rose-700">Red</p><b className="text-lg text-rose-800">{monthSummary.red}</b></div><div className="rounded-xl bg-[#F8F6F1] p-2.5"><p className="text-[9px] text-zinc-500">Month net</p><b className={`text-lg ${monthSummary.net>=0?'text-emerald-700':'text-rose-700'}`}>{moneyR(monthSummary.net)}</b></div></div>
        </div>
        <aside className="min-w-0 rounded-2xl border border-[#EEE8DC] bg-[#FCFBF8] p-4 sm:p-5"><div className="flex flex-wrap items-start justify-between gap-2"><div><p className="text-[10px] font-bold uppercase tracking-[.15em] text-zinc-400">Selected trading day</p><h3 className="mt-1 text-lg font-black text-zinc-900">{new Date(`${selectedDay}T12:00:00`).toLocaleDateString(undefined,{weekday:'long',day:'numeric',month:'long',year:'numeric'})}</h3></div><span className={`rounded-full px-2.5 py-1 text-[9px] font-black ${dayTone(selected)==='green'?'bg-emerald-100 text-emerald-800':dayTone(selected)==='red'?'bg-rose-100 text-rose-800':'bg-zinc-100 text-zinc-600'}`}>{dayTone(selected)==='green'?'GREEN DAY':dayTone(selected)==='red'?'RED DAY':selected?'FLAT DAY':'NO CLOSED SETUPS'}</span></div>
          <div className="mt-4 rounded-xl bg-white p-3"><p className="text-[10px] text-zinc-500">Daily net result</p><p className={`mt-1 text-3xl font-black ${dayTone(selected)==='green'?'text-emerald-700':dayTone(selected)==='red'?'text-rose-700':'text-zinc-700'}`}>{moneyR(selected?.net||0)}</p><p className="mt-1 text-[10px] text-zinc-400">{selected?.trades.length||0} closed setup(s) · +{(selected?.gains||0).toFixed(2)}R gains · −{(selected?.lossesR||0).toFixed(2)}R losses · {selected?.be||0} BE</p></div>
          <div className="mt-4 flex flex-wrap items-center justify-between gap-2"><h4 className="text-sm font-extrabold">Day's setups</h4><select value={filter} onChange={e=>setFilter(e.target.value)} className="rounded-lg border border-zinc-200 bg-white px-2 py-1.5 text-[10px] font-bold"><option value="ALL">All results</option><option value="WIN">Wins</option><option value="LOSS">Losses</option><option value="BE">Break-even</option></select></div>
          <div className="mt-3 max-h-[440px] space-y-2 overflow-y-auto">{selectedTrades.map((t,i)=>{const realized=pnlOf(t); const result=realized==null?RESULT(t):realized>0?'WIN':realized<0?'LOSS':'BE'; const good=result==='WIN', bad=result==='LOSS'; return <article key={t.id||i} className="rounded-xl border border-zinc-200 bg-white p-3"><div className="flex items-center justify-between gap-2"><div><b className="text-sm">{t.symbol}</b><span className="ml-2 text-[9px] font-bold text-zinc-400">{String(t.side||t.direction||'').toUpperCase()}</span></div><span className={`rounded-full px-2 py-1 text-[9px] font-black ${good?'bg-emerald-50 text-emerald-700':bad?'bg-rose-50 text-rose-700':'bg-zinc-100 text-zinc-600'}`}>{result}</span></div><div className="mt-2 grid grid-cols-3 gap-2 text-[10px]"><div><p className="text-zinc-400">Entry</p><b className="font-mono">{fmt(t.entry)}</b></div><div><p className="text-zinc-400">Exit</p><b className="font-mono">{fmt(t.exitPrice)}</b></div><div><p className="text-zinc-400">Result</p><b className={good?'text-emerald-700':bad?'text-rose-700':''}>{moneyR(pnlOf(t) ?? (result==='LOSS' ? -1 : result==='WIN' ? Math.abs(Number(t.rr)||0) : 0))}</b></div></div><div className="mt-2 flex flex-wrap justify-end gap-2 border-t border-zinc-100 pt-2"><button disabled={busy===t.id} onClick={()=>{if(confirm('Delete this closed record permanently?'))act(t.id,()=>deleteHistoryTrade(t.id));}} className="text-[10px] font-bold text-rose-500"><Trash2 size={12}/></button></div></article>;})}{!selectedTrades.length&&<div className="rounded-xl border border-dashed border-zinc-300 p-6 text-center"><CalendarDays className="mx-auto text-zinc-300" size={24}/><p className="mt-2 text-xs font-bold text-zinc-500">No setups for this day</p><p className="mt-1 text-[10px] text-zinc-400">Choose another marked date to inspect its trade history.</p></div>}</div>
          <div className="mt-4 flex flex-wrap justify-between gap-2 border-t border-zinc-200 pt-3"><button onClick={async()=>{if(confirm('Remove duplicate history records?')){try{const r=await cleanHistoryDuplicates();alert(`Removed ${r.removed??0} duplicates`);load();}catch(e){setError(e.message);}}}} className="text-[10px] font-bold text-zinc-500">Clean duplicates</button><span className="text-[9px] text-zinc-400">Calendar available through 31 Dec 2030</span></div>
        </aside>
      </div>
    </section>
    {error&&<div className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-700">{error}</div>}
    {loading&&<p className="text-center text-[10px] text-zinc-400">Syncing trading journal…</p>}
  </main>;
}
