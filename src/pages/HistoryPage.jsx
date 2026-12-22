import { useEffect, useState, useCallback, useMemo } from 'react';
import {
  Activity, ArrowDownRight, ArrowUpRight, CalendarDays, Check, ChevronLeft,
  ChevronRight, Clock3, Filter, RefreshCw, ShieldAlert, Trash2, Trophy,
  XCircle, BarChart3, Target, Wallet, Plus, Save,
} from 'lucide-react';
import {
  fetchHistory, closeHistoryTrade, beHistoryTrade, cancelHistoryTrade,
  deleteHistoryTrade, cleanHistoryDuplicates, createHistoryTrade,
} from '../lib/api';
import { selectSystemScore, identifyScoreSystem } from '../lib/scoreSelection';

const DECIMALS = { XAUUSD: 2, XAGUSD: 2, BTCUSD: 0, ETHUSD: 2, EURUSD: 5, GBPUSD: 5, USDJPY: 3 };
const money = (symbol, value) => {
  if (value === null || value === undefined || value === '' || !Number.isFinite(Number(value))) return '—';
  return Number(value).toFixed(DECIMALS[symbol] ?? 2);
};
const statusOf = t => String(t?.validatedStatus || t?.status || '—').toUpperCase();
const pendingOf = t => statusOf(t).startsWith('PENDING_') || !!t?.isPending;
const sideOf = t => {
  const v = String(t?.side || t?.direction || t?.finalDecision || t?.bias || '').toLowerCase();
  if (['buy', 'bull', 'long'].some(x => v.includes(x))) return 'LONG';
  if (['sell', 'bear', 'short'].some(x => v.includes(x))) return 'SHORT';
  return '—';
};
const dateOf = t => {
  const d = new Date(t?.createdAt || t?.confirmedAt || t?.time || t?.updatedAt || 0);
  return Number.isNaN(d.getTime()) || !d.getTime() ? null : d;
};
const dayKey = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const nowLocal = () => { const d = new Date(); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 16); };
const signedR = (t, exit) => {
  const entry = Number(t.entry), sl = Number(t.sl), px = Number(exit);
  const risk = Math.abs(entry - sl);
  if (![entry, sl, px].every(Number.isFinite) || risk <= 0) return null;
  const dir = sideOf(t) === 'SHORT' ? -1 : 1;
  return Number((((px - entry) * dir) / risk).toFixed(2));
};
const inputCls = 'min-h-10 w-full rounded-xl border border-slate-200 bg-white px-3 text-[13px] font-semibold text-slate-900 outline-none focus:border-blue-400';
function Field({ label, children }) { return <label className="flex min-w-0 flex-col gap-1 text-[10px] font-bold uppercase tracking-wider text-slate-500">{label}{children}</label>; }
const calcPnlR = (t, result, exitPrice) => {
  if (result !== 'WIN') return -1;
  const entry = Number(t.entry), sl = Number(t.sl), exit = Number(exitPrice);
  const risk = Math.abs(entry - sl);
  if (![entry, sl, exit].every(Number.isFinite) || risk <= 0) return Number(t.rr) || 1;
  return Number((Math.abs(exit - entry) / risk).toFixed(2));
};

function Metric({ label, value, note, icon: Icon, tone = 'blue' }) {
  const tones = {
    blue: 'bg-blue-50 text-blue-700 ring-blue-100',
    green: 'bg-emerald-50 text-emerald-700 ring-emerald-100',
    violet: 'bg-violet-50 text-violet-700 ring-violet-100',
    amber: 'bg-amber-50 text-amber-700 ring-amber-100',
    slate: 'bg-slate-100 text-slate-700 ring-slate-200',
  };
  return <article className="min-w-0 rounded-2xl border border-slate-200/80 bg-white p-4 shadow-[0_8px_24px_rgba(15,23,42,.045)] sm:p-5">
    <div className="flex items-center justify-between gap-2"><span className="text-[11px] font-bold uppercase tracking-[.13em] text-slate-500">{label}</span><span className={`grid h-9 w-9 place-items-center rounded-xl ring-1 ${tones[tone]}`}><Icon size={17}/></span></div>
    <div className="mt-3 truncate text-[25px] font-extrabold tracking-tight text-slate-900 tabular-nums">{value}</div>
    <p className="mt-1 truncate text-[11px] font-medium text-slate-500">{note}</p>
  </article>;
}

