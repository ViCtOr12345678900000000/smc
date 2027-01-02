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
const inputCls = 'min-h-11 w-full rounded-2xl border border-slate-200 bg-white px-3.5 text-[13px] font-semibold text-slate-900 outline-none transition placeholder:text-slate-400 focus:border-slate-950 focus:ring-4 focus:ring-slate-950/5';
const cardCls = 'rounded-[28px] border border-slate-200/80 bg-white shadow-[0_20px_50px_rgba(15,23,42,.06)]';
const eyebrowCls = 'text-[10px] font-extrabold uppercase tracking-[.22em] text-slate-400';
function Field({ label, children }) { return <label className="flex min-w-0 flex-col gap-1.5 text-[10px] font-extrabold uppercase tracking-[.16em] text-slate-400">{label}{children}</label>; }
const calcPnlR = (t, result, exitPrice) => {
  if (result !== 'WIN') return -1;
  const entry = Number(t.entry), sl = Number(t.sl), exit = Number(exitPrice);
  const risk = Math.abs(entry - sl);
  if (![entry, sl, exit].every(Number.isFinite) || risk <= 0) return Number(t.rr) || 1;
  return Number((Math.abs(exit - entry) / risk).toFixed(2));
};

function Metric({ label, value, note, icon: Icon }) {
  return <article className="min-w-0 rounded-[24px] border border-slate-200/80 bg-white p-5 shadow-[0_16px_40px_rgba(15,23,42,.05)]">
    <div className="flex items-start justify-between gap-2"><span className={eyebrowCls}>{label}</span><span className="grid h-9 w-9 shrink-0 place-items-center rounded-full border border-slate-200 bg-slate-50 text-slate-700"><Icon size={16}/></span></div>
    <div className="mt-4 truncate text-[28px] font-extrabold leading-none tracking-tight text-slate-950 tabular-nums"><RollingValue value={value}/></div>
    <p className="mt-2 truncate text-[11px] font-medium text-slate-500">{note}</p>
  </article>;
}

function Pill({ children, tone = 'slate' }) {
  const styles = {
    green: 'border-emerald-200 bg-emerald-50 text-emerald-800',
    red: 'border-rose-200 bg-rose-50 text-rose-800',
    amber: 'border-amber-200 bg-amber-50 text-amber-800',
    blue: 'border-slate-200 bg-white text-slate-800',
    violet: 'border-slate-200 bg-slate-50 text-slate-700',
    slate: 'border-slate-200 bg-white text-slate-600',
  };
  return <span className={`inline-flex items-center rounded-full border px-2.5 py-1 text-[10px] font-extrabold tracking-wide ${styles[tone]}`}>{children}</span>;
}

