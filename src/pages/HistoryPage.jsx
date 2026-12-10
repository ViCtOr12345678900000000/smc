import { useCallback, useEffect, useMemo, useState } from 'react';
import { fetchHistory, closeHistoryTrade, beHistoryTrade, cancelHistoryTrade, deleteHistoryTrade, cleanHistoryDuplicates } from '../lib/api';
import { CalendarDays, ChevronLeft, ChevronRight, RefreshCw, TrendingUp, TrendingDown, Minus, Trash2, CheckCircle2, ShieldCheck, XCircle, ListFilter } from 'lucide-react';

const MAX_MONTH = new Date(2030, 11, 1);
const RESULT = t => String(t.result || t.status || '').toUpperCase();
const CLOSED = new Set(['WIN','LOSS','BE']);
const dateOf = t => t.closedAt || t.closeTime || t.resultAt || (CLOSED.has(RESULT(t)) ? t.updatedAt : null) || t.timestamp || t.createdAt;
const dayKey = d => `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
const moneyR = n => `${n > 0 ? '+' : ''}${n.toFixed(2)}R`;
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
  useEffect(() => { load(); const timer = setInterval(load, 45000); return () => clearInterval(timer); }, [load]);

  const closedTrades = useMemo(() => trades.filter(t => CLOSED.has(RESULT(t))), [trades]);
  const byDay = useMemo(() => {
    const map = new Map();
    for (const trade of closedTrades) {
      const raw = dateOf(trade); if (!raw) continue;
      const date = new Date(raw); if (Number.isNaN(date.getTime())) continue;
      const key = dayKey(date); const item = map.get(key) || { trades: [], net: 0, wins: 0, losses: 0, be: 0 };
      const result = RESULT(trade); const r = Number(trade.pnlR);
      item.trades.push(trade); item.net += Number.isFinite(r) ? r : result === 'WIN' ? Number(trade.rr) || 0 : result === 'LOSS' ? -1 : 0;
      if (result === 'WIN') item.wins++; else if (result === 'LOSS') item.losses++; else item.be++;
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
  const selectedTrades = (selected?.trades || []).filter(t => filter === 'ALL' || RESULT(t) === filter).sort((a,b)=>new Date(dateOf(b)||0)-new Date(dateOf(a)||0));
  const monthSummary = useMemo(() => {
    let green=0, red=0, neutral=0, net=0, count=0;
    for (const [key, item] of byDay) if (key.startsWith(`${month.getFullYear()}-${String(month.getMonth()+1).padStart(2,'0')}-`)) { count++; net += item.net; if(item.net>0)green++; else if(item.net<0)red++; else neutral++; }
    return {green,red,neutral,net,count};
  }, [byDay, month]);
  const moveMonth = delta => setMonth(current => { const next = new Date(current.getFullYear(), current.getMonth()+delta, 1); if(next > MAX_MONTH) return MAX_MONTH; if(next < new Date(2000,0,1)) return new Date(2000,0,1); return next; });
  const act = async (id, fn) => { setBusy(id); setError(''); try { await fn(); await load(); } catch(e) { setError(e.message || 'Action failed.'); } finally { setBusy(''); } };
  const close = (t, result) => { const exitPrice = result === 'WIN' ? (t.tp1 ?? t.entry) : (t.sl ?? t.entry); const risk = Math.abs(Number(t.entry)-Number(t.sl)); const pnlR = result === 'BE' ? 0 : result === 'LOSS' ? -1 : risk > 0 ? Math.abs(Number(exitPrice)-Number(t.entry))/risk : Number(t.rr)||1; return act(t.id,()=>closeHistoryTrade(t.id,{result,exitPrice,pnlR:+pnlR.toFixed(2)})); };

  return <main className="space-y-5">
    <section className="overflow-hidden rounded-[26px] border border-[#EDE6D6] bg-white shadow-sm">
      <div className="bg-gradient-to-br from-[#101827] via-[#18283a] to-[#263c4c] p-5 text-white sm:p-7">
        <div className="flex flex-wrap items-start justify-between gap-4"><div><p className="flex items-center gap-2 text-[10px] font-bold uppercase tracking-[.22em] text-cyan-300"><CalendarDays size={14}/> Performance journal</p><h1 className="mt-2 text-2xl font-black tracking-tight sm:text-3xl">Trading Calendar</h1><p className="mt-1 max-w-xl text-xs text-slate-300">Every closed trading day, its net result, and the setups behind it.</p></div><button onClick={load} disabled={loading} className="flex items-center gap-2 rounded-xl border border-white/20 bg-white/10 px-3 py-2 text-xs font-bold"><RefreshCw size={14} className={loading?'animate-spin':''}/> Refresh</button></div>
        <div className="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-4"><div className="rounded-2xl border border-white/10 bg-white/[.07] p-3"><p className="text-[10px] text-slate-300">Closed setups</p><b className="mt-1 block text-2xl">{stats.closed ?? closedTrades.length}</b></div><div className="rounded-2xl border border-white/10 bg-white/[.07] p-3"><p className="text-[10px] text-slate-300">Win rate</p><b className="mt-1 block text-2xl">{stats.winRate ?? '—'}{stats.winRate != null?'%':''}</b></div><div className="rounded-2xl border border-white/10 bg-white/[.07] p-3"><p className="text-[10px] text-slate-300">Total result</p><b className={`mt-1 block text-2xl ${(Number(stats.totalR)||0)>=0?'text-emerald-300':'text-rose-300'}`}>{moneyR(Number(stats.totalR)||0)}</b></div><div className="rounded-2xl border border-white/10 bg-white/[.07] p-3"><p className="text-[10px] text-slate-300">Green / Red days</p><b className="mt-1 block text-2xl"><span className="text-emerald-300">{[...byDay.values()].filter(x=>x.net>0).length}</span><span className="text-slate-400"> / </span><span className="text-rose-300">{[...byDay.values()].filter(x=>x.net<0).length}</span></b></div></div>
      </div>
      <div className="grid gap-5 p-4 sm:p-6 lg:grid-cols-[1.2fr_.8fr]">
        <div className="min-w-0">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3"><div><p className="text-[10px] font-bold uppercase tracking-[.16em] text-zinc-400">Your trading timeline</p><h2 className="mt-1 text-xl font-black text-[#1A1815]">{month.toLocaleDateString(undefined,{month:'long',year:'numeric'})}</h2></div><div className="flex items-center gap-2"><button aria-label="Previous month" onClick={()=>moveMonth(-1)} className="rounded-xl border border-zinc-200 p-2 hover:bg-zinc-50"><ChevronLeft size={17}/></button><button onClick={()=>setMonth(new Date(now.getFullYear(),now.getMonth(),1))} className="rounded-xl border border-zinc-200 px-3 py-2 text-xs font-bold">Today</button><button aria-label="Next month" disabled={month>=MAX_MONTH} onClick={()=>moveMonth(1)} className="rounded-xl border border-zinc-200 p-2 hover:bg-zinc-50 disabled:opacity-30"><ChevronRight size={17}/></button></div></div>
          <div className="smc-calendar-weekdays mb-2 grid grid-cols-7 text-center text-[10px] font-extrabold uppercase tracking-wider text-zinc-400">{['Sun','Mon','Tue','Wed','Thu','Fri','Sat'].map(d=><div key={d} className="py-2">{d}</div>)}</div>
          <div className="smc-calendar-grid grid grid-cols-7 gap-1.5 sm:gap-2">{monthDays.map((d,i)=>{const key=dayKey(d), item=byDay.get(key), inMonth=d.getMonth()===month.getMonth(), isSelected=key===selectedDay, tone=item?.net>0?'day-green':item?.net<0?'day-red':'day-neutral'; return <button key={key} onClick={()=>setSelectedDay(key)} className={`relative flex min-h-[66px] flex-col items-center justify-start rounded-xl border p-1.5 transition sm:min-h-[82px] sm:rounded-2xl sm:p-2 ${!inMonth?'opacity-35':''} ${isSelected?'border-[#B58B21] bg-[#FBF6E7] ring-2 ring-[#D8B64A]/30':item? tone==='day-green'?'border-emerald-200 bg-emerald-50/80 hover:bg-emerald-100':tone==='day-red'?'border-rose-200 bg-rose-50/80 hover:bg-rose-100':'border-zinc-200 bg-zinc-50':'border-[#F0ECE5] bg-white hover:bg-zinc-50'}`}><span className={`text-xs font-bold ${isSelected?'text-[#8A6814]':'text-zinc-700'}`}>{d.getDate()}</span>{item&&<><span className={`mt-1 text-[9px] font-black sm:text-[11px] ${item.net>0?'text-emerald-700':item.net<0?'text-rose-700':'text-zinc-500'}`}>{moneyR(item.net)}</span><span className="mt-auto text-[8px] text-zinc-400">{item.trades.length} setup{item.trades.length===1?'':'s'}</span></>}{!item&&inMonth&&d<=now&&<span className="mt-auto text-[8px] text-zinc-300">—</span>}</button>;})}</div>
          <div className="mt-4 flex flex-wrap gap-3 text-[10px] font-semibold text-zinc-500"><span className="flex items-center gap-1.5"><i className="h-2.5 w-2.5 rounded-full bg-emerald-500"/> Green day</span><span className="flex items-center gap-1.5"><i className="h-2.5 w-2.5 rounded-full bg-rose-500"/> Red day</span><span className="flex items-center gap-1.5"><i className="h-2.5 w-2.5 rounded-full bg-zinc-300"/> Break-even</span></div>
          <div className="mt-5 grid grid-cols-4 gap-2"><div className="rounded-xl bg-[#F8F6F1] p-2.5"><p className="text-[9px] text-zinc-500">Active days</p><b className="text-lg">{monthSummary.count}</b></div><div className="rounded-xl bg-emerald-50 p-2.5"><p className="text-[9px] text-emerald-700">Green</p><b className="text-lg text-emerald-800">{monthSummary.green}</b></div><div className="rounded-xl bg-rose-50 p-2.5"><p className="text-[9px] text-rose-700">Red</p><b className="text-lg text-rose-800">{monthSummary.red}</b></div><div className="rounded-xl bg-[#F8F6F1] p-2.5"><p className="text-[9px] text-zinc-500">Month net</p><b className={`text-lg ${monthSummary.net>=0?'text-emerald-700':'text-rose-700'}`}>{moneyR(monthSummary.net)}</b></div></div>
        </div>
        <aside className="min-w-0 rounded-2xl border border-[#EEE8DC] bg-[#FCFBF8] p-4 sm:p-5"><div className="flex flex-wrap items-start justify-between gap-2"><div><p className="text-[10px] font-bold uppercase tracking-[.15em] text-zinc-400">Selected trading day</p><h3 className="mt-1 text-lg font-black text-zinc-900">{new Date(`${selectedDay}T12:00:00`).toLocaleDateString(undefined,{weekday:'long',day:'numeric',month:'long',year:'numeric'})}</h3></div><span className={`rounded-full px-2.5 py-1 text-[9px] font-black ${selected?.net>0?'bg-emerald-100 text-emerald-800':selected?.net<0?'bg-rose-100 text-rose-800':'bg-zinc-100 text-zinc-600'}`}>{selected?.net>0?'GREEN DAY':selected?.net<0?'RED DAY':selected?'FLAT DAY':'NO CLOSED SETUPS'}</span></div>
          <div className="mt-4 rounded-xl bg-white p-3"><p className="text-[10px] text-zinc-500">Daily net result</p><p className={`mt-1 text-3xl font-black ${selected?.net>0?'text-emerald-700':selected?.net<0?'text-rose-700':'text-zinc-700'}`}>{moneyR(selected?.net||0)}</p><p className="mt-1 text-[10px] text-zinc-400">{selected?.trades.length||0} closed setup(s) · {selected?.wins||0} wins · {selected?.losses||0} losses · {selected?.be||0} BE</p></div>
          <div className="mt-4 flex flex-wrap items-center justify-between gap-2"><h4 className="text-sm font-extrabold">Day's setups</h4><select value={filter} onChange={e=>setFilter(e.target.value)} className="rounded-lg border border-zinc-200 bg-white px-2 py-1.5 text-[10px] font-bold"><option value="ALL">All results</option><option value="WIN">Wins</option><option value="LOSS">Losses</option><option value="BE">Break-even</option></select></div>
          <div className="mt-3 max-h-[440px] space-y-2 overflow-y-auto">{selectedTrades.map((t,i)=>{const result=RESULT(t), good=result==='WIN', bad=result==='LOSS'; return <article key={t.id||i} className="rounded-xl border border-zinc-200 bg-white p-3"><div className="flex items-center justify-between gap-2"><div><b className="text-sm">{t.symbol}</b><span className="ml-2 text-[9px] font-bold text-zinc-400">{String(t.side||t.direction||'').toUpperCase()}</span></div><span className={`rounded-full px-2 py-1 text-[9px] font-black ${good?'bg-emerald-50 text-emerald-700':bad?'bg-rose-50 text-rose-700':'bg-zinc-100 text-zinc-600'}`}>{result}</span></div><div className="mt-2 grid grid-cols-3 gap-2 text-[10px]"><div><p className="text-zinc-400">Entry</p><b className="font-mono">{fmt(t.entry)}</b></div><div><p className="text-zinc-400">Exit</p><b className="font-mono">{fmt(t.exitPrice)}</b></div><div><p className="text-zinc-400">Result</p><b className={good?'text-emerald-700':bad?'text-rose-700':''}>{moneyR(Number(t.pnlR)||0)}</b></div></div><div className="mt-2 flex flex-wrap gap-2 border-t border-zinc-100 pt-2">{!CLOSED.has(result)&&<><button disabled={busy===t.id} onClick={()=>close(t,'WIN')} className="text-[10px] font-bold text-emerald-700">Close WIN</button><button disabled={busy===t.id} onClick={()=>close(t,'LOSS')} className="text-[10px] font-bold text-rose-700">Close LOSS</button><button disabled={busy===t.id} onClick={()=>act(t.id,()=>beHistoryTrade(t.id,t))} className="text-[10px] font-bold text-amber-700">Set BE</button><button disabled={busy===t.id} onClick={()=>act(t.id,()=>cancelHistoryTrade(t.id))} className="text-[10px] font-bold text-zinc-500">Cancel</button></>}<button disabled={busy===t.id} onClick={()=>{if(confirm('Delete this setup permanently?'))act(t.id,()=>deleteHistoryTrade(t.id));}} className="ml-auto text-[10px] font-bold text-rose-500"><Trash2 size={12}/></button></div></article>;})}{!selectedTrades.length&&<div className="rounded-xl border border-dashed border-zinc-300 p-6 text-center"><CalendarDays className="mx-auto text-zinc-300" size={24}/><p className="mt-2 text-xs font-bold text-zinc-500">No setups for this day</p><p className="mt-1 text-[10px] text-zinc-400">Choose another marked date to inspect its trade history.</p></div>}</div>
          <div className="mt-4 flex flex-wrap justify-between gap-2 border-t border-zinc-200 pt-3"><button onClick={async()=>{if(confirm('Remove duplicate history records?')){try{const r=await cleanHistoryDuplicates();alert(`Removed ${r.removed??0} duplicates`);load();}catch(e){setError(e.message);}}}} className="text-[10px] font-bold text-zinc-500">Clean duplicates</button><span className="text-[9px] text-zinc-400">Calendar available through 31 Dec 2030</span></div>
        </aside>
      </div>
    </section>
    {error&&<div className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-700">{error}</div>}
    {loading&&<p className="text-center text-[10px] text-zinc-400">Syncing trading journal…</p>}
  </main>;
}
