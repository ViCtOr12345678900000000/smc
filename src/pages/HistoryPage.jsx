import { useEffect, useState, useCallback, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { reviewOpenTradeNow } from '../lib/api';
import {
  Activity, ArrowDownRight, ArrowUpRight, CalendarDays, Check, ChevronLeft,
  ChevronRight, Clock3, Filter, RefreshCw, ShieldAlert, Trash2, Trophy,
  XCircle, BarChart3, Target, Wallet, Plus, Save,
} from 'lucide-react';
import {
  fetchHistory, closeHistoryTrade, cancelHistoryTrade,
  deleteHistoryTrade, cleanHistoryDuplicates, createHistoryTrade, updateHistoryLevels,
} from '../lib/api';
import { selectSystemScore, identifyScoreSystem } from '../lib/scoreSelection';
import TradeAdvisorModal from '../components/TradeAdvisorModal';
import TradeDetailModal from '../components/TradeDetailModal';
import { RollingValue } from '../lib/rollingValue';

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
const inputCls = 'min-h-10 w-full rounded-xl border border-slate-200 bg-[var(--smc-surface)] px-3 text-[13px] font-semibold text-slate-900 outline-none focus:border-blue-400';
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
    blue: 'bg-blue-50 text-[var(--smc-accent-text)] ring-blue-100',
    green: 'bg-[var(--smc-subtle)] text-[var(--smc-accent-text)] ring-emerald-100',
    violet: 'bg-[var(--smc-subtle)] text-violet-700 ring-violet-100',
    amber: 'bg-[var(--smc-subtle)] text-amber-700 ring-amber-100',
    red: 'bg-[var(--smc-subtle)] text-rose-700 ring-rose-100',
    slate: 'bg-[var(--smc-subtle)] text-slate-700 ring-slate-200',
  };
  return <article className="min-w-0 rounded-2xl border border-slate-200/80 bg-[var(--smc-surface)] p-4 shadow-[0_8px_24px_rgba(15,23,42,.045)] sm:p-5">
    <div className="flex items-center justify-between gap-2"><span className="text-[11px] font-bold uppercase tracking-[.13em] text-slate-500">{label}</span><span className={`grid h-9 w-9 place-items-center rounded-xl ring-1 ${tones[tone]}`}><Icon size={17}/></span></div>
    <div className="mt-3 truncate text-[25px] font-extrabold tracking-tight text-slate-900 tabular-nums"><RollingValue value={value}/></div>
    <p className="mt-1 truncate text-[11px] font-medium text-slate-500">{note}</p>
  </article>;
}

function Pill({ children, tone = 'slate' }) {
  const styles = {
    green: 'border-emerald-200 bg-[var(--smc-subtle)] text-[var(--smc-accent-text)]',
    red: 'border-rose-200 bg-[var(--smc-subtle)] text-rose-700',
    amber: 'border-amber-200 bg-[var(--smc-subtle)] text-amber-800',
    blue: 'border-blue-200 bg-blue-50 text-[var(--smc-accent-text)]',
    violet: 'border-violet-200 bg-[var(--smc-subtle)] text-violet-700',
    slate: 'border-slate-200 bg-[var(--smc-subtle)] text-slate-600',
  };
  return <span className={`inline-flex items-center rounded-full border px-2.5 py-1 text-[10px] font-extrabold tracking-wide ${styles[tone]}`}>{children}</span>;
}

const monthKeyOf = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
const monthLabelOf = key => { const [y, m] = key.split('-').map(Number); return new Date(y, m - 1, 1).toLocaleDateString(undefined, { month: 'long', year: 'numeric' }); };
const dayLabelOf = key => { const [y, m, d] = key.split('-').map(Number); return new Date(y, m - 1, d).toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }); };
const rOf = t => Number(t.pnlR ?? t.resultR) || 0;
const DAY_TONE = {
  green: 'bg-emerald-200 text-[var(--smc-text)] ring-emerald-500',
  red: 'bg-rose-200 text-[var(--smc-text)] ring-rose-500',
  flat: 'bg-[var(--smc-subtle)] text-slate-700 ring-slate-300',
  open: 'bg-amber-200 text-[var(--smc-text)] ring-amber-500',
};
// A day is green when its closed trades net a profit in R, red when they net a loss, flat at zero, amber when only open trades exist.
const toneOfDay = info => !info ? null : !info.closed ? 'open' : info.net > 0 ? 'green' : info.net < 0 ? 'red' : 'flat';

function summarize(rows) {
  const closed = rows.filter(t => !t.isOpen);
  const wins = rows.filter(t => t.resultLabel === 'WIN').length;
  const losses = rows.filter(t => t.resultLabel === 'LOSS').length;
  const byDay = new Map();
  for (const t of rows) {
    if (!t.date) continue;
    const key = dayKey(t.date);
    const row = byDay.get(key) || { total: 0, wins: 0, losses: 0, open: 0, closed: 0, net: 0 };
    row.total++;
    if (t.isOpen) row.open++;
    else { row.closed++; row.net += rOf(t); }
    if (t.resultLabel === 'WIN') row.wins++;
    else if (t.resultLabel === 'LOSS') row.losses++;
    byDay.set(key, row);
  }
  let green = 0, red = 0;
  for (const row of byDay.values()) {
    if (!row.closed) continue;
    if (row.net > 0) green++; else if (row.net < 0) red++;
  }
  return {
    total: rows.length,
    open: rows.filter(t => t.isOpen).length,
    pending: rows.filter(t => t.isPending).length,
    breakevens: rows.filter(t => t.resultLabel === 'BE').length,
    closed: closed.length,
    wins, losses,
    winRate: wins + losses ? Math.round(wins / (wins + losses) * 100) : 0,
    net: Number(closed.reduce((s, t) => s + rOf(t), 0).toFixed(2)),
    green, red, byDay,
  };
}