const monthKeyOf = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
const monthLabelOf = key => { const [y, m] = key.split('-').map(Number); return new Date(y, m - 1, 1).toLocaleDateString(undefined, { month: 'long', year: 'numeric' }); };
const dayLabelOf = key => { const [y, m, d] = key.split('-').map(Number); return new Date(y, m - 1, d).toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }); };
const rOf = t => Number(t.pnlR ?? t.resultR) || 0;
const DAY_TONE = {
  green: 'border-emerald-200 bg-emerald-50 text-slate-900 hover:border-emerald-300',
  red: 'border-rose-200 bg-rose-50 text-slate-900 hover:border-rose-300',
  flat: 'border-slate-200 bg-slate-50 text-slate-900 hover:border-slate-300',
  open: 'border-amber-200 bg-amber-50 text-slate-900 hover:border-amber-300',
};
const DAY_DOT = { green: 'bg-emerald-500', red: 'bg-rose-500', flat: 'bg-slate-400', open: 'bg-amber-500' };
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
  for (const row of byDay.values()) { if (!row.closed) continue; if (row.net > 0) green++; else if (row.net < 0) red++; }
  return { total: rows.length, open: rows.filter(t => t.isOpen).length, pending: rows.filter(t => t.isPending).length, breakevens: rows.filter(t => t.resultLabel === 'BE').length, closed: closed.length, wins, losses, winRate: wins + losses ? Math.round(wins / (wins + losses) * 100) : 0, net: Number(closed.reduce((s, t) => s + rOf(t), 0).toFixed(2)), green, red, byDay };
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
    } catch (e) { setReviewNote(n => ({ ...n, [t.id]: `Review failed: ${e.message}` })); }
    finally { setReviewing(null); }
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
    } catch (e) { setError(e?.message || 'Unable to load trade history. Check the API connection.'); }
    finally { setLoading(false); setRefreshing(false); }
  }, []);

  useEffect(() => { load(true); const timer = setInterval(() => load(true), 30000); return () => clearInterval(timer); }, [load]);

  const trades = useMemo(() => (data.trades || []).filter(t => t && typeof t === 'object').map(t => {
    const rawResult = String(t.result || 'OPEN').toUpperCase();
    const result = rawResult === '' ? 'OPEN' : rawResult;
    const scoreObj = t.score && typeof t.score === 'object' ? t.score : null;
    return { ...t, resultLabel: result, isOpen: result === 'OPEN' || !t.result, isPending: pendingOf(t), status: statusOf(t), side: sideOf(t), scoreTotal: (() => { const system = identifyScoreSystem(t); return system ? selectSystemScore(t, system) : null; })(), scoreMax: 20, grade: scoreObj?.grade || t.grade || '', date: dateOf(t) };
  }).sort((a, b) => (b.date?.getTime() || 0) - (a.date?.getTime() || 0)), [data.trades]);

  const monthOptions = useMemo(() => {
    const map = new Map();
    for (const t of trades) { if (!t.date) continue; const k = monthKeyOf(t.date); map.set(k, (map.get(k) || 0) + 1); }
    return [...map.entries()].sort((a, b) => b[0].localeCompare(a[0])).map(([key, count]) => ({ key, count }));
  }, [trades]);

  const periodTrades = useMemo(() => (period === 'ALL' ? trades : trades.filter(t => t.date && monthKeyOf(t.date) === period)), [trades, period]);
  const periodSummary = useMemo(() => summarize(periodTrades), [periodTrades]);
  const calendarSummary = useMemo(() => summarize(trades), [trades]);
  const stats = period === 'ALL' ? { total: data.stats.total ?? periodSummary.total, open: data.stats.open ?? periodSummary.open, closed: data.stats.closed ?? periodSummary.closed, winRate: data.stats.winRate ?? periodSummary.winRate, net: data.stats.totalR ?? periodSummary.net } : { total: periodSummary.total, open: periodSummary.open, closed: periodSummary.closed, winRate: periodSummary.winRate, net: periodSummary.net };
  const periodLabel = period === 'ALL' ? 'Overall' : monthLabelOf(period);
  const currentKey = monthKeyOf(new Date());
  const periodChoices = monthOptions.some(m => m.key === currentKey) ? monthOptions : [{ key: currentKey, count: 0 }, ...monthOptions];
  const filters = [['All', periodSummary.total], ['Open', periodSummary.open], ['Pending', periodSummary.pending], ['Closed', periodSummary.closed], ['WIN', periodSummary.wins], ['LOSS', periodSummary.losses], ['BE', periodSummary.breakevens]];
  const detailTrade = detailId ? trades.find(t => t.id === detailId) || null : null;
  const dayDeleteTrades = selectedDay ? trades.filter(t => t.date && dayKey(t.date) === selectedDay) : [];
  const visibleTrades = periodTrades.filter(t => {
    const matchesFilter = filter === 'All' || (filter === 'Open' && t.isOpen) || (filter === 'Pending' && t.isPending) || (filter === 'Closed' && !t.isOpen) || t.resultLabel === filter;
    return matchesFilter && (!selectedDay || (t.date && dayKey(t.date) === selectedDay));
  });
  const dayInfo = selectedDay ? periodSummary.byDay.get(selectedDay) : null;
  const calendarCells = useMemo(() => {
    const first = new Date(calendarMonth.getFullYear(), calendarMonth.getMonth(), 1);
    const start = new Date(first); start.setDate(1 - first.getDay());
    return Array.from({ length: 42 }, (_, i) => { const d = new Date(start); d.setDate(start.getDate() + i); return d; });
  }, [calendarMonth]);
  const choosePeriod = key => { setPeriod(key); setSelectedDay(''); setFilter('All'); if (key !== 'ALL') { const [y, m] = key.split('-').map(Number); setCalendarMonth(new Date(y, m - 1, 1)); } };
  const shiftMonth = delta => { const next = new Date(calendarMonth.getFullYear(), calendarMonth.getMonth() + delta, 1); setCalendarMonth(next); setPeriod(monthKeyOf(next)); setSelectedDay(''); setFilter('All'); };

  const [editId, setEditId] = useState(null);
  const [editForm, setEditForm] = useState({ entry: '', sl: '', tp1: '', tp2: '', exitPrice: '', note: '' });
  const [editError, setEditError] = useState('');
  const setEdit = k => e => setEditForm(f => ({ ...f, [k]: e.target.value }));
  const startEdit = t => { setEditId(t.id); setEditError(''); setEditForm({ entry: t.entry ?? '', sl: t.sl ?? '', tp1: t.tp1 ?? '', tp2: t.tp2 ?? '', exitPrice: t.exitPrice ?? '', note: t.note ?? t.reason ?? '' }); };
  const saveEdit = async t => {
    setBusyId(t.id); setEditError('');
    try {
      const body = { entry: editForm.entry, sl: editForm.sl, tp1: editForm.tp1, tp2: editForm.tp2, note: editForm.note };
      if (!t.isOpen && String(editForm.exitPrice) !== String(t.exitPrice ?? '')) body.exitPrice = editForm.exitPrice;
      const res = await updateHistoryLevels(t.id, body);
      setEditId(null); await load(true);
      if (res?.warnings?.length) window.alert(res.warnings.join('\n'));
    } catch (e) { setEditError(e?.message || 'Could not save the correction.'); }
    finally { setBusyId(null); }
  };
  const runAction = async (id, action) => { setBusyId(id); try { await action(); await load(true); } catch (e) { setError(e?.message || 'The trade action failed.'); window.scrollTo({ top: 0, behavior: 'smooth' }); } finally { setBusyId(null); } };
  const closeTrade = async (trade, result) => {
    if (trade.isPending && !window.confirm(`This trade is ${trade.status}. The candle has not closed, so the outcome is not confirmed. Close it anyway?`)) return;
    if (result === 'BE') return runAction(trade.id, () => closeHistoryTrade(trade.id, { result, exitPrice: trade.entry, pnlR: 0 }));
    const exitPrice = result === 'WIN' ? (trade.tp1 ?? trade.entry) : (trade.sl ?? trade.entry);
    return runAction(trade.id, () => closeHistoryTrade(trade.id, { result, exitPrice, pnlR: calcPnlR(trade, result, exitPrice) }));
  };
  const cancelTrade = trade => { if (!window.confirm('Cancel this trade? It will not count as a win or loss.')) return; return runAction(trade.id, () => cancelHistoryTrade(trade.id)); };
  const deleteTrade = trade => { if (!window.confirm('Permanently delete this trade? This cannot be undone.')) return; return runAction(trade.id, () => deleteHistoryTrade(trade.id)); };
  const deleteDayTrades = async () => {
    const dayTrades = dayDeleteTrades; setConfirmDayDelete(false);
    if (!dayTrades.length) return;
    setError(''); let failed = '';
    for (const t of dayTrades) { try { await deleteHistoryTrade(t.id); } catch (e) { failed = e?.message || 'Delete failed.'; break; } }
    setSelectedDay('');
    if (failed) { setError(failed); window.scrollTo({ top: 0, behavior: 'smooth' }); }
    await load(true);
  };
  const cleanDuplicates = async () => {
    if (!window.confirm('Clean duplicate history records?')) return;
    try { const result = await cleanHistoryDuplicates(); window.alert(`Removed ${result?.removed ?? 0} duplicate records.`); await load(true); }
    catch (e) { setError(e?.message || 'Duplicate cleanup failed.'); }
  };
  const submitManual = async event => {
    event.preventDefault();
    const f = addForm; const symbol = String(f.symbol || '').trim().toUpperCase();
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
      await createHistoryTrade({ id: `MANUAL-${symbol}-${Date.now()}`, symbol, direction: f.side, side: f.side, entry, sl, tp1, tp2, status: 'CONFIRMED', validatedStatus: 'CONFIRMED', signalOrigin: 'MANUAL', source: 'manual', manual: true, note: f.notes || null, createdAt: when.toISOString(), aiExplanation: f.notes || 'Manually recorded setup' });
      setAddForm(emptyAdd); setShowAdd(false); await load(true);
    } catch (e) { setAddError(e?.message || 'Could not save the setup.'); }
    finally { setAddBusy(false); }
  };
  const recordExit = async trade => {
    const r = signedR(trade, exitPrice);
    if (r === null) { setError('Enter a valid exit price.'); return; }
    setBusyId(trade.id);
    try { await closeHistoryTrade(trade.id, { exitPrice: Number(exitPrice), pnlR: r }); setExitFor(null); setExitPrice(''); await load(true); }
    catch (e) { setError(e?.message || 'Could not record the exit.'); }
    finally { setBusyId(null); }
  };
  const toneForStatus = t => t.isPending ? 'amber' : t.status === 'CONFIRMED' ? 'green' : t.status === 'INVALIDATED' ? 'red' : t.status === 'TESTING' ? 'amber' : 'violet';
  const monthLabel = calendarMonth.toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
  const btnDark = 'inline-flex min-h-10 items-center gap-2 rounded-full bg-white px-4 text-[12px] font-extrabold text-slate-950 transition hover:bg-slate-100';
  const btnGhostDark = 'inline-flex min-h-10 items-center gap-2 rounded-full border border-white/20 bg-white/5 px-4 text-[12px] font-bold transition hover:bg-white/10 disabled:opacity-60';
  const btnLight = 'inline-flex min-h-9 items-center gap-1.5 rounded-full border border-slate-200 bg-white px-3.5 text-[11px] font-extrabold text-slate-700 transition hover:border-slate-950 hover:text-slate-950 disabled:opacity-50';

  return <div className="mx-auto w-full max-w-[1440px] space-y-5 pb-8 text-slate-800">
    <header className="relative overflow-hidden rounded-[32px] bg-slate-950 px-6 py-8 shadow-[0_24px_60px_rgba(15,23,42,.22)] sm:px-9 sm:py-10" style={{ color: '#ffffff' }}>
      <div className="pointer-events-none absolute -right-20 -top-32 h-72 w-72 rounded-full bg-white/10 blur-3xl" />
      <div className="relative flex flex-col gap-6 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <div className="mb-3 flex items-center gap-2 text-[10px] font-extrabold uppercase tracking-[.24em]" style={{ color: 'rgba(255,255,255,.55)' }}><Activity size={14}/> Performance journal</div>
          <h1 className="text-[34px] font-extrabold leading-none tracking-tight sm:text-[42px]" style={{ color: '#ffffff' }}>Trade history</h1>
          <p className="mt-3 max-w-xl text-[13px] leading-relaxed" style={{ color: 'rgba(255,255,255,.62)' }}>Every tracked setup, its outcome and its R result, by day and by month.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={() => { setShowAdd(v => !v); setAddError(''); }} aria-expanded={showAdd} className={btnDark}><Plus size={14}/> Add trade</button>
          <button type="button" onClick={() => load()} disabled={refreshing} className={btnGhostDark} style={{ color: '#ffffff' }}><RefreshCw size={14} className={refreshing ? 'animate-spin' : ''}/> Refresh</button>
          <button type="button" onClick={cleanDuplicates} className={btnGhostDark} style={{ color: '#ffffff' }}><Trash2 size={14}/> Clean duplicates</button>
        </div>
      </div>
    </header>

    {error && <div role="alert" className="flex items-start gap-3 rounded-[24px] border border-rose-200 bg-rose-50 px-5 py-4 text-[12px] font-semibold text-rose-800"><ShieldAlert size={17} className="mt-0.5 shrink-0"/><span className="min-w-0 break-words">{error}</span><button type="button" onClick={() => setError('')} aria-label="Dismiss error" className="ml-auto rounded-full p-1 hover:bg-rose-100"><XCircle size={16}/></button></div>}

    {showAdd && <form onSubmit={submitManual} className={`${cardCls} p-6 sm:p-7`}>
      <p className={eyebrowCls}>Manual entry</p>
      <h2 className="mt-2 text-[22px] font-extrabold tracking-tight text-slate-950">Add trade</h2>
      <p className="mt-1 text-[12px] text-slate-500">After saving, use Mark win, Mark loss or Cancel on the trade record.</p>
      <div className="mt-6 grid grid-cols-2 gap-4 lg:grid-cols-4">
        <Field label="Symbol"><select value={addForm.symbol} onChange={setField('symbol')} className={inputCls}>{Object.keys(DECIMALS).map(s => <option key={s} value={s}>{s}</option>)}</select></Field>
        <Field label="Direction"><select value={addForm.side} onChange={setField('side')} className={inputCls}><option value="BUY">Buy</option><option value="SELL">Sell</option></select></Field>
        <Field label="Entry"><input type="number" step="any" placeholder="e.g. 67250.00" value={addForm.entry} onChange={setField('entry')} className={inputCls}/></Field>
        <Field label="Stop loss"><input type="number" step="any" placeholder="e.g. 66800.00" value={addForm.sl} onChange={setField('sl')} className={inputCls}/></Field>
        <Field label="Target 1"><input type="number" step="any" placeholder="e.g. 68100.00" value={addForm.tp1} onChange={setField('tp1')} className={inputCls}/></Field>
        <Field label="Target 2 (optional)"><input type="number" step="any" placeholder="Optional" value={addForm.tp2} onChange={setField('tp2')} className={inputCls}/></Field>
        <Field label="Date and time"><input type="datetime-local" max={nowLocal()} value={addForm.when} onChange={setField('when')} className={inputCls}/></Field>
        <Field label="Notes (optional)"><input type="text" placeholder="Add a note" value={addForm.notes} onChange={setField('notes')} className={inputCls}/></Field>
      </div>
      {addError && <p role="alert" className="mt-4 text-[12px] font-semibold text-rose-700">{addError}</p>}
      <div className="mt-6 flex flex-wrap gap-2">
        <button type="submit" disabled={addBusy} className="inline-flex min-h-11 items-center gap-2 rounded-full bg-slate-950 px-5 text-[12px] font-extrabold text-white transition hover:bg-slate-800 disabled:opacity-50"><Save size={14}/> {addBusy ? 'Saving…' : 'Save trade'}</button>
        <button type="button" onClick={() => { setShowAdd(false); setAddForm(emptyAdd); setAddError(''); }} className="min-h-11 rounded-full border border-slate-200 bg-white px-5 text-[12px] font-extrabold text-slate-700">Close</button>
      </div>
    </form>}

    <section className={`${cardCls} p-6 sm:p-7`}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div><p className={eyebrowCls}>Period</p><h2 className="mt-2 text-[22px] font-extrabold tracking-tight text-slate-950">{periodLabel}</h2><p className="mt-1 text-[12px] text-slate-500">Everything below follows this choice.</p></div>
        <span className="rounded-full border border-slate-200 bg-slate-50 px-3.5 py-1.5 text-[11px] font-extrabold text-slate-700">Showing: {periodLabel}</span>
      </div>
      <button type="button" onClick={() => setPeriodOpen(true)} className="mt-5 flex w-full items-center justify-between rounded-2xl border border-slate-200 bg-white px-5 py-4 text-[14px] font-extrabold text-slate-950 shadow-sm transition hover:border-slate-950"><span>{periodLabel}</span><span className="text-slate-400">▾</span></button>
      {periodOpen && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-950/50 p-3 backdrop-blur-sm sm:items-center" onClick={() => setPeriodOpen(false)}>
          <div className="w-full max-w-sm overflow-hidden rounded-[28px] bg-white shadow-2xl" onClick={e => e.stopPropagation()}>
            <div className="border-b border-slate-100 px-6 py-5"><p className={eyebrowCls}>Choose period</p></div>
            <div className="max-h-[60vh] overflow-y-auto p-3">
              {[{ key: 'ALL', label: 'Overall', count: trades.length }, ...periodChoices.map(m => ({ key: m.key, label: monthLabelOf(m.key), count: m.count }))].map(opt => (
                <button key={opt.key} type="button" onClick={() => { choosePeriod(opt.key); setPeriodOpen(false); }} className={`flex w-full items-center justify-between rounded-2xl px-4 py-3.5 text-left text-[13px] font-bold transition ${period === opt.key ? 'bg-slate-950' : 'text-slate-800 hover:bg-slate-50'}`} style={period === opt.key ? { color: '#ffffff' } : undefined}>
                  <span>{opt.label}</span><span className="text-[11px]" style={period === opt.key ? { color: 'rgba(255,255,255,.6)' } : { color: '#94a3b8' }}>{opt.count} trades</span>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}
    </section>

    <section className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6">
      <Metric label="Trades" value={stats.total} note={periodLabel} icon={BarChart3}/>
      <Metric label="Open" value={stats.open} note={`${periodSummary.pending} pending confirmation`} icon={Clock3}/>
      <Metric label="Win rate" value={`${stats.winRate}%`} note={`${periodSummary.wins} wins · ${periodSummary.losses} losses`} icon={Trophy}/>
      <Metric label="Net result" value={`${stats.net}R`} note="Closed trades" icon={Target}/>
      <Metric label="Green days" value={periodSummary.green} note="Days in profit" icon={ArrowUpRight}/>
      <Metric label="Red days" value={periodSummary.red} note="Days in loss" icon={ArrowDownRight}/>
    </section>

    <section className={`${cardCls} flex flex-wrap items-center justify-between gap-4 p-6 sm:p-7`}>
      <div className="flex items-center gap-4">
        <span className="grid h-12 w-12 place-items-center rounded-full bg-slate-950" style={{ color: '#ffffff' }}><CalendarDays size={20}/></span>
        <div><p className={eyebrowCls}>Weekly performance</p><p className="mt-1 text-[13px] font-medium text-slate-500">Week-by-week results, risk metrics and drawdown analysis.</p></div>
      </div>
      <button type="button" onClick={() => navigate('/weekly-performance')} className="inline-flex min-h-11 items-center gap-2 rounded-full bg-slate-950 px-5 text-[12px] font-extrabold transition hover:bg-slate-800" style={{ color: '#ffffff' }}>Open weekly performance <ArrowUpRight size={15}/></button>
    </section>

    <section className="grid gap-4 xl:grid-cols-[minmax(0,1.35fr)_minmax(300px,.8fr)]">
      <div className="overflow-hidden rounded-[28px] border border-slate-200/80 bg-white shadow-[0_20px_50px_rgba(15,23,42,.06)]">
        <div className="border-b border-slate-100 px-5 pb-5 pt-6 sm:px-7">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div><p className={eyebrowCls}>Trading calendar</p><h2 className="mt-2 text-[28px] font-extrabold leading-none tracking-tight text-slate-950">{monthLabel}</h2><p className="mt-2 text-[12px] font-medium text-slate-500">Select a day to review its trades.</p></div>
            <div className="flex items-center gap-2">
              <button type="button" aria-label="Previous month" onClick={() => shiftMonth(-1)} className="grid h-10 w-10 place-items-center rounded-full border border-slate-200 bg-white text-slate-700 shadow-sm transition hover:border-slate-900 hover:bg-slate-950 hover:text-white"><ChevronLeft size={17}/></button>
              <button type="button" aria-label="Next month" onClick={() => shiftMonth(1)} className="grid h-10 w-10 place-items-center rounded-full border border-slate-200 bg-white text-slate-700 shadow-sm transition hover:border-slate-900 hover:bg-slate-950 hover:text-white"><ChevronRight size={17}/></button>
            </div>
          </div>
          <div className="mt-6 grid grid-cols-3 divide-x divide-slate-100 rounded-2xl border border-slate-100 bg-slate-50/70 py-3 text-center">
            <div><p className="text-[18px] font-extrabold tabular-nums text-emerald-700">{calendarSummary.green}</p><p className="text-[9px] font-extrabold uppercase tracking-[.16em] text-slate-400">Green days</p></div>
            <div><p className="text-[18px] font-extrabold tabular-nums text-rose-700">{calendarSummary.red}</p><p className="text-[9px] font-extrabold uppercase tracking-[.16em] text-slate-400">Red days</p></div>
            <div><p className="text-[18px] font-extrabold tabular-nums text-slate-900">{calendarSummary.total}</p><p className="text-[9px] font-extrabold uppercase tracking-[.16em] text-slate-400">All trades</p></div>
          </div>
          {selectedDay && <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
            <span className="text-[11px] font-bold text-slate-500">{dayLabelOf(selectedDay)}</span>
            <div className="flex items-center gap-2">
              <button type="button" onClick={() => setSelectedDay('')} className="rounded-full border border-slate-200 bg-white px-3.5 py-2 text-[11px] font-extrabold text-slate-700">Deselect</button>
              <button type="button" onClick={() => setConfirmDayDelete(true)} className="rounded-full border border-rose-200 bg-white px-3.5 py-2 text-[11px] font-extrabold text-rose-700 hover:bg-rose-50">Delete day's trades</button>
            </div>
          </div>}
        </div>
        <div className="px-4 py-5 sm:px-6">
          <div className="grid grid-cols-7 gap-1.5 sm:gap-2">
            {['Sun','Mon','Tue','Wed','Thu','Fri','Sat'].map(d => <div key={d} className="pb-2 text-center text-[9px] font-extrabold uppercase tracking-[.18em] text-slate-400">{d}</div>)}
            {calendarCells.map(d => {
              const key = dayKey(d), info = calendarSummary.byDay.get(key), tone = toneOfDay(info);
              const inMonth = d.getMonth() === calendarMonth.getMonth(), active = selectedDay === key;
              const isToday = key === dayKey(new Date());
              const cls = active ? 'border-slate-950 bg-slate-950 shadow-[0_12px_28px_rgba(15,23,42,.25)]' : tone ? DAY_TONE[tone] : 'border-transparent bg-transparent text-slate-400 hover:border-slate-200 hover:bg-slate-50';
              const sub = info ? (info.closed ? `${info.net > 0 ? '+' : ''}${info.net.toFixed(2)}R` : `${info.open} open`) : '';
              return <button key={key} type="button" onClick={() => setSelectedDay(active ? '' : key)} disabled={!info} aria-label={`${dayLabelOf(key)}${info ? `, ${info.total} trades` : ', no trades'}`} className={`relative flex min-h-[58px] flex-col items-center justify-center rounded-2xl border px-1 py-2 transition sm:min-h-[68px] ${cls} ${inMonth ? '' : 'opacity-30'} disabled:cursor-default`} style={active ? { color: '#ffffff' } : undefined}>
                <span className="text-[13px] font-extrabold leading-none tabular-nums" style={active ? { color: '#ffffff' } : undefined}>{d.getDate()}</span>
                {info ? <><span className={`mt-2 h-1.5 w-1.5 rounded-full ${active ? 'bg-white' : DAY_DOT[tone]}`} /><span className={`mt-1.5 text-[9px] font-extrabold tabular-nums ${tone === 'green' && !active ? 'text-emerald-700' : tone === 'red' && !active ? 'text-rose-700' : tone === 'open' && !active ? 'text-amber-700' : 'text-slate-500'}`} style={active ? { color: 'rgba(255,255,255,.82)' } : undefined}>{sub}</span></> : <span className="mt-2 h-1.5 w-1.5" />}
                {isToday && !active && <span className="absolute right-2 top-2 h-1.5 w-1.5 rounded-full bg-slate-950" />}
              </button>;
            })}
          </div>
          <div className="mt-5 flex flex-wrap items-center gap-x-5 gap-y-2 border-t border-slate-100 pt-4 text-[10px] font-bold text-slate-500">
            <span className="flex items-center gap-2"><i className="h-2 w-2 rounded-full bg-emerald-500"/> Profit</span>
            <span className="flex items-center gap-2"><i className="h-2 w-2 rounded-full bg-rose-500"/> Loss</span>
            <span className="flex items-center gap-2"><i className="h-2 w-2 rounded-full bg-amber-500"/> Open only</span>
            <span className="ml-auto flex items-center gap-2"><i className="h-1.5 w-1.5 rounded-full bg-slate-950"/> Today</span>
          </div>
        </div>
      </div>

      <aside className={`${cardCls} p-6 sm:p-7`}>
        <p className={eyebrowCls}>Overview</p>
        <h2 className="mt-2 text-[24px] font-extrabold tracking-tight text-slate-950">{periodLabel}</h2>
        <p className="mt-1 text-[12px] text-slate-500">Outcomes for the selected period</p>
        <div className="mt-7 space-y-6">
          <div>
            <div className="mb-2 flex justify-between text-[11px] font-bold"><span className="text-slate-500">Win / loss split</span><span className="text-slate-950">{periodSummary.wins}W · {periodSummary.losses}L</span></div>
            <div className="flex h-1.5 overflow-hidden rounded-full bg-slate-100"><div className="bg-emerald-500 transition-all" style={{ width: `${periodSummary.wins + periodSummary.losses ? periodSummary.wins / (periodSummary.wins + periodSummary.losses) * 100 : 0}%` }}/><div className="bg-rose-500" style={{ width: `${periodSummary.wins + periodSummary.losses ? periodSummary.losses / (periodSummary.wins + periodSummary.losses) * 100 : 0}%` }}/></div>
          </div>
          <div className="grid grid-cols-2 divide-x divide-slate-100 rounded-2xl border border-slate-100 bg-slate-50/70 py-4 text-center">
            <div><p className="text-[26px] font-extrabold leading-none text-emerald-700">{periodSummary.green}</p><p className="mt-2 text-[9px] font-extrabold uppercase tracking-[.16em] text-slate-400">Green days</p></div>
            <div><p className="text-[26px] font-extrabold leading-none text-rose-700">{periodSummary.red}</p><p className="mt-2 text-[9px] font-extrabold uppercase tracking-[.16em] text-slate-400">Red days</p></div>
          </div>
          <div className="rounded-2xl bg-slate-950 p-5 text-[12px] leading-relaxed" style={{ color: 'rgba(255,255,255,.72)' }}>
            <p className="flex items-center gap-2 font-extrabold" style={{ color: '#ffffff' }}><Wallet size={15}/> How to read this</p>
            <p className="mt-2" style={{ color: 'rgba(255,255,255,.72)' }}>A day is green or red by its net R from closed trades. Pending trades stay open until candle-close validation resolves.</p>
          </div>
        </div>
      </aside>
    </section>

    <section className={`${cardCls} overflow-hidden`}>
      {selectedDay && dayInfo && <div className="border-b border-slate-100 bg-slate-50/70 px-6 py-6 sm:px-7">
        <p className={eyebrowCls}>Selected day</p>
        <h3 className="mt-2 text-[22px] font-extrabold tracking-tight text-slate-950">{dayLabelOf(selectedDay)}</h3>
        <div className="mt-4 grid grid-cols-2 gap-2 text-[11px] font-bold sm:grid-cols-4">
          <span className="rounded-2xl border border-slate-200 bg-white px-4 py-3 text-slate-700">{dayInfo.total} trades</span>
          <span className="rounded-2xl border border-slate-200 bg-white px-4 py-3 text-slate-700">{dayInfo.wins}W · {dayInfo.losses}L · {dayInfo.open} open</span>
          <span className={`rounded-2xl border px-4 py-3 ${dayInfo.closed && dayInfo.net > 0 ? 'border-emerald-200 bg-emerald-50 text-emerald-800' : dayInfo.closed && dayInfo.net < 0 ? 'border-rose-200 bg-rose-50 text-rose-800' : 'border-slate-200 bg-white text-slate-700'}`}>Net {dayInfo.net.toFixed(2)}R</span>
          <span className="rounded-2xl border border-slate-200 bg-white px-4 py-3 text-slate-700">{dayInfo.closed && dayInfo.net > 0 ? 'Green day' : dayInfo.closed && dayInfo.net < 0 ? 'Red day' : dayInfo.closed ? 'Break-even day' : 'Still open'}</span>
        </div>
      </div>}
      <div className="border-b border-slate-100 px-6 py-6 sm:px-7">
        <p className={eyebrowCls}>Records</p>
        <h2 className="mt-2 flex items-center gap-2 text-[24px] font-extrabold tracking-tight text-slate-950"><Filter size={18} className="text-slate-400"/> Trade records</h2>
        <p className="mt-1 text-[12px] text-slate-500">{selectedDay ? 'Trades for the selected day' : `${periodLabel}, newest first`} · {visibleTrades.length} shown of {periodTrades.length}</p>
        <div className="mt-5 flex gap-2 overflow-x-auto pb-1">{filters.map(([key, count]) => <button key={key} type="button" onClick={() => setFilter(key)} className={`shrink-0 rounded-full border px-4 py-2.5 text-[11px] font-extrabold transition ${filter === key ? 'border-slate-950 bg-slate-950 shadow-[0_10px_24px_rgba(15,23,42,.2)]' : 'border-slate-200 bg-white text-slate-600 hover:border-slate-400'}`} style={filter === key ? { color: '#ffffff' } : undefined}>{key}<span className={`ml-2 rounded-full px-1.5 py-0.5 text-[10px] ${filter === key ? 'bg-white/15' : 'bg-slate-100 text-slate-500'}`} style={filter === key ? { color: '#ffffff' } : undefined}>{count}</span></button>)}</div>
      </div>

      <div className="grid grid-cols-1 gap-4 bg-slate-50/50 p-4 sm:p-5 md:grid-cols-2">
        {loading && <div className="px-5 py-12 text-center text-[12px] font-semibold text-slate-500">Loading trade records…</div>}
        {!loading && visibleTrades.length === 0 && <div className="rounded-[24px] border border-slate-200 bg-white px-5 py-14 text-center md:col-span-2"><span className="mx-auto grid h-12 w-12 place-items-center rounded-full bg-slate-950" style={{ color: '#ffffff' }}><CalendarDays size={20}/></span><h3 className="mt-4 text-[16px] font-extrabold text-slate-950">No trades to display</h3><p className="mx-auto mt-1 max-w-sm text-[12px] leading-relaxed text-slate-500">{selectedDay ? `There are no matching records for ${dayLabelOf(selectedDay)}.` : filter === 'All' ? `${period === 'ALL' ? 'No trades recorded yet.' : `No trades recorded in ${periodLabel}.`}` : `No ${filter.toLowerCase()} records in this period.`}</p></div>}
        {visibleTrades.map(t => {
          const isLong = t.side === 'LONG';
          const resultTone = t.resultLabel === 'WIN' ? 'green' : t.resultLabel === 'LOSS' ? 'red' : 'blue';
          const score = t.scoreTotal == null ? '—' : `${t.scoreTotal}/${t.scoreMax}`;
          return <article key={t.id ?? `${t.symbol}-${t.entry}-${t.date?.getTime()}`} className="relative overflow-hidden rounded-[24px] border border-slate-200/80 bg-white p-5 shadow-[0_16px_40px_rgba(15,23,42,.05)] transition hover:shadow-[0_20px_50px_rgba(15,23,42,.08)]">
            {t.isOpen && <div className="absolute inset-x-0 top-0 h-1 bg-slate-950" />}
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="flex min-w-0 flex-wrap items-center gap-2">
                <span className="text-[18px] font-extrabold tracking-tight text-slate-950">{t.symbol || 'Unknown'}</span>
                <Pill tone={isLong ? 'green' : t.side === 'SHORT' ? 'red' : 'slate'}>{isLong ? <><ArrowUpRight size={11} className="mr-1"/> LONG</> : t.side === 'SHORT' ? <><ArrowDownRight size={11} className="mr-1"/> SHORT</> : 'DIRECTION —'}</Pill>
                <Pill tone={toneForStatus(t)}>{t.isPending ? t.status.replace('PENDING_', 'PENDING ') : t.status}</Pill>
                <Pill tone={resultTone}>{t.resultLabel}</Pill>
              </div>
              <div className="text-right"><p className="text-[9px] font-extrabold uppercase tracking-[.18em] text-slate-400">Recorded</p><p className="mt-1 text-[11px] font-bold text-slate-600">{t.date ? t.date.toLocaleString(undefined, { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : 'Date unavailable'}</p></div>
            </div>
            <div className="mt-5 grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-5">
              {[['Entry', money(t.symbol, t.entry)], ['Stop loss', money(t.symbol, t.sl)], ['Target 1', money(t.symbol, t.tp1)], ['Gemini score', score], ['Risk / reward', t.rr != null ? `${t.rr}R` : '—']].map(([label, value], i) => <div key={label} className="min-w-0 rounded-2xl border border-slate-100 bg-slate-50/70 px-3 py-3"><p className="text-[9px] font-extrabold uppercase tracking-[.14em] text-slate-400">{label}</p><p className={`mt-1.5 truncate text-[13px] font-extrabold tabular-nums ${i === 1 ? 'text-rose-700' : i === 2 ? 'text-emerald-700' : 'text-slate-950'}`}>{value}</p></div>)}
            </div>
            {(t.activeZone?.name || t.signalType || t.alertType) && <div className="mt-3 flex flex-wrap gap-2 text-[10px] font-semibold text-slate-500">{t.activeZone?.name && <span className="rounded-full border border-slate-200 bg-white px-2.5 py-1">Zone: {t.activeZone.name}</span>}{t.signalType && <span className="rounded-full border border-slate-200 bg-white px-2.5 py-1">{t.signalType}</span>}{t.alertType && t.alertType !== 'NO ALERT' && <span className="rounded-full border border-amber-200 bg-amber-50 px-2.5 py-1 text-amber-800">{t.alertType}</span>}</div>}
            {(t.note || t.reason) && editId !== t.id && <div className="mt-3 max-h-36 overflow-y-auto overscroll-contain whitespace-pre-wrap break-words rounded-2xl bg-slate-50 px-4 py-3 text-[12px] leading-relaxed text-slate-700"><b>Note:</b> {t.note || t.reason}</div>}
            {editId === t.id && (
              <div className="mt-4 space-y-4 rounded-[20px] border border-slate-200 bg-slate-50/70 p-4" onClick={e => e.stopPropagation()}>
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                  <Field label="Entry"><input type="number" step="any" value={editForm.entry} onChange={setEdit('entry')} className={inputCls} /></Field>
                  <Field label="Stop loss"><input type="number" step="any" value={editForm.sl} onChange={setEdit('sl')} className={inputCls} /></Field>
                  <Field label="Target 1"><input type="number" step="any" value={editForm.tp1} onChange={setEdit('tp1')} className={inputCls} /></Field>
                  <Field label="Target 2"><input type="number" step="any" value={editForm.tp2} onChange={setEdit('tp2')} className={inputCls} /></Field>
                </div>
                {!t.isOpen && <Field label="Exit price"><input type="number" step="any" value={editForm.exitPrice} onChange={setEdit('exitPrice')} className={inputCls} /></Field>}
                <Field label="Note"><textarea rows={4} value={editForm.note} onChange={setEdit('note')} className={`${inputCls} min-h-24 resize-y py-3 font-medium`} /></Field>
                {editError && <p className="text-[11px] font-bold text-rose-700">{editError}</p>}
                <div className="flex flex-wrap gap-2">
                  <button type="button" disabled={busyId === t.id} onClick={() => saveEdit(t)} className="inline-flex min-h-10 items-center gap-1.5 rounded-full bg-slate-950 px-4 text-[11px] font-extrabold disabled:opacity-50" style={{ color: '#ffffff' }}><Save size={13}/> Save correction</button>
                  <button type="button" onClick={() => setEditId(null)} className={btnLight}>Cancel</button>
                </div>
              </div>
            )}
            {t.isPending && <p className="mt-3 flex items-center gap-2 text-[11px] font-semibold text-amber-800"><Clock3 size={13}/> Wick touched SL/TP; awaiting candle-close validation. The trade is still being tracked.</p>}
            {!t.isOpen && <p className="mt-4 text-[12px] font-extrabold text-slate-950">Result: {t.resultLabel} · {Number(t.pnlR ?? 0).toFixed(2)}R{t.exitPrice != null ? ` · exit ${money(t.symbol, t.exitPrice)}` : ''}</p>}
            {t.isOpen && exitFor === t.id && <div className="mt-4 flex flex-wrap items-end gap-3 rounded-[20px] bg-slate-50 p-4"><Field label="Exit price"><input type="number" step="any" value={exitPrice} onChange={e => setExitPrice(e.target.value)} className={inputCls} /></Field><span className="pb-3 text-[11px] font-bold text-slate-600">R: {signedR(t, exitPrice) ?? '—'}</span><button type="button" disabled={busyId === t.id} onClick={() => recordExit(t)} className="inline-flex min-h-11 items-center rounded-full bg-slate-950 px-4 text-[11px] font-extrabold disabled:opacity-50" style={{ color: '#ffffff' }}>Save exit</button></div>}
            <div className="mt-5 flex flex-wrap items-center gap-2 border-t border-slate-100 pt-4">
              {t.isOpen && <button type="button" onClick={() => { setExitFor(exitFor === t.id ? null : t.id); setExitPrice(''); }} className={btnLight}>Record exit</button>}
              {t.isOpen && <button type="button" onClick={() => setAdvisorTrade(t)} className="min-h-9 rounded-full bg-slate-950 px-3.5 text-[11px] font-extrabold transition hover:bg-slate-800" style={{ color: '#ffffff' }}>Ask Gemini</button>}
              {t.isOpen && <button type="button" disabled={reviewing === t.id} onClick={() => runReview(t)} className={btnLight}>{reviewing === t.id ? 'Reviewing…' : 'Review now'}</button>}
              {t.isOpen && reviewNote[t.id] && <span className="self-center text-[11px] font-bold text-slate-600">{reviewNote[t.id]}</span>}
              <div className="contents" onClick={e => e.stopPropagation()}>
              {t.isOpen && <><button type="button" disabled={busyId === t.id} onClick={() => closeTrade(t, 'BE')} className={btnLight}>Move to BE</button>
              <button type="button" disabled={busyId === t.id} onClick={() => closeTrade(t, 'WIN')} className="inline-flex min-h-9 items-center gap-1.5 rounded-full bg-emerald-600 px-3.5 text-[11px] font-extrabold transition hover:bg-emerald-700 disabled:opacity-50" style={{ color: '#ffffff' }}><Check size={13}/> Mark win</button>
              <button type="button" disabled={busyId === t.id} onClick={() => closeTrade(t, 'LOSS')} className="inline-flex min-h-9 items-center gap-1.5 rounded-full border border-rose-200 bg-white px-3.5 text-[11px] font-extrabold text-rose-700 transition hover:bg-rose-50 disabled:opacity-50"><XCircle size={13}/> Mark loss</button>
              <button type="button" disabled={busyId === t.id} onClick={() => cancelTrade(t)} className={btnLight}>Cancel</button></>}
              </div>
              <button type="button" onClick={() => startEdit(t)} className={btnLight}>Edit</button>
              <button type="button" onClick={() => setDetailId(t.id)} className={`${btnLight} ml-auto`}>Details</button>
              <button type="button" disabled={busyId === t.id} onClick={() => deleteTrade(t)} className="inline-flex min-h-9 items-center gap-1.5 rounded-full px-3 text-[11px] font-bold text-slate-400 transition hover:bg-rose-50 hover:text-rose-700 disabled:opacity-50"><Trash2 size={13}/> Delete</button>
              {busyId === t.id && <span className="text-[10px] font-semibold text-slate-400">Updating…</span>}
            </div>
          </article>;
        })}
      </div>
      <div className="border-t border-slate-100 px-6 py-4 text-[11px] leading-relaxed text-slate-500 sm:px-7">Trade outcomes and scores are displayed as recorded by the backend. A pending status means price has touched a level intrabar but candle-close confirmation is still outstanding.</div>
    </section>

    {advisorTrade && <TradeAdvisorModal trade={advisorTrade} onClose={() => setAdvisorTrade(null)} />}
    {detailTrade && (
      <TradeDetailModal trade={detailTrade} busy={busyId === detailTrade.id} onClose={() => setDetailId(null)}
        onBE={() => { setDetailId(null); closeTrade(detailTrade, 'BE'); }}
        onWin={() => { setDetailId(null); closeTrade(detailTrade, 'WIN'); }}
        onLoss={() => { setDetailId(null); closeTrade(detailTrade, 'LOSS'); }}
        onCancel={() => { setDetailId(null); cancelTrade(detailTrade); }}
        onRecordExit={() => { setDetailId(null); setExitFor(detailTrade.id); setExitPrice(''); }}
        onAskGemini={() => { setDetailId(null); setAdvisorTrade(detailTrade); }} />
    )}
    {confirmDayDelete && selectedDay && (
      <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-950/50 p-0 backdrop-blur-sm sm:items-center sm:p-4" onClick={() => setConfirmDayDelete(false)} role="dialog" aria-modal="true" aria-label="Delete day's trades">
        <div className="w-full max-w-md overflow-hidden rounded-t-[28px] bg-white shadow-2xl sm:rounded-[28px]" onClick={e => e.stopPropagation()}>
          <div className="px-6 py-6">
            <p className="text-[10px] font-extrabold uppercase tracking-[.22em] text-rose-600">Permanent delete</p>
            <h3 className="mt-2 text-[20px] font-extrabold tracking-tight text-slate-950">Delete {dayDeleteTrades.length} trade{dayDeleteTrades.length === 1 ? '' : 's'} on {dayLabelOf(selectedDay)}?</h3>
            <p className="mt-2 text-[12px] text-slate-500">This removes these trades from your history. It cannot be undone.</p>
            {dayDeleteTrades.length > 0 && <ul className="mt-4 max-h-48 space-y-1.5 overflow-y-auto rounded-2xl bg-slate-50 p-4 text-[12px] text-slate-700">{dayDeleteTrades.map(t => <li key={t.id} className="flex items-center justify-between gap-3"><span className="font-bold">{t.symbol} · {t.side === 'SHORT' ? 'SHORT' : 'LONG'}</span><span className="text-slate-500">{t.resultLabel}</span></li>)}</ul>}
          </div>
          <div className="flex justify-end gap-2 border-t border-slate-100 px-6 py-4">
            <button type="button" onClick={() => setConfirmDayDelete(false)} className="min-h-11 rounded-full border border-slate-200 bg-white px-5 text-[12px] font-extrabold text-slate-700">Cancel</button>
            <button type="button" onClick={deleteDayTrades} disabled={dayDeleteTrades.length === 0} className="min-h-11 rounded-full bg-rose-600 px-5 text-[12px] font-extrabold disabled:opacity-50" style={{ color: '#ffffff' }}>Delete trades</button>
          </div>
        </div>
      </div>
    )}
  </div>;
}