function Pill({ children, tone = 'slate' }) {
  const styles = {
    green: 'border-emerald-200 bg-emerald-50 text-emerald-700',
    red: 'border-rose-200 bg-rose-50 text-rose-700',
    amber: 'border-amber-200 bg-amber-50 text-amber-800',
    blue: 'border-blue-200 bg-blue-50 text-blue-700',
    violet: 'border-violet-200 bg-violet-50 text-violet-700',
    slate: 'border-slate-200 bg-slate-50 text-slate-600',
  };
  return <span className={`inline-flex items-center rounded-full border px-2.5 py-1 text-[10px] font-extrabold tracking-wide ${styles[tone]}`}>{children}</span>;
}

export default function HistoryPage() {
  const [data, setData] = useState({ trades: [], stats: {} });
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');
  const [busyId, setBusyId] = useState(null);
  const [filter, setFilter] = useState('All');
  const [calendarMonth, setCalendarMonth] = useState(() => new Date(new Date().getFullYear(), new Date().getMonth(), 1));
  const [selectedDay, setSelectedDay] = useState('');
  const emptyAdd = { symbol: 'BTCUSD', side: 'BUY', entry: '', sl: '', tp1: '', tp2: '', when: '', notes: '' };
  const [showAdd, setShowAdd] = useState(false);
  const [addForm, setAddForm] = useState(emptyAdd);
  const [addBusy, setAddBusy] = useState(false);
  const [addError, setAddError] = useState('');
  const [exitFor, setExitFor] = useState(null);
  const [exitPrice, setExitPrice] = useState('');
  const setField = k => e => setAddForm(f => ({ ...f, [k]: e.target.value }));

  const load = useCallback(async (quiet = false) => {
    if (!quiet) setRefreshing(true);
    try {
      setError('');
      const response = await fetchHistory();
      const trades = Array.isArray(response) ? response : (Array.isArray(response?.trades) ? response.trades : []);
      const stats = Array.isArray(response) ? {} : (response?.stats && typeof response.stats === 'object' ? response.stats : {});
      setData({ trades, stats });
    } catch (e) {
      setError(e?.message || 'Unable to load trade history. Check the API connection.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    load(true);
    const timer = setInterval(() => load(true), 30000);
    return () => clearInterval(timer);
  }, [load]);

  const trades = useMemo(() => (data.trades || []).filter(t => t && typeof t === 'object').map(t => {
    const rawResult = String(t.result || 'OPEN').toUpperCase();
    const result = rawResult === '' ? 'OPEN' : rawResult;
    const scoreObj = t.score && typeof t.score === 'object' ? t.score : null;
    return {
      ...t,
      resultLabel: result,
      isOpen: result === 'OPEN' || !t.result,
      isPending: pendingOf(t),
      status: statusOf(t),
      side: sideOf(t),
      scoreTotal: (() => { const system = identifyScoreSystem(t); return system ? selectSystemScore(t, system) : null; })(),
      scoreMax: 20,
      grade: scoreObj?.grade || t.grade || '',
      date: dateOf(t),
    };
  }).sort((a, b) => (b.date?.getTime() || 0) - (a.date?.getTime() || 0)), [data.trades]);

  const counts = useMemo(() => ({
    total: trades.length,
    open: trades.filter(t => t.isOpen).length,
    closed: trades.filter(t => !t.isOpen).length,
    pending: trades.filter(t => t.isPending).length,
    wins: trades.filter(t => t.resultLabel === 'WIN').length,
    losses: trades.filter(t => t.resultLabel === 'LOSS').length,
  }), [trades]);
  const winRate = data.stats.winRate ?? (counts.wins + counts.losses ? Math.round(counts.wins / (counts.wins + counts.losses) * 100) : 0);
  const totalR = data.stats.totalR ?? trades.filter(t => !t.isOpen).reduce((sum, t) => sum + (Number(t.pnlR ?? t.resultR) || 0), 0).toFixed(2);

  const tradesByDay = useMemo(() => {
    const map = new Map();
    for (const trade of trades) {
      if (!trade.date) continue;
      const key = dayKey(trade.date);
      const row = map.get(key) || { total: 0, wins: 0, losses: 0, open: 0 };
      row.total++;
      if (trade.resultLabel === 'WIN') row.wins++;
      else if (trade.resultLabel === 'LOSS') row.losses++;
      else if (trade.isOpen) row.open++;
      map.set(key, row);
    }
    return map;
  }, [trades]);

  const calendarCells = useMemo(() => {
    const first = new Date(calendarMonth.getFullYear(), calendarMonth.getMonth(), 1);
    const start = new Date(first);
    start.setDate(1 - first.getDay());
    return Array.from({ length: 42 }, (_, i) => { const d = new Date(start); d.setDate(start.getDate() + i); return d; });
  }, [calendarMonth]);

  const filters = [
    ['All', counts.total], ['Open', counts.open], ['Pending', counts.pending],
    ['Closed', counts.closed], ['WIN', counts.wins], ['LOSS', counts.losses],
  ];
  const visibleTrades = trades.filter(t => {
    const matchesFilter = filter === 'All' || (filter === 'Open' && t.isOpen) || (filter === 'Pending' && t.isPending) || (filter === 'Closed' && !t.isOpen) || t.resultLabel === filter;
    return matchesFilter && (!selectedDay || (t.date && dayKey(t.date) === selectedDay));
  });

  const runAction = async (id, action) => {
    setBusyId(id);
    try { await action(); await load(true); }
    catch (e) { setError(e?.message || 'The trade action failed.'); }
    finally { setBusyId(null); }
  };
  const closeTrade = async (trade, result) => {
    if (trade.isPending && !window.confirm(`This trade is ${trade.status}. The candle has not closed, so the outcome is not confirmed. Close it anyway?`)) return;
    const exitPrice = result === 'WIN' ? (trade.tp1 ?? trade.entry) : (trade.sl ?? trade.entry);
    return runAction(trade.id, () => closeHistoryTrade(trade.id, { result, exitPrice, pnlR: calcPnlR(trade, result, exitPrice) }));
  };
  const cancelTrade = trade => {
    if (!window.confirm('Cancel this trade? It will not count as a win or loss.')) return;
    return runAction(trade.id, () => cancelHistoryTrade(trade.id));
  };
  const deleteTrade = trade => {
    if (!window.confirm('Permanently delete this trade? This cannot be undone.')) return;
    return runAction(trade.id, () => deleteHistoryTrade(trade.id));
  };
  const cleanDuplicates = async () => {
    if (!window.confirm('Clean duplicate history records?')) return;
    try {
      const result = await cleanHistoryDuplicates();
      window.alert(`Removed ${result?.removed ?? 0} duplicate records.`);
      await load(true);
    } catch (e) { setError(e?.message || 'Duplicate cleanup failed.'); }
  };

  const submitManual = async event => {
    event.preventDefault();
    const f = addForm;
    const symbol = String(f.symbol || '').trim().toUpperCase();
    const entry = Number(f.entry), sl = Number(f.sl), tp1 = Number(f.tp1);
    const tp2 = f.tp2 === '' ? null : Number(f.tp2);
    const when = f.when ? new Date(f.when) : new Date();
    if (!symbol) { setAddError('Enter a symbol.'); return; }
    if (![entry, sl, tp1].every(v => Number.isFinite(v) && v > 0)) { setAddError('Entry, stop loss and target 1 must be positive numbers.'); return; }
    if (f.side === 'BUY' ? !(sl < entry && entry < tp1) : !(sl > entry && entry > tp1)) { setAddError(f.side === 'BUY' ? 'For a buy: stop loss below entry, target above entry.' : 'For a sell: stop loss above entry, target below entry.'); return; }
    if (tp2 !== null && !Number.isFinite(tp2)) { setAddError('Target 2 must be a number or left empty.'); return; }
    if (Number.isNaN(when.getTime())) { setAddError('Enter a valid date and time.'); return; }
    setAddError(''); setAddBusy(true);
    try {
      await createHistoryTrade({
        id: `MANUAL-${symbol}-${Date.now()}`, symbol, direction: f.side, side: f.side,
        entry, sl, tp1, tp2, status: 'CONFIRMED', validatedStatus: 'CONFIRMED',
        signalOrigin: 'MANUAL', source: 'manual', manual: true,
        createdAt: when.toISOString(), aiExplanation: f.notes || 'Manually recorded setup',
      });
      setAddForm(emptyAdd); setShowAdd(false);
      await load(true);
    } catch (e) { setAddError(e?.message || 'Could not save the setup.'); }
    finally { setAddBusy(false); }
  };
  const recordExit = async trade => {
    const r = signedR(trade, exitPrice);
    if (r === null) { setError('Enter a valid exit price.'); return; }
    setBusyId(trade.id);
    try {
      await closeHistoryTrade(trade.id, { exitPrice: Number(exitPrice), pnlR: r });
      setExitFor(null); setExitPrice('');
      await load(true);
    } catch (e) { setError(e?.message || 'Could not record the exit.'); }
    finally { setBusyId(null); }
  };
  const daySummary = selectedDay ? (() => {
    const rows = trades.filter(t => t.date && dayKey(t.date) === selectedDay);
    const closed = rows.filter(t => !t.isOpen);
    return {
      count: rows.length,
      wins: rows.filter(t => t.resultLabel === 'WIN').length,
      losses: rows.filter(t => t.resultLabel === 'LOSS').length,
      open: rows.filter(t => t.isOpen).length,
      net: closed.reduce((s, t) => s + (Number(t.pnlR ?? t.resultR) || 0), 0).toFixed(2),
    };
  })() : null;

  const toneForStatus = t => t.isPending ? 'amber' : t.status === 'CONFIRMED' ? 'green' : t.status === 'INVALIDATED' ? 'red' : t.status === 'TESTING' ? 'amber' : 'violet';
  const monthLabel = calendarMonth.toLocaleDateString(undefined, { month: 'long', year: 'numeric' });

  return <div className="mx-auto w-full max-w-[1440px] space-y-5 pb-5 text-slate-800">
    <header className="relative overflow-hidden rounded-[26px] bg-slate-950 px-5 py-6 text-white shadow-[0_18px_45px_rgba(15,23,42,.16)] sm:px-7 sm:py-7">
      <div className="pointer-events-none absolute -right-12 -top-24 h-64 w-64 rounded-full bg-blue-500/20 blur-3xl" />
      <div className="pointer-events-none absolute -bottom-28 right-1/3 h-56 w-56 rounded-full bg-emerald-400/10 blur-3xl" />
      <div className="relative flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div><div className="mb-2 flex items-center gap-2 text-[10px] font-extrabold uppercase tracking-[.2em] text-blue-300"><Activity size={14}/> Performance journal</div>
          <h1 className="text-[26px] font-extrabold tracking-tight sm:text-[32px]">Trade history</h1>
          <p className="mt-1 max-w-xl text-[12px] leading-relaxed text-slate-300">A clear record of every tracked setup, outcome and risk result.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={() => load()} disabled={refreshing} className="inline-flex min-h-10 items-center gap-2 rounded-xl border border-white/15 bg-white/10 px-4 text-[12px] font-bold text-white transition hover:bg-white/15 disabled:opacity-60"><RefreshCw size={14} className={refreshing ? 'animate-spin' : ''}/> Refresh</button>
          <button type="button" onClick={cleanDuplicates} className="inline-flex min-h-10 items-center gap-2 rounded-xl border border-rose-300/25 bg-rose-400/10 px-4 text-[12px] font-bold text-rose-100 transition hover:bg-rose-400/20"><Trash2 size={14}/> Clean duplicates</button>
        </div>
      </div>
    </header>

    {error && <div role="alert" className="flex items-start gap-3 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-[12px] font-semibold text-rose-800"><ShieldAlert size={17} className="mt-0.5 shrink-0"/><span className="min-w-0 break-words">{error}</span><button type="button" onClick={() => setError('')} aria-label="Dismiss error" className="ml-auto rounded-lg p-1 hover:bg-rose-100"><XCircle size={16}/></button></div>}

    <section className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-5">
      <Metric label="Total trades" value={data.stats.total ?? counts.total} note="All recorded setups" icon={BarChart3} tone="blue"/>
      <Metric label="Open" value={data.stats.open ?? counts.open} note={`${counts.pending} pending confirmation`} icon={Clock3} tone="amber"/>
      <Metric label="Closed" value={data.stats.closed ?? counts.closed} note={`${counts.wins} wins · ${counts.losses} losses`} icon={Check} tone="violet"/>
      <Metric label="Win rate" value={`${winRate}%`} note="Closed trades only" icon={Trophy} tone="green"/>
      <Metric label="Net result" value={`${totalR}R`} note="Recorded R multiple" icon={Target} tone="slate"/>
    </section>

    <section className="rounded-[24px] border border-slate-200/80 bg-white p-4 shadow-[0_8px_24px_rgba(15,23,42,.045)] sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div><h2 className="text-[15px] font-extrabold text-slate-900">Add a setup manually</h2><p className="text-[11px] text-slate-500">Record a trade you took. It is saved to history and shows in the position tracker and calendar.</p></div>
        <button type="button" onClick={() => { setAddError(''); setAddForm({ ...emptyAdd, when: nowLocal() }); setShowAdd(v => !v); }} className="inline-flex min-h-10 items-center gap-2 rounded-xl bg-slate-900 px-4 text-[12px] font-bold text-white"><Plus size={14}/> {showAdd ? 'Close' : 'Add setup'}</button>
      </div>
      {showAdd && <form onSubmit={submitManual} className="mt-4 grid grid-cols-2 gap-3 md:grid-cols-4">
        <Field label="Symbol"><input className={inputCls} value={addForm.symbol} onChange={setField('symbol')} placeholder="BTCUSD" /></Field>
        <Field label="Direction"><select className={inputCls} value={addForm.side} onChange={setField('side')}><option value="BUY">Buy / long</option><option value="SELL">Sell / short</option></select></Field>
        <Field label="Entry"><input type="number" step="any" className={inputCls} value={addForm.entry} onChange={setField('entry')} /></Field>
        <Field label="Date and time"><input type="datetime-local" className={inputCls} value={addForm.when} onChange={setField('when')} /></Field>
        <Field label="Stop loss"><input type="number" step="any" className={inputCls} value={addForm.sl} onChange={setField('sl')} /></Field>
        <Field label="Target 1"><input type="number" step="any" className={inputCls} value={addForm.tp1} onChange={setField('tp1')} /></Field>
        <Field label="Target 2 (optional)"><input type="number" step="any" className={inputCls} value={addForm.tp2} onChange={setField('tp2')} /></Field>
        <Field label="Notes (optional)"><input className={inputCls} value={addForm.notes} onChange={setField('notes')} /></Field>
        <div className="col-span-2 flex flex-wrap items-center gap-3 md:col-span-4">
          <button type="submit" disabled={addBusy} className="inline-flex min-h-10 items-center gap-2 rounded-xl bg-emerald-600 px-5 text-[12px] font-bold text-white disabled:opacity-60"><Save size={14}/> {addBusy ? 'Saving…' : 'Save setup'}</button>
          {addError && <span role="alert" className="text-[11px] font-semibold text-rose-700">{addError}</span>}
        </div>
      </form>}
    </section>

    <section className="grid gap-4 xl:grid-cols-[minmax(0,1.35fr)_minmax(300px,.8fr)]">
      <div className="rounded-[24px] border border-slate-200/80 bg-white p-4 shadow-[0_8px_24px_rgba(15,23,42,.045)] sm:p-5">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3"><span className="grid h-10 w-10 place-items-center rounded-2xl bg-blue-50 text-blue-700"><CalendarDays size={19}/></span><div><h2 className="text-[15px] font-extrabold text-slate-900">Trading calendar</h2><p className="text-[11px] text-slate-500">Select a day to filter your journal</p></div></div>
          <button type="button" onClick={() => setSelectedDay('')} className={`rounded-lg px-3 py-2 text-[11px] font-bold ${selectedDay ? 'bg-slate-100 text-slate-600 hover:bg-slate-200' : 'bg-blue-50 text-blue-700'}`}>{selectedDay ? 'Clear date' : 'All dates'}</button>
        </div>
        <div className="mb-3 flex items-center justify-between rounded-xl bg-slate-50 px-3 py-2">
          <button type="button" aria-label="Previous month" onClick={() => setCalendarMonth(d => new Date(d.getFullYear(), d.getMonth() - 1, 1))} className="grid h-8 w-8 place-items-center rounded-lg text-slate-600 hover:bg-white"><ChevronLeft size={17}/></button>
          <span className="text-[13px] font-extrabold text-slate-800">{monthLabel}</span>
          <button type="button" aria-label="Next month" onClick={() => setCalendarMonth(d => new Date(d.getFullYear(), d.getMonth() + 1, 1))} className="grid h-8 w-8 place-items-center rounded-lg text-slate-600 hover:bg-white"><ChevronRight size={17}/></button>
        </div>
        <div className="grid grid-cols-7 gap-1">
          {['Sun','Mon','Tue','Wed','Thu','Fri','Sat'].map(d => <div key={d} className="py-2 text-center text-[9px] font-extrabold uppercase tracking-wider text-slate-400">{d}</div>)}
          {calendarCells.map(d => {
            const key = dayKey(d), info = tradesByDay.get(key), inMonth = d.getMonth() === calendarMonth.getMonth(), active = selectedDay === key;
            const dotTone = info?.wins && info?.losses ? 'bg-violet-500' : info?.wins ? 'bg-emerald-500' : info?.losses ? 'bg-rose-500' : info?.open ? 'bg-amber-500' : '';
            return <button key={key} type="button" onClick={() => setSelectedDay(active ? '' : key)} disabled={!info} aria-label={`${key}${info ? `, ${info.total} trades` : ', no trades'}`} className={`relative flex min-h-[43px] flex-col items-center justify-center rounded-xl text-[11px] font-bold transition sm:min-h-[48px] ${active ? 'bg-slate-900 text-white shadow-md' : info ? 'bg-blue-50 text-slate-800 hover:bg-blue-100' : 'text-slate-400 hover:bg-slate-50'} ${!inMonth ? 'opacity-35' : ''} disabled:cursor-default`}>
              {d.getDate()}<span className={`mt-1 h-1.5 w-1.5 rounded-full ${active ? 'bg-white' : dotTone || 'bg-transparent'}`}/>
            </button>;
          })}
        </div>
        <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-slate-100 pt-3 text-[10px] font-semibold text-slate-500"><span className="flex items-center gap-1.5"><i className="h-2 w-2 rounded-full bg-emerald-500"/> Win</span><span className="flex items-center gap-1.5"><i className="h-2 w-2 rounded-full bg-rose-500"/> Loss</span><span className="flex items-center gap-1.5"><i className="h-2 w-2 rounded-full bg-amber-500"/> Open</span><span className="ml-auto">{selectedDay ? `Filtered: ${selectedDay}` : `${tradesByDay.size} active days`}</span></div>
      </div>

      <aside className="rounded-[24px] border border-slate-200/80 bg-white p-4 shadow-[0_8px_24px_rgba(15,23,42,.045)] sm:p-5">
        <div className="mb-4 flex items-center gap-3"><span className="grid h-10 w-10 place-items-center rounded-2xl bg-emerald-50 text-emerald-700"><Wallet size={19}/></span><div><h2 className="text-[15px] font-extrabold text-slate-900">Journal overview</h2><p className="text-[11px] text-slate-500">Current recorded outcomes</p></div></div>
        <div className="space-y-4">
          <div><div className="mb-1.5 flex justify-between text-[11px] font-bold"><span className="text-slate-600">Win / loss distribution</span><span className="text-slate-900">{counts.wins}W · {counts.losses}L</span></div><div className="flex h-2 overflow-hidden rounded-full bg-slate-100"><div className="bg-emerald-500 transition-all" style={{ width: `${counts.wins + counts.losses ? counts.wins / (counts.wins + counts.losses) * 100 : 0}%` }}/><div className="bg-rose-500" style={{ width: `${counts.wins + counts.losses ? counts.losses / (counts.wins + counts.losses) * 100 : 0}%` }}/></div></div>
          <div className="grid grid-cols-2 gap-2"><div className="rounded-xl bg-slate-50 p-3"><p className="text-[10px] font-bold uppercase tracking-wider text-slate-500">Win rate</p><p className="mt-1 text-xl font-extrabold text-emerald-700">{winRate}%</p></div><div className="rounded-xl bg-slate-50 p-3"><p className="text-[10px] font-bold uppercase tracking-wider text-slate-500">Open exposure</p><p className="mt-1 text-xl font-extrabold text-slate-900">{counts.open}</p></div></div>
          <div className="rounded-xl border border-blue-100 bg-blue-50/70 p-3 text-[11px] leading-relaxed text-blue-900"><p className="font-extrabold">How to read this journal</p><p className="mt-1 text-blue-800">Pending trades remain open until the candle-close validation resolves. Manual close actions are available on each open trade.</p></div>
        </div>
      </aside>
    </section>

    <section className="overflow-hidden rounded-[24px] border border-slate-200/80 bg-white shadow-[0_8px_24px_rgba(15,23,42,.045)]">
      <div className="border-b border-slate-100 px-4 py-4 sm:px-5">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div><div className="flex items-center gap-2"><Filter size={15} className="text-blue-600"/><h2 className="text-[15px] font-extrabold text-slate-900">Trade records</h2></div><p className="mt-1 text-[11px] text-slate-500">Newest first · {visibleTrades.length} shown of {trades.length}</p></div>
          {selectedDay && <button type="button" onClick={() => setSelectedDay('')} className="self-start rounded-lg bg-blue-50 px-3 py-2 text-[11px] font-bold text-blue-700">Clear {selectedDay}</button>}
        </div>
        <div className="mt-4 flex gap-2 overflow-x-auto pb-1">{filters.map(([key, count]) => <button key={key} type="button" onClick={() => setFilter(key)} className={`shrink-0 rounded-xl border px-3 py-2 text-[11px] font-extrabold transition ${filter === key ? 'border-slate-900 bg-slate-900 text-white shadow-sm' : 'border-slate-200 bg-white text-slate-600 hover:border-blue-200 hover:bg-blue-50'}`}>{key}<span className={`ml-2 rounded-md px-1.5 py-0.5 text-[10px] ${filter === key ? 'bg-white/15 text-white' : 'bg-slate-100 text-slate-500'}`}>{count}</span></button>)}</div>
      </div>

      {daySummary && <div className="grid grid-cols-2 gap-2 border-b border-slate-100 px-4 py-3 text-[11px] font-bold text-slate-700 sm:grid-cols-4 sm:px-5"><span>{selectedDay}</span><span>{daySummary.count} trades</span><span>{daySummary.wins}W · {daySummary.losses}L · {daySummary.open} open</span><span>Net {daySummary.net}R</span></div>}
      <div className="divide-y divide-slate-100">
        {loading && <div className="px-5 py-12 text-center text-[12px] font-semibold text-slate-500">Loading trade records…</div>}
        {!loading && visibleTrades.length === 0 && <div className="px-5 py-14 text-center"><span className="mx-auto grid h-12 w-12 place-items-center rounded-2xl bg-slate-100 text-slate-500"><CalendarDays size={21}/></span><h3 className="mt-3 text-[14px] font-extrabold text-slate-800">No trades to display</h3><p className="mx-auto mt-1 max-w-sm text-[11px] leading-relaxed text-slate-500">{selectedDay ? `There are no matching records for ${selectedDay}.` : filter === 'All' ? 'Confirmed setups will appear here when they are saved to your journal.' : `No ${filter.toLowerCase()} records are currently available.`}</p></div>}
        {visibleTrades.map(t => {
          const isLong = t.side === 'LONG';
          const resultTone = t.resultLabel === 'WIN' ? 'green' : t.resultLabel === 'LOSS' ? 'red' : 'blue';
          const score = `${t.scoreTotal}/${t.scoreMax}`;
          return <article key={t.id ?? `${t.symbol}-${t.entry}-${t.date?.getTime()}`} className="p-4 transition hover:bg-slate-50/70 sm:px-5">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="flex min-w-0 flex-wrap items-center gap-2"><span className="text-[15px] font-extrabold tracking-tight text-slate-950">{t.symbol || 'Unknown'}</span><Pill tone={isLong ? 'green' : t.side === 'SHORT' ? 'red' : 'slate'}>{isLong ? <><ArrowUpRight size={11} className="mr-1"/> LONG</> : t.side === 'SHORT' ? <><ArrowDownRight size={11} className="mr-1"/> SHORT</> : 'DIRECTION —'}</Pill><Pill tone={toneForStatus(t)}>{t.isPending ? t.status.replace('PENDING_', 'PENDING ') : t.status}</Pill><Pill tone={resultTone}>{t.resultLabel}</Pill></div>
              <div className="text-right"><p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Recorded</p><p className="mt-0.5 text-[11px] font-bold text-slate-600">{t.date ? t.date.toLocaleString(undefined, { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : 'Date unavailable'}</p></div>
            </div>
            <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-5">
              {[['Entry', money(t.symbol, t.entry)], ['Stop loss', money(t.symbol, t.sl)], ['Target 1', money(t.symbol, t.tp1)], ['Gemini score', score], ['Risk / reward', t.rr != null ? `${t.rr}R` : '—']].map(([label, value], i) => <div key={label} className="min-w-0 rounded-xl bg-slate-50 px-3 py-2.5"><p className="text-[9px] font-extrabold uppercase tracking-wider text-slate-400">{label}</p><p className={`mt-1 truncate text-[12px] font-extrabold tabular-nums ${i === 1 ? 'text-rose-700' : i === 2 ? 'text-emerald-700' : 'text-slate-800'}`}>{value}</p></div>)}
            </div>
            {(t.activeZone?.name || t.signalType || t.alertType) && <div className="mt-3 flex flex-wrap gap-2 text-[10px] font-semibold text-slate-500">{t.activeZone?.name && <span className="rounded-lg bg-violet-50 px-2.5 py-1 text-violet-700">Zone: {t.activeZone.name}</span>}{t.signalType && <span className="rounded-lg bg-slate-100 px-2.5 py-1">{t.signalType}</span>}{t.alertType && t.alertType !== 'NO ALERT' && <span className="rounded-lg bg-amber-50 px-2.5 py-1 text-amber-800">{t.alertType}</span>}</div>}
            {t.isPending && <p className="mt-3 flex items-center gap-2 text-[10px] font-semibold text-amber-800"><Clock3 size={13}/> Wick touched SL/TP; awaiting candle-close validation. The trade is still being tracked.</p>}
            {!t.isOpen && <p className="mt-3 text-[11px] font-extrabold text-slate-700">Result: {t.resultLabel} · {Number(t.pnlR ?? 0).toFixed(2)}R{t.exitPrice != null ? ` · exit ${money(t.symbol, t.exitPrice)}` : ''}</p>}
            {t.isOpen && exitFor === t.id && <div className="mt-3 flex flex-wrap items-end gap-2 rounded-xl bg-slate-50 p-3"><Field label="Exit price"><input type="number" step="any" value={exitPrice} onChange={e => setExitPrice(e.target.value)} className={inputCls} /></Field><span className="pb-2 text-[11px] font-bold text-slate-600">R: {signedR(t, exitPrice) ?? '—'}</span><button type="button" disabled={busyId === t.id} onClick={() => recordExit(t)} className="inline-flex min-h-10 items-center gap-1.5 rounded-lg bg-slate-900 px-4 text-[11px] font-extrabold text-white disabled:opacity-50">Save exit</button></div>}
            <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-slate-100 pt-3">
              {t.isOpen && <button type="button" onClick={() => { setExitFor(exitFor === t.id ? null : t.id); setExitPrice(''); }} className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-slate-200 px-3.5 text-[11px] font-extrabold text-slate-700 transition hover:bg-slate-50">Record exit</button>}
              {t.isOpen && <><button type="button" disabled={busyId === t.id} onClick={() => closeTrade(t, 'WIN')} className="inline-flex min-h-9 items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 text-[11px] font-extrabold text-white transition hover:bg-emerald-700 disabled:opacity-50"><Check size={13}/> Mark win</button><button type="button" disabled={busyId === t.id} onClick={() => closeTrade(t, 'LOSS')} className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-rose-200 bg-white px-3.5 text-[11px] font-extrabold text-rose-700 transition hover:bg-rose-50 disabled:opacity-50"><XCircle size={13}/> Mark loss</button>{!t.beAt && <button type="button" disabled={busyId === t.id} onClick={() => runAction(t.id, () => beHistoryTrade(t.id))} className="min-h-9 rounded-lg border border-blue-200 bg-blue-50 px-3.5 text-[11px] font-extrabold text-blue-700 disabled:opacity-50">Move to BE</button>}<button type="button" disabled={busyId === t.id} onClick={() => cancelTrade(t)} className="min-h-9 rounded-lg border border-slate-200 bg-white px-3.5 text-[11px] font-bold text-slate-600 disabled:opacity-50">Cancel</button></>}
              <button type="button" disabled={busyId === t.id} onClick={() => deleteTrade(t)} className="ml-auto inline-flex min-h-9 items-center gap-1.5 rounded-lg px-3 text-[11px] font-bold text-slate-400 transition hover:bg-rose-50 hover:text-rose-700 disabled:opacity-50"><Trash2 size={13}/> Delete</button>
              {busyId === t.id && <span className="text-[10px] font-semibold text-slate-400">Updating…</span>}
            </div>
          </article>;
        })}
      </div>
      <div className="border-t border-slate-100 bg-slate-50/70 px-4 py-3 text-[10px] leading-relaxed text-slate-500 sm:px-5">Trade outcomes and scores are displayed as recorded by the backend. A pending status means price has touched a level intrabar but candle-close confirmation is still outstanding.</div>
    </section>
  </div>;
}