export default function HistoryPage() {
  const navigate = useNavigate();
  const [reviewing, setReviewing] = useState(null);
  const [reviewNote, setReviewNote] = useState({});
  const runReview = async (t) => {
    setReviewing(t.id);
    try {
      const r = await reviewOpenTradeNow(t.id);
      setReviewNote(n => ({ ...n, [t.id]: `${String(r.action || '').replace(/_/g, ' ')}${r.sent ? ' · sent to Telegram' : ' · not sent'}` }));
    } catch (e) {
      setReviewNote(n => ({ ...n, [t.id]: `Review failed: ${e.message}` }));
    } finally { setReviewing(null); }
  };
  const [data, setData] = useState({ trades: [], stats: {} });
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');
  const [busyId, setBusyId] = useState(null);
  const [filter, setFilter] = useState('All');
  const [period, setPeriod] = useState(() => monthKeyOf(new Date()));
  const [periodOpen, setPeriodOpen] = useState(false);
  const [advisorTrade, setAdvisorTrade] = useState(null);
  const [detailId, setDetailId] = useState(null);
  const [confirmDayDelete, setConfirmDayDelete] = useState(false);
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

  // Month tabs: every month that has at least one dated trade, newest first.
  const monthOptions = useMemo(() => {
    const map = new Map();
    for (const t of trades) { if (!t.date) continue; const k = monthKeyOf(t.date); map.set(k, (map.get(k) || 0) + 1); }
    return [...map.entries()].sort((a, b) => b[0].localeCompare(a[0])).map(([key, count]) => ({ key, count }));
  }, [trades]);

  const periodTrades = useMemo(() => (
    period === 'ALL' ? trades : trades.filter(t => t.date && monthKeyOf(t.date) === period)
  ), [trades, period]);
  const periodSummary = useMemo(() => summarize(periodTrades), [periodTrades]);
  const calendarSummary = useMemo(() => summarize(trades), [trades]);

  // Overall keeps the backend figures where it supplies them; a month is computed from its own trades.
  const stats = period === 'ALL' ? {
    total: data.stats.total ?? periodSummary.total,
    open: data.stats.open ?? periodSummary.open,
    closed: data.stats.closed ?? periodSummary.closed,
    winRate: data.stats.winRate ?? periodSummary.winRate,
    net: data.stats.totalR ?? periodSummary.net,
  } : {
    total: periodSummary.total, open: periodSummary.open, closed: periodSummary.closed,
    winRate: periodSummary.winRate, net: periodSummary.net,
  };
  const periodLabel = period === 'ALL' ? 'Overall' : monthLabelOf(period);
  const currentKey = monthKeyOf(new Date());
  const periodChoices = monthOptions.some(m => m.key === currentKey) ? monthOptions : [{ key: currentKey, count: 0 }, ...monthOptions];

  const filters = [
    ['All', periodSummary.total], ['Open', periodSummary.open], ['Pending', periodSummary.pending],
    ['Closed', periodSummary.closed], ['WIN', periodSummary.wins], ['LOSS', periodSummary.losses], ['BE', periodSummary.breakevens],
  ];
  const detailTrade = detailId ? trades.find(t => t.id === detailId) || null : null;
  const dayDeleteTrades = selectedDay ? trades.filter(t => t.date && dayKey(t.date) === selectedDay) : [];
  const visibleTrades = periodTrades.filter(t => {
    const matchesFilter = filter === 'All' || (filter === 'Open' && t.isOpen) || (filter === 'Pending' && t.isPending) || (filter === 'Closed' && !t.isOpen) || t.resultLabel === filter;
    return matchesFilter && (!selectedDay || (t.date && dayKey(t.date) === selectedDay));
  });
  const dayInfo = selectedDay ? periodSummary.byDay.get(selectedDay) : null;

  const calendarCells = useMemo(() => {
    const first = new Date(calendarMonth.getFullYear(), calendarMonth.getMonth(), 1);
    const start = new Date(first);
    start.setDate(1 - first.getDay());
    return Array.from({ length: 42 }, (_, i) => { const d = new Date(start); d.setDate(start.getDate() + i); return d; });
  }, [calendarMonth]);

  const choosePeriod = key => {
    setPeriod(key); setSelectedDay(''); setFilter('All');
    if (key !== 'ALL') { const [y, m] = key.split('-').map(Number); setCalendarMonth(new Date(y, m - 1, 1)); }
  };
  const shiftMonth = delta => {
    const next = new Date(calendarMonth.getFullYear(), calendarMonth.getMonth() + delta, 1);
    setCalendarMonth(next); setPeriod(monthKeyOf(next)); setSelectedDay(''); setFilter('All');
  };

  // Manual correction of entry, stop, targets, exit price and note.
  const [editId, setEditId] = useState(null);
  const [editForm, setEditForm] = useState({ entry: '', sl: '', tp1: '', tp2: '', exitPrice: '', note: '' });
  const [editError, setEditError] = useState('');
  const setEdit = k => e => setEditForm(f => ({ ...f, [k]: e.target.value }));
  const startEdit = t => {
    setEditId(t.id);
    setEditError('');
    setEditForm({ entry: t.entry ?? '', sl: t.sl ?? '', tp1: t.tp1 ?? '', tp2: t.tp2 ?? '', exitPrice: t.exitPrice ?? '', note: t.note ?? t.reason ?? '' });
  };
  const saveEdit = async t => {
    setBusyId(t.id);
    setEditError('');
    try {
      const body = { entry: editForm.entry, sl: editForm.sl, tp1: editForm.tp1, tp2: editForm.tp2, note: editForm.note };
      // Only send the exit price for closed trades, and only when it was actually changed.
      if (!t.isOpen && String(editForm.exitPrice) !== String(t.exitPrice ?? '')) body.exitPrice = editForm.exitPrice;
      const res = await updateHistoryLevels(t.id, body);
      setEditId(null);
      await load(true);
      if (res?.warnings?.length) window.alert(res.warnings.join('\n'));
    } catch (e) {
      setEditError(e?.message || 'Could not save the correction.');
    } finally {
      setBusyId(null);
    }
  };

  const runAction = async (id, action) => {
    setBusyId(id);
    try { await action(); await load(true); }
    catch (e) { setError(e?.message || 'The trade action failed.'); window.scrollTo({ top: 0, behavior: 'smooth' }); }
    finally { setBusyId(null); }
  };
  const closeTrade = async (trade, result) => {
    if (trade.isPending && !window.confirm(`This trade is ${trade.status}. The candle has not closed, so the outcome is not confirmed. Close it anyway?`)) return;
    // BE closes at entry with 0R; the backend records BE when the realized R is zero (a banked partial stays a WIN).
    if (result === 'BE') return runAction(trade.id, () => closeHistoryTrade(trade.id, { result, exitPrice: trade.entry, pnlR: 0 }));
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
  const deleteDayTrades = async () => {
    const dayTrades = dayDeleteTrades;
    setConfirmDayDelete(false);
    if (!dayTrades.length) return;
    setError('');
    let failed = '';
    for (const t of dayTrades) {
      try { await deleteHistoryTrade(t.id); } catch (e) { failed = e?.message || 'Delete failed.'; break; }
    }
    setSelectedDay('');
    if (failed) { setError(failed); window.scrollTo({ top: 0, behavior: 'smooth' }); }
    await load(true);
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
        signalOrigin: 'MANUAL', source: 'manual', manual: true, note: f.notes || null,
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

  const toneForStatus = t => t.isPending ? 'amber' : t.status === 'CONFIRMED' ? 'green' : t.status === 'INVALIDATED' ? 'red' : t.status === 'TESTING' ? 'amber' : 'violet';
  const monthLabel = calendarMonth.toLocaleDateString(undefined, { month: 'long', year: 'numeric' });

  return <div className="mx-auto w-full max-w-[1440px] space-y-5 pb-5 text-slate-800">
    <header className="relative overflow-hidden rounded-[26px] bg-slate-950 px-5 py-6 text-white shadow-[0_18px_45px_rgba(15,23,42,.16)] sm:px-7 sm:py-7">
      <div className="pointer-events-none absolute -right-12 -top-24 h-64 w-64 rounded-full bg-blue-500/20 blur-3xl" />
      <div className="pointer-events-none absolute -bottom-28 right-1/3 h-56 w-56 rounded-full bg-emerald-400/10 blur-3xl" />
      <div className="relative flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div><div className="mb-2 flex items-center gap-2 text-[10px] font-extrabold uppercase tracking-[.2em] text-[var(--smc-accent-text)]"><Activity size={14}/> Performance journal</div>
          <h1 className="text-[26px] font-extrabold tracking-tight sm:text-[32px]">Trade history</h1>
          <p className="mt-1 max-w-xl text-[12px] leading-relaxed text-slate-300">Every tracked setup, its outcome and its R result, by day and by month.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={() => { setShowAdd(v => !v); setAddError(''); }} aria-expanded={showAdd} className="smc-add-trade inline-flex min-h-10 items-center gap-2 rounded-xl bg-blue-600 px-4 text-[12px] font-bold text-white transition hover:bg-blue-500"><Plus size={14}/> Add trade</button>
          <button type="button" onClick={() => load()} disabled={refreshing} className="inline-flex min-h-10 items-center gap-2 rounded-xl border border-white/15 bg-[var(--smc-surface)] px-4 text-[12px] font-bold text-white transition hover:bg-[var(--smc-surface)] disabled:opacity-60"><RefreshCw size={14} className={refreshing ? 'animate-spin' : ''}/> Refresh</button>
          <button type="button" onClick={cleanDuplicates} className="inline-flex min-h-10 items-center gap-2 rounded-xl border border-rose-300/25 bg-rose-400/10 px-4 text-[12px] font-bold text-rose-100 transition hover:bg-rose-400/20"><Trash2 size={14}/> Clean duplicates</button>
        </div>
      </div>
    </header>

    {error && <div role="alert" className="flex items-start gap-3 rounded-2xl border border-rose-200 bg-[var(--smc-subtle)] px-4 py-3 text-[12px] font-semibold text-rose-800"><ShieldAlert size={17} className="mt-0.5 shrink-0"/><span className="min-w-0 break-words">{error}</span><button type="button" onClick={() => setError('')} aria-label="Dismiss error" className="ml-auto rounded-lg p-1 hover:bg-[var(--smc-subtle)]"><XCircle size={16}/></button></div>}

    {showAdd && <form onSubmit={submitManual} className="smc-add-trade-form rounded-[24px] border border-slate-200/80 bg-[var(--smc-surface)] p-4 shadow-[0_8px_24px_rgba(15,23,42,.045)] sm:p-5">
      <h2 className="text-[15px] font-extrabold text-slate-900">Add trade manually</h2>
      <p className="text-[11px] text-slate-500">After saving, use Mark win, Mark loss or Cancel on the trade record.</p>
      <div className="mt-3 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Field label="Symbol"><select value={addForm.symbol} onChange={setField('symbol')} className={inputCls}>{Object.keys(DECIMALS).map(s => <option key={s} value={s}>{s}</option>)}</select></Field>
        <Field label="Direction"><select value={addForm.side} onChange={setField('side')} className={inputCls}><option value="BUY">Buy</option><option value="SELL">Sell</option></select></Field>
        <Field label="Entry"><input type="number" step="any" placeholder="e.g. 67250.00" value={addForm.entry} onChange={setField('entry')} className={inputCls}/></Field>
        <Field label="Stop loss"><input type="number" step="any" placeholder="e.g. 66800.00" value={addForm.sl} onChange={setField('sl')} className={inputCls}/></Field>
        <Field label="Target 1"><input type="number" step="any" placeholder="e.g. 68100.00" value={addForm.tp1} onChange={setField('tp1')} className={inputCls}/></Field>
        <Field label="Target 2 (optional)"><input type="number" step="any" placeholder="Optional" value={addForm.tp2} onChange={setField('tp2')} className={inputCls}/></Field>
        <Field label="Date and time"><input type="datetime-local" max={nowLocal()} value={addForm.when} onChange={setField('when')} className={inputCls}/></Field>
        <Field label="Notes (optional)"><input type="text" placeholder="Add a note" value={addForm.notes} onChange={setField('notes')} className={inputCls}/></Field>
      </div>
      {addError && <p role="alert" className="mt-3 text-[12px] font-semibold text-rose-700">{addError}</p>}
      <div className="mt-4 flex flex-wrap gap-2">
        <button type="submit" disabled={addBusy} className="inline-flex min-h-10 items-center gap-2 smc-btn-blue rounded-xl bg-blue-600 px-4 text-[12px] font-bold text-white disabled:opacity-50"><Save size={14}/> {addBusy ? 'Saving…' : 'Save trade'}</button>
        <button type="button" onClick={() => { setShowAdd(false); setAddForm(emptyAdd); setAddError(''); }} className="min-h-10 rounded-xl border border-slate-200 px-4 text-[12px] font-bold text-slate-600">Close</button>
      </div>
    </form>}

    <section className="rounded-[24px] border border-slate-200/80 bg-[var(--smc-surface)] p-4 shadow-[0_8px_24px_rgba(15,23,42,.045)] sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div><h2 className="text-[15px] font-extrabold text-slate-900">Period</h2><p className="text-[11px] text-slate-500">Choose overall or a single month. Everything below follows this choice.</p></div>
        <span className="rounded-lg bg-blue-50 px-3 py-1.5 text-[11px] font-extrabold text-[var(--smc-accent-text)]">Showing: {periodLabel}</span>
      </div>
      <div className="mt-3">
        <button type="button" onClick={() => setPeriodOpen(true)} className="flex w-full items-center justify-between rounded-xl border border-slate-200 bg-[var(--smc-surface)] px-4 py-3 text-[13px] font-extrabold text-slate-900 shadow-sm">
          <span>{periodLabel}</span><span className="text-slate-500">▾</span>
        </button>
      </div>
      {periodOpen && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/40 p-3 sm:items-center" onClick={() => setPeriodOpen(false)}>
          <div className="w-full max-w-sm overflow-hidden rounded-2xl bg-[var(--smc-surface)] shadow-xl" onClick={e => e.stopPropagation()}>
            <div className="border-b border-slate-100 px-4 py-3 text-[12px] font-extrabold text-slate-500">Choose period</div>
            <div className="max-h-[60vh] overflow-y-auto p-2">
              {[{ key: 'ALL', label: 'Overall', count: trades.length }, ...periodChoices.map(m => ({ key: m.key, label: monthLabelOf(m.key), count: m.count }))].map(opt => (
                <button key={opt.key} type="button" onClick={() => { choosePeriod(opt.key); setPeriodOpen(false); }} className={`flex w-full items-center justify-between rounded-xl px-4 py-3 text-left text-[13px] font-bold ${period === opt.key ? 'smc-btn-blue bg-blue-600 text-white' : 'text-slate-800 hover:bg-[var(--smc-subtle)]'}`}>
                  <span>{opt.label}</span><span className={`text-[11px] ${period === opt.key ? 'text-white/80' : 'text-slate-500'}`}>{opt.count} trades</span>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}
    </section>

    <section className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6">
      <Metric label="Trades" value={stats.total} note={`${periodLabel}`} icon={BarChart3} tone="blue"/>
      <Metric label="Open" value={stats.open} note={`${periodSummary.pending} pending confirmation`} icon={Clock3} tone="amber"/>
      <Metric label="Win rate" value={`${stats.winRate}%`} note={`${periodSummary.wins} wins · ${periodSummary.losses} losses`} icon={Trophy} tone="green"/>
      <Metric label="Net result" value={`${stats.net}R`} note="Closed trades" icon={Target} tone="slate"/>
      <Metric label="Green days" value={periodSummary.green} note="Days in profit" icon={ArrowUpRight} tone="green"/>
      <Metric label="Red days" value={periodSummary.red} note="Days in loss" icon={ArrowDownRight} tone="red"/>
    </section>

    <section className="flex flex-wrap items-center justify-between gap-3 rounded-[24px] border border-slate-200/80 bg-[var(--smc-surface)] p-4 shadow-[0_8px_24px_rgba(15,23,42,.045)] sm:p-5">
      <div className="flex items-center gap-3">
        <span className="grid h-10 w-10 place-items-center rounded-2xl bg-blue-50 text-[var(--smc-accent-text)]"><CalendarDays size={19}/></span>
        <div>
          <div className="text-[11px] font-extrabold tracking-[0.18em] text-[var(--smc-accent-text)]">WEEKLY PERFORMANCE</div>
          <div className="text-[12px] text-slate-500">Week-by-week results, risk metrics and drawdown analysis.</div>
        </div>
      </div>
      <button type="button" onClick={() => navigate('/weekly-performance')} className="inline-flex items-center gap-2 rounded-xl bg-blue-600 px-4 py-2.5 text-[12px] font-bold text-white hover:bg-blue-700">
        Open weekly performance <ArrowUpRight size={15}/>
      </button>
    </section>

    <section className="grid gap-4 xl:grid-cols-[minmax(0,1.35fr)_minmax(300px,.8fr)]">
      <div className="rounded-[24px] border border-slate-200/80 bg-[var(--smc-surface)] p-4 shadow-[0_8px_24px_rgba(15,23,42,.045)] sm:p-5">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3"><span className="grid h-10 w-10 place-items-center rounded-2xl bg-blue-50 text-[var(--smc-accent-text)]"><CalendarDays size={19}/></span><div><h2 className="text-[15px] font-extrabold text-slate-900">Trading calendar</h2><p className="text-[11px] text-slate-500">Tap a day to see that day's trades</p></div></div>
          {selectedDay && (
            <div className="flex items-center gap-2">
              <button type="button" onClick={() => setSelectedDay('')} className="rounded-lg bg-[var(--smc-subtle)] px-3 py-2 text-[11px] font-bold text-slate-600 hover:bg-slate-200">Deselect</button>
              <button type="button" onClick={() => setConfirmDayDelete(true)} className="rounded-lg border border-rose-200 bg-[var(--smc-subtle)] px-3 py-2 text-[11px] font-bold text-rose-700 hover:bg-[var(--smc-subtle)]">Delete day's trades</button>
            </div>
          )}
        </div>
        <div className="mb-3 flex items-center justify-between rounded-xl bg-[var(--smc-subtle)] px-3 py-2">
          <button type="button" aria-label="Previous month" onClick={() => shiftMonth(-1)} className="grid h-8 w-8 place-items-center rounded-lg text-slate-600 hover:bg-[var(--smc-surface)]"><ChevronLeft size={17}/></button>
          <span className="text-[13px] font-extrabold text-slate-800">{monthLabel}</span>
          <button type="button" aria-label="Next month" onClick={() => shiftMonth(1)} className="grid h-8 w-8 place-items-center rounded-lg text-slate-600 hover:bg-[var(--smc-surface)]"><ChevronRight size={17}/></button>
        </div>
        <div className="grid grid-cols-7 gap-1.5">
          {['Sun','Mon','Tue','Wed','Thu','Fri','Sat'].map(d => <div key={d} className="py-2 text-center text-[9px] font-extrabold uppercase tracking-wider text-slate-400">{d}</div>)}
          {calendarCells.map(d => {
            const key = dayKey(d), info = calendarSummary.byDay.get(key), tone = toneOfDay(info);
            const inMonth = d.getMonth() === calendarMonth.getMonth(), active = selectedDay === key;
            const cls = active ? 'smc-btn-blue bg-blue-600 text-white ring-blue-600 shadow-md' : tone ? DAY_TONE[tone] : 'bg-[var(--smc-surface)] text-slate-400 ring-slate-100 hover:bg-[var(--smc-subtle)]';
            const sub = info ? (info.closed ? `${info.net > 0 ? '+' : ''}${info.net.toFixed(2)}R` : `${info.open} open`) : '';
            return <button key={key} type="button" onClick={() => setSelectedDay(active ? '' : key)} disabled={!info} aria-label={`${dayLabelOf(key)}${info ? `, ${info.total} trades` : ', no trades'}`} className={`flex min-h-[52px] flex-col items-center justify-center rounded-xl text-[11px] font-extrabold ring-1 transition sm:min-h-[60px] ${cls} ${inMonth ? '' : 'opacity-40'} disabled:cursor-default`}>
              <span>{d.getDate()}</span>
              {info && <span className="mt-0.5 text-[9px] font-bold tabular-nums">{sub}</span>}
            </button>;
          })}
        </div>
        <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-slate-100 pt-3 text-[10px] font-semibold text-slate-500">
          <span className="flex items-center gap-1.5"><i className="h-2.5 w-2.5 rounded-sm bg-emerald-500"/> Green day: net profit</span>
          <span className="flex items-center gap-1.5"><i className="h-2.5 w-2.5 rounded-sm bg-rose-500"/> Red day: net loss</span>
          <span className="flex items-center gap-1.5"><i className="h-2.5 w-2.5 rounded-sm bg-amber-500"/> Open only</span>
          <span className="ml-auto text-[11px] font-extrabold text-slate-700">{calendarSummary.green} green · {calendarSummary.red} red (all time)</span>
        </div>
      </div>

      <aside className="rounded-[24px] border border-slate-200/80 bg-[var(--smc-surface)] p-4 shadow-[0_8px_24px_rgba(15,23,42,.045)] sm:p-5">
        <div className="mb-4 flex items-center gap-3"><span className="grid h-10 w-10 place-items-center rounded-2xl bg-[var(--smc-subtle)] text-[var(--smc-accent-text)]"><Wallet size={19}/></span><div><h2 className="text-[15px] font-extrabold text-slate-900">{periodLabel} overview</h2><p className="text-[11px] text-slate-500">Outcomes for the selected period</p></div></div>
        <div className="space-y-4">
          <div><div className="mb-1.5 flex justify-between text-[11px] font-bold"><span className="text-slate-600">Win / loss split</span><span className="text-slate-900">{periodSummary.wins}W · {periodSummary.losses}L</span></div><div className="flex h-2 overflow-hidden rounded-full bg-[var(--smc-subtle)]"><div className="bg-emerald-500 transition-all" style={{ width: `${periodSummary.wins + periodSummary.losses ? periodSummary.wins / (periodSummary.wins + periodSummary.losses) * 100 : 0}%` }}/><div className="bg-rose-500" style={{ width: `${periodSummary.wins + periodSummary.losses ? periodSummary.losses / (periodSummary.wins + periodSummary.losses) * 100 : 0}%` }}/></div></div>
          <div className="grid grid-cols-2 gap-2"><div className="rounded-xl bg-[var(--smc-subtle)] p-3"><p className="text-[10px] font-bold uppercase tracking-wider text-[var(--smc-accent-text)]">Green days</p><p className="mt-1 text-xl font-extrabold text-[var(--smc-accent-text)]">{periodSummary.green}</p></div><div className="rounded-xl bg-[var(--smc-subtle)] p-3"><p className="text-[10px] font-bold uppercase tracking-wider text-rose-700">Red days</p><p className="mt-1 text-xl font-extrabold text-rose-800">{periodSummary.red}</p></div></div>
          <div className="rounded-xl border border-blue-100 bg-blue-50/70 p-3 text-[11px] leading-relaxed text-[var(--smc-accent-text)]"><p className="font-extrabold">How to read this</p><p className="mt-1 text-[var(--smc-accent-text)]">A day is green or red by its net R from closed trades. Pending trades stay open until candle-close validation resolves.</p></div>
        </div>
      </aside>
    </section>

    <section className="overflow-hidden rounded-[24px] border border-slate-200/80 bg-[var(--smc-surface)] shadow-[0_8px_24px_rgba(15,23,42,.045)]">
      {selectedDay && dayInfo && <div className="border-b border-blue-100 bg-blue-50/60 px-4 py-4 sm:px-5">
        <p className="text-[10px] font-extrabold uppercase tracking-[.16em] text-[var(--smc-accent-text)]">Selected day</p>
        <h3 className="mt-0.5 text-[16px] font-extrabold text-slate-900">{dayLabelOf(selectedDay)}</h3>
        <div className="mt-3 grid grid-cols-2 gap-2 text-[11px] font-bold sm:grid-cols-4">
          <span className="rounded-lg bg-[var(--smc-surface)] px-3 py-2 text-slate-700">{dayInfo.total} trades</span>
          <span className="rounded-lg bg-[var(--smc-surface)] px-3 py-2 text-slate-700">{dayInfo.wins}W · {dayInfo.losses}L · {dayInfo.open} open</span>
          <span className={`rounded-lg px-3 py-2 ${dayInfo.closed && dayInfo.net > 0 ? 'bg-[var(--smc-subtle)] text-[var(--smc-accent-text)]' : dayInfo.closed && dayInfo.net < 0 ? 'bg-[var(--smc-subtle)] text-rose-800' : 'bg-[var(--smc-surface)] text-slate-700'}`}>Net {dayInfo.net.toFixed(2)}R</span>
          <span className="rounded-lg bg-[var(--smc-surface)] px-3 py-2 text-slate-700">{dayInfo.closed && dayInfo.net > 0 ? 'Green day' : dayInfo.closed && dayInfo.net < 0 ? 'Red day' : dayInfo.closed ? 'Break-even day' : 'Still open'}</span>
        </div>
      </div>}
      <div className="border-b border-slate-100 px-4 py-4 sm:px-5">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div><div className="flex items-center gap-2"><Filter size={15} className="text-[var(--smc-accent-text)]"/><h2 className="text-[15px] font-extrabold text-slate-900">Trade records</h2></div><p className="mt-1 text-[11px] text-slate-500">{selectedDay ? 'Trades for the selected day' : `${periodLabel}, newest first`} · {visibleTrades.length} shown of {periodTrades.length}</p></div>
        </div>
        <div className="mt-4 flex gap-2 overflow-x-auto pb-1">{filters.map(([key, count]) => <button key={key} type="button" onClick={() => setFilter(key)} className={`shrink-0 rounded-xl border px-3 py-2 text-[11px] font-extrabold transition ${filter === key ? 'smc-btn-blue border-blue-600 bg-blue-600 text-white shadow-sm' : 'border-slate-200 bg-[var(--smc-surface)] text-slate-600 hover:border-blue-200 hover:bg-blue-50'}`}>{key}<span className={`ml-2 rounded-md px-1.5 py-0.5 text-[10px] ${filter === key ? 'bg-[var(--smc-surface)] text-white' : 'bg-[var(--smc-subtle)] text-slate-500'}`}>{count}</span></button>)}</div>
      </div>

      <div className="trade-card-grid grid grid-cols-1 gap-3 p-3 sm:p-4 md:grid-cols-2">
        {loading && <div className="px-5 py-12 text-center text-[12px] font-semibold text-slate-500">Loading trade records…</div>}
        {!loading && visibleTrades.length === 0 && <div className="px-5 py-14 text-center"><span className="mx-auto grid h-12 w-12 place-items-center rounded-2xl bg-[var(--smc-subtle)] text-slate-500"><CalendarDays size={21}/></span><h3 className="mt-3 text-[14px] font-extrabold text-slate-800">No trades to display</h3><p className="mx-auto mt-1 max-w-sm text-[11px] leading-relaxed text-slate-500">{selectedDay ? `There are no matching records for ${dayLabelOf(selectedDay)}.` : filter === 'All' ? `${period === 'ALL' ? 'No trades recorded yet.' : `No trades recorded in ${periodLabel}.`}` : `No ${filter.toLowerCase()} records in this period.`}</p></div>}
        {visibleTrades.map(t => {
          const isLong = t.side === 'LONG';
          const resultTone = t.resultLabel === 'WIN' ? 'green' : t.resultLabel === 'LOSS' ? 'red' : 'blue';
          const score = t.scoreTotal == null ? '—' : `${t.scoreTotal}/${t.scoreMax}`;
          return <article key={t.id ?? `${t.symbol}-${t.entry}-${t.date?.getTime()}`} className={`rounded-2xl border border-slate-200 p-4 transition sm:px-5 ${t.isOpen ? "smc-open-trade" : "bg-[var(--smc-surface)] hover:bg-[var(--smc-subtle)]/70"}`}>
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="flex min-w-0 flex-wrap items-center gap-2"><span className="text-[15px] font-extrabold tracking-tight text-slate-950">{t.symbol || 'Unknown'}</span><Pill tone={isLong ? 'green' : t.side === 'SHORT' ? 'red' : 'slate'}>{isLong ? <><ArrowUpRight size={11} className="mr-1"/> LONG</> : t.side === 'SHORT' ? <><ArrowDownRight size={11} className="mr-1"/> SHORT</> : 'DIRECTION —'}</Pill><Pill tone={toneForStatus(t)}>{t.isPending ? t.status.replace('PENDING_', 'PENDING ') : t.status}</Pill><Pill tone={resultTone}>{t.resultLabel}</Pill></div>
              <div className="text-right"><p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Recorded</p><p className="mt-0.5 text-[11px] font-bold text-slate-600">{t.date ? t.date.toLocaleString(undefined, { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : 'Date unavailable'}</p></div>
            </div>
            <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-5">
              {[['Entry', money(t.symbol, t.entry)], ['Stop loss', money(t.symbol, t.sl)], ['Target 1', money(t.symbol, t.tp1)], ['Gemini score', score], ['Risk / reward', t.rr != null ? `${t.rr}R` : '—']].map(([label, value], i) => <div key={label} className="min-w-0 rounded-xl bg-[var(--smc-subtle)] px-3 py-2.5"><p className="text-[9px] font-extrabold uppercase tracking-wider text-slate-400">{label}</p><p className={`mt-1 truncate text-[12px] font-extrabold tabular-nums ${i === 1 ? 'text-rose-700' : i === 2 ? 'text-[var(--smc-accent-text)]' : 'text-slate-800'}`}>{value}</p></div>)}
            </div>
            {(t.activeZone?.name || t.signalType || t.alertType) && <div className="mt-3 flex flex-wrap gap-2 text-[10px] font-semibold text-slate-500">{t.activeZone?.name && <span className="rounded-lg bg-[var(--smc-subtle)] px-2.5 py-1 text-violet-700">Zone: {t.activeZone.name}</span>}{t.signalType && <span className="rounded-lg bg-[var(--smc-subtle)] px-2.5 py-1">{t.signalType}</span>}{t.alertType && t.alertType !== 'NO ALERT' && <span className="rounded-lg bg-[var(--smc-subtle)] px-2.5 py-1 text-amber-800">{t.alertType}</span>}</div>}
            {(t.note || t.reason) && editId !== t.id && <div className="mt-3 max-h-36 overflow-y-auto overscroll-contain whitespace-pre-wrap break-words rounded-xl bg-[var(--smc-subtle)] px-3 py-2 text-[12px] leading-relaxed text-slate-700"><b>Note:</b> {t.note || t.reason}</div>}
            {editId === t.id && (
              <div className="mt-3 space-y-3 rounded-xl border border-blue-200 bg-blue-50/50 p-3" onClick={e => e.stopPropagation()}>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                  <Field label="Entry"><input type="number" step="any" value={editForm.entry} onChange={setEdit('entry')} className={inputCls} /></Field>
                  <Field label="Stop loss"><input type="number" step="any" value={editForm.sl} onChange={setEdit('sl')} className={inputCls} /></Field>
                  <Field label="Target 1"><input type="number" step="any" value={editForm.tp1} onChange={setEdit('tp1')} className={inputCls} /></Field>
                  <Field label="Target 2"><input type="number" step="any" value={editForm.tp2} onChange={setEdit('tp2')} className={inputCls} /></Field>
                </div>
                {!t.isOpen && <Field label="Exit price"><input type="number" step="any" value={editForm.exitPrice} onChange={setEdit('exitPrice')} className={inputCls} /></Field>}
                <Field label="Note"><textarea rows={4} value={editForm.note} onChange={setEdit('note')} className={`${inputCls} min-h-24 resize-y py-2 font-medium`} /></Field>
                {editError && <p className="text-[11px] font-bold text-rose-700">{editError}</p>}
                <div className="flex flex-wrap gap-2">
                  <button type="button" disabled={busyId === t.id} onClick={() => saveEdit(t)} className="inline-flex min-h-9 items-center gap-1.5 rounded-lg smc-btn-blue bg-blue-600 px-4 text-[11px] font-extrabold text-white disabled:opacity-50"><Save size={13}/> Save correction</button>
                  <button type="button" onClick={() => setEditId(null)} className="min-h-9 rounded-lg border border-slate-200 bg-[var(--smc-surface)] px-4 text-[11px] font-bold text-slate-600">Cancel</button>
                </div>
              </div>
            )}
            {t.isPending && <p className="mt-3 flex items-center gap-2 text-[10px] font-semibold text-amber-800"><Clock3 size={13}/> Wick touched SL/TP; awaiting candle-close validation. The trade is still being tracked.</p>}
            {!t.isOpen && <p className="mt-3 text-[11px] font-extrabold text-slate-700">Result: {t.resultLabel} · {Number(t.pnlR ?? 0).toFixed(2)}R{t.exitPrice != null ? ` · exit ${money(t.symbol, t.exitPrice)}` : ''}</p>}
            {t.isOpen && exitFor === t.id && <div className="mt-3 flex flex-wrap items-end gap-2 rounded-xl bg-[var(--smc-subtle)] p-3"><Field label="Exit price"><input type="number" step="any" value={exitPrice} onChange={e => setExitPrice(e.target.value)} className={inputCls} /></Field><span className="pb-2 text-[11px] font-bold text-slate-600">R: {signedR(t, exitPrice) ?? '—'}</span><button type="button" disabled={busyId === t.id} onClick={() => recordExit(t)} className="inline-flex min-h-10 items-center gap-1.5 rounded-lg smc-btn-blue bg-blue-600 px-4 text-[11px] font-extrabold text-white disabled:opacity-50">Save exit</button></div>}
            <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-slate-100 pt-3">
              {t.isOpen && <button type="button" onClick={() => { setExitFor(exitFor === t.id ? null : t.id); setExitPrice(''); }} className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-slate-200 px-3.5 text-[11px] font-extrabold text-slate-700 transition hover:bg-[var(--smc-subtle)]">Record exit</button>}
              {t.isOpen && <button type="button" onClick={() => setAdvisorTrade(t)} className="min-h-9 rounded-lg border border-violet-300 bg-[var(--smc-subtle)] px-3.5 text-[11px] font-extrabold text-violet-800">Ask Gemini</button>}
              {t.isOpen && <button type="button" disabled={reviewing === t.id} onClick={() => runReview(t)} className="min-h-9 rounded-lg border border-[var(--smc-accent-text)] bg-[var(--smc-subtle)] px-3.5 text-[11px] font-extrabold text-[var(--smc-accent-text)] disabled:opacity-50">{reviewing === t.id ? 'Reviewing…' : 'Review now'}</button>}
              {t.isOpen && reviewNote[t.id] && <span className="self-center text-[11px] font-bold text-[var(--smc-accent-text)]">{reviewNote[t.id]}</span>}
              
              <div className="contents" onClick={e => e.stopPropagation()}>
              {t.isOpen && <><button type="button" disabled={busyId === t.id} onClick={() => closeTrade(t, 'BE')} className="min-h-9 rounded-lg border border-blue-200 bg-blue-50 px-3.5 text-[11px] font-extrabold text-[var(--smc-accent-text)] disabled:opacity-50">Move to BE</button>
              <button type="button" disabled={busyId === t.id} onClick={() => closeTrade(t, 'WIN')} className="inline-flex min-h-9 items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 text-[11px] font-extrabold text-white transition hover:bg-emerald-700 disabled:opacity-50"><Check size={13}/> Mark win</button><button type="button" disabled={busyId === t.id} onClick={() => closeTrade(t, 'LOSS')} className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-rose-200 bg-[var(--smc-surface)] px-3.5 text-[11px] font-extrabold text-rose-700 transition hover:bg-[var(--smc-subtle)] disabled:opacity-50"><XCircle size={13}/> Mark loss</button><button type="button" disabled={busyId === t.id} onClick={() => cancelTrade(t)} className="min-h-9 rounded-lg border border-slate-200 bg-[var(--smc-surface)] px-3.5 text-[11px] font-bold text-slate-600 disabled:opacity-50">Cancel</button></>}
              </div>
              <button type="button" onClick={() => startEdit(t)} className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-slate-200 bg-[var(--smc-surface)] px-3 text-[12px] font-bold text-slate-700">Edit</button>
              <button type="button" onClick={() => setDetailId(t.id)} className="ml-auto inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-slate-200 bg-[var(--smc-surface)] px-3 text-[12px] font-bold text-slate-700">Details</button>
              <button type="button" disabled={busyId === t.id} onClick={() => deleteTrade(t)} className="inline-flex min-h-9 items-center gap-1.5 rounded-lg px-3 text-[11px] font-bold text-slate-400 transition hover:bg-[var(--smc-subtle)] hover:text-rose-700 disabled:opacity-50"><Trash2 size={13}/> Delete</button>
              {busyId === t.id && <span className="text-[10px] font-semibold text-slate-400">Updating…</span>}
            </div>
          </article>;
        })}
      </div>
      <div className="border-t border-slate-100 bg-[var(--smc-subtle)]/70 px-4 py-3 text-[10px] leading-relaxed text-slate-500 sm:px-5">Trade outcomes and scores are displayed as recorded by the backend. A pending status means price has touched a level intrabar but candle-close confirmation is still outstanding.</div>
    </section>
      {advisorTrade && <TradeAdvisorModal trade={advisorTrade} onClose={() => setAdvisorTrade(null)} />}
      {detailTrade && (
        <TradeDetailModal
          trade={detailTrade}
          busy={busyId === detailTrade.id}
          onClose={() => setDetailId(null)}
          onBE={() => { setDetailId(null); closeTrade(detailTrade, 'BE'); }}
          onWin={() => { setDetailId(null); closeTrade(detailTrade, 'WIN'); }}
          onLoss={() => { setDetailId(null); closeTrade(detailTrade, 'LOSS'); }}
          onCancel={() => { setDetailId(null); cancelTrade(detailTrade); }}
          onRecordExit={() => { setDetailId(null); setExitFor(detailTrade.id); setExitPrice(''); }}
          onAskGemini={() => { setDetailId(null); setAdvisorTrade(detailTrade); }}
        />
      )}
      {confirmDayDelete && selectedDay && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-950/50 p-0 sm:items-center sm:p-4" onClick={() => setConfirmDayDelete(false)} role="dialog" aria-modal="true" aria-label="Delete day's trades">
          <div className="w-full max-w-md overflow-hidden rounded-t-3xl bg-[var(--smc-surface)] shadow-xl sm:rounded-3xl" onClick={e => e.stopPropagation()}>
            <div className="px-5 py-4">
              <p className="text-[11px] font-extrabold uppercase tracking-wider text-rose-600">Permanent delete</p>
              <h3 className="mt-1 text-[17px] font-extrabold text-slate-950">Delete {dayDeleteTrades.length} trade{dayDeleteTrades.length === 1 ? '' : 's'} on {dayLabelOf(selectedDay)}?</h3>
              <p className="mt-2 text-[12px] text-slate-600">This removes these trades from your history. It cannot be undone.</p>
              {dayDeleteTrades.length > 0 && (
                <ul className="mt-3 max-h-48 space-y-1.5 overflow-y-auto rounded-xl bg-[var(--smc-subtle)] p-3 text-[12px] text-slate-700">
                  {dayDeleteTrades.map(t => (
                    <li key={t.id} className="flex items-center justify-between gap-3">
                      <span className="font-bold">{t.symbol} · {t.side === 'SHORT' ? 'SHORT' : 'LONG'}</span>
                      <span className="text-slate-500">{t.resultLabel}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
            <div className="flex justify-end gap-2 border-t border-slate-100 px-5 py-4">
              <button type="button" onClick={() => setConfirmDayDelete(false)} className="min-h-10 rounded-lg border border-slate-200 bg-[var(--smc-surface)] px-4 text-[12px] font-extrabold text-slate-700">Cancel</button>
              <button type="button" onClick={deleteDayTrades} disabled={dayDeleteTrades.length === 0} className="min-h-10 rounded-lg bg-rose-600 px-4 text-[12px] font-extrabold text-white disabled:opacity-50">Delete trades</button>
            </div>
          </div>
        </div>
      )}
  </div>;
}
