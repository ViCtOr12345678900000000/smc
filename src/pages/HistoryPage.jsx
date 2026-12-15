import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  fetchHistory,
  addManualHistoryTrade,
  setHistoryTradeOutcome,
  closeHistoryTrade,
  beHistoryTrade,
  cancelHistoryTrade,
  deleteHistoryTrade,
  cleanHistoryDuplicates,
} from '../lib/api';
import { CalendarDays, ChevronLeft, ChevronRight, RefreshCw, Trash2, ShieldCheck } from 'lucide-react';
import {
  extractHistoryRows,
  formatNumber,
  formatSignedR,
  normalizeResult,
  parsePnlR,
  resolveTimestamp,
} from '../lib/tradeHelpers';

const MAX_MONTH = new Date(2030, 11, 1);
const CLOSED = new Set(['WIN', 'LOSS', 'BE']);

const dayKey = (d) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

function formatSelectedDayHeading(key) {
  const parts = String(key || '').split('-').map(Number);
  if (parts.length !== 3 || parts.some(Number.isNaN)) return key;
  const safeDate = new Date(parts[0], parts[1] - 1, parts[2], 12, 0, 0);
  return safeDate.toLocaleDateString(undefined, {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });
}

export default function HistoryPage() {
  const now = new Date();
  const [month, setMonth] = useState(new Date(now.getFullYear(), now.getMonth(), 1));
  const [selectedDay, setSelectedDay] = useState(dayKey(now));
  const [trades, setTrades] = useState([]);
  const [stats, setStats] = useState({});
  const [initialLoading, setInitialLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState('');
  const [filter, setFilter] = useState('ALL');
  const [exitDialog, setExitDialog] = useState(null);
  const [manualOpen, setManualOpen] = useState(false);
  const [outcomeDialog, setOutcomeDialog] = useState(null);
  const [manualForm, setManualForm] = useState({ symbol: 'XAUUSD', direction: 'BUY', entry: '', sl: '', tp1: '', tp2: '', tf: '4H', notes: '' });
  const [confirmDialog, setConfirmDialog] = useState(null);

  const load = useCallback(async ({ isBackground = false } = {}) => {
    if (!isBackground) setSyncing(true);
    setError('');
    try {
      const res = await fetchHistory();
      setTrades(extractHistoryRows(res));
      setStats(res?.stats || {});
    } catch (e) {
      setError(e.message || 'Could not load trading history.');
    } finally {
      setSyncing(false);
      setInitialLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
    const timer = setInterval(() => load({ isBackground: true }), 15000);
    const refreshOnFocus = () => {
      if (document.visibilityState === 'visible') load({ isBackground: true });
    };
    window.addEventListener('focus', refreshOnFocus);
    document.addEventListener('visibilitychange', refreshOnFocus);
    return () => {
      clearInterval(timer);
      window.removeEventListener('focus', refreshOnFocus);
      document.removeEventListener('visibilitychange', refreshOnFocus);
    };
  }, [load]);

  const closedTrades = useMemo(() => trades.filter((t) => CLOSED.has(normalizeResult(t))), [trades]);

  const activeTrades = useMemo(
    () =>
      trades
        .filter(
          (t) =>
            !CLOSED.has(normalizeResult(t)) &&
            (String(t.validatedStatus || t.status || '').toUpperCase() === 'CONFIRMED' || t.entry != null)
        )
        .sort((a, b) => resolveTimestamp(b) - resolveTimestamp(a)),
    [trades]
  );

  const byDay = useMemo(() => {
    const map = new Map();
    for (const trade of closedTrades) {
      const ts = resolveTimestamp(trade);
      if (!ts) continue;
      const date = new Date(ts);
      if (Number.isNaN(date.getTime())) continue;
      const key = dayKey(date);
      const item = map.get(key) || { trades: [], gains: 0, lossesR: 0, net: 0, wins: 0, losses: 0, be: 0 };
      const result = normalizeResult(trade);
      const rawR = parsePnlR(trade);
      const realizedR =
        rawR != null
          ? rawR
          : result === 'WIN'
          ? Math.abs(Number(trade.rr ?? trade.rrAchieved) || 0)
          : result === 'LOSS'
          ? -1
          : 0;
      item.trades.push(trade);
      if (realizedR > 0) {
        item.wins++;
        item.gains += realizedR;
      } else if (realizedR < 0) {
        item.losses++;
        item.lossesR += Math.abs(realizedR);
      } else {
        item.be++;
      }
      item.net = item.gains - item.lossesR;
      map.set(key, item);
    }
    return map;
  }, [closedTrades]);

  const monthDays = useMemo(() => {
    const first = new Date(month.getFullYear(), month.getMonth(), 1);
    const start = new Date(first);
    start.setDate(1 - first.getDay());
    return Array.from({ length: 42 }, (_, i) => {
      const d = new Date(start);
      d.setDate(start.getDate() + i);
      return d;
    });
  }, [month]);

  const selected = byDay.get(selectedDay);
  const todayResult = byDay.get(dayKey(now)) || { net: 0, wins: 0, losses: 0, be: 0, trades: [] };
  const dayTone = (item) => (!item ? 'none' : item.lossesR > item.gains ? 'red' : item.gains > item.lossesR ? 'green' : 'flat');

  const selectedTrades = useMemo(
    () =>
      (selected?.trades || [])
        .filter((t) => filter === 'ALL' || normalizeResult(t) === filter)
        .sort((a, b) => resolveTimestamp(b) - resolveTimestamp(a)),
    [selected, filter]
  );

  const monthSummary = useMemo(() => {
    let green = 0;
    let red = 0;
    let neutral = 0;
    let net = 0;
    let count = 0;
    const prefix = `${month.getFullYear()}-${String(month.getMonth() + 1).padStart(2, '0')}-`;
    for (const [key, item] of byDay) {
      if (key.startsWith(prefix)) {
        count++;
        net += item.net;
        if (item.lossesR > item.gains) red++;
        else if (item.gains > item.lossesR) green++;
        else neutral++;
      }
    }
    return { green, red, neutral, net, count };
  }, [byDay, month]);

  const moveMonth = (delta) =>
    setMonth((current) => {
      const next = new Date(current.getFullYear(), current.getMonth() + delta, 1);
      if (next > MAX_MONTH) return MAX_MONTH;
      if (next < new Date(2000, 0, 1)) return new Date(2000, 0, 1);
      return next;
    });

  const act = async (id, fn) => {
    setBusy(id);
    setError('');
    setNotice('');
    try {
      await fn();
      await load();
    } catch (e) {
      setError(e.message || 'Action failed.');
    } finally {
      setBusy('');
    }
  };

  const openExitDialog = (trade) => {
    setExitDialog({ trade, exitPrice: '' });
  };

  const submitExitDialog = async () => {
    if (!exitDialog) return;
    const { trade, exitPrice } = exitDialog;
    const parsedExit = Number(exitPrice);
    const originalStop = trade.initialSl ?? trade.originalSL ?? trade.sl;
    const risk = Math.abs(Number(trade.entry) - Number(originalStop));

    if (!Number.isFinite(parsedExit) || parsedExit <= 0) {
      setError('Enter a valid positive exit price.');
      return;
    }

    const direction = String(trade.side || trade.direction || '').toUpperCase();
    const isSell = direction.includes('SELL') || direction.includes('SHORT') || direction.includes('BEAR');
    const signedMove = isSell ? Number(trade.entry) - parsedExit : parsedExit - Number(trade.entry);
    // Some contextual records have a missing/rounded-to-entry SL. Allow the
    // user to close the record anyway; outcome can be classified from price,
    // but R cannot honestly be calculated without a valid initial risk.
    const canCalculateR = Number.isFinite(risk) && risk > 0;
    const signedR = canCalculateR ? signedMove / risk : null;
    const partials = Array.isArray(trade.partials) ? trade.partials : [];
    const closedPct = partials.reduce((sum, part) => sum + Number(part.percentClosed || 0), 0);
    const remaining = Math.max(0, 100 - closedPct);

    if (!remaining) {
      setError('All position size has already been closed in partial exits.');
      return;
    }

    const pnlR = canCalculateR ? Number(signedR.toFixed(4)) : null;
    const result = canCalculateR ? undefined : (signedMove > 0 ? 'WIN' : signedMove < 0 ? 'LOSS' : 'BE');
    setExitDialog(null);
    await act(trade.id, () => closeHistoryTrade(trade.id, { exitPrice: parsedExit, pnlR, result }));
  };

  const executeConfirmedAction = async () => {
    if (!confirmDialog) return;
    const { key, action, trade } = confirmDialog;
    setConfirmDialog(null);

    if (action === 'cancel') {
      await act(key, () => cancelHistoryTrade(trade.id));
    } else if (action === 'deleteActive' || action === 'deleteClosed') {
      await act(key, () => deleteHistoryTrade(trade.id));
    } else if (action === 'dedupe') {
      setBusy('dedupe');
      setError('');
      setNotice('');
      try {
        const r = await cleanHistoryDuplicates();
        setNotice(`Removed ${r?.removed ?? 0} duplicate record(s).`);
        await load();
      } catch (e) {
        setError(e.message || 'Could not remove duplicates.');
      } finally {
        setBusy('');
      }
    }
  };

  const saveManualTrade = async (event) => {
    event.preventDefault();
    const entry = Number(manualForm.entry), sl = Number(manualForm.sl);
    const tp1 = manualForm.tp1 === '' ? null : Number(manualForm.tp1);
    const tp2 = manualForm.tp2 === '' ? null : Number(manualForm.tp2);
    if (!manualForm.symbol.trim() || !Number.isFinite(entry) || entry <= 0 || !Number.isFinite(sl) || sl <= 0 || entry === sl) {
      setError('Enter a symbol, valid entry and a stop loss different from entry.'); return;
    }
    if ((manualForm.tp1 !== '' && (!Number.isFinite(tp1) || tp1 <= 0)) || (manualForm.tp2 !== '' && (!Number.isFinite(tp2) || tp2 <= 0))) {
      setError('Targets must be valid positive prices.'); return;
    }
    const risk = Math.abs(entry - sl);
    const reward = tp1 == null ? null : (manualForm.direction === 'SELL' ? entry - tp1 : tp1 - entry);
    const rr = reward != null && reward > 0 ? Number((reward / risk).toFixed(2)) : null;
    await act('manual-add', async () => {
      await addManualHistoryTrade({
        symbol: manualForm.symbol.trim().toUpperCase(), direction: manualForm.direction,
        entry, sl, initialSl: sl, tp1, tp2, rr, rrPlanned: rr,
        tf: manualForm.tf, notes: manualForm.notes.trim(),
        createdAt: new Date().toISOString(), timestamp: new Date().toISOString(),
        status: 'OPEN', result: 'OPEN', signalOrigin: 'MANUAL', isManual: true,
      });
      setManualOpen(false);
      setManualForm({ symbol: 'XAUUSD', direction: 'BUY', entry: '', sl: '', tp1: '', tp2: '', tf: '4H', notes: '' });
      setNotice('Manual trade added to your trading history.');
    });
  };

  const submitOutcome = async () => {
    if (!outcomeDialog) return;
    const { trade, result, pnlR } = outcomeDialog;
    const value = Number(pnlR);
    if (!Number.isFinite(value) || (result === 'WIN' && value <= 0) || (result === 'LOSS' && value >= 0) || (result === 'BE' && value !== 0)) {
      setError('Use positive R for profit, negative R for loss, and 0R for break-even.'); return;
    }
    setOutcomeDialog(null);
    await act(trade.id, () => setHistoryTradeOutcome(trade.id, result, value));
  };

  return (
    <main className="smc-page smc-page-history space-y-5">
      <section className="overflow-hidden border border-[var(--smc-border)] bg-[var(--smc-surface)]">
        <div className="border-b border-[var(--smc-border)] bg-[var(--smc-surface-raised)] p-5 sm:p-7">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <p className="flex items-center gap-2 text-[10px] font-bold uppercase tracking-[0.22em] text-[var(--smc-accent)]">
                <CalendarDays size={14} /> Performance journal
              </p>
              <h1 className="mt-2 text-2xl font-black tracking-tight sm:text-3xl">Trading Calendar</h1>
              <p className="mt-1 max-w-xl text-xs text-[var(--smc-muted)]">
                Confirmed setups and every closed trading day, with realized R results and trade details.
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <button type="button" onClick={() => setManualOpen(true)} className="border border-[var(--smc-accent)] bg-[var(--smc-accent)] px-3.5 py-2 text-xs font-bold uppercase tracking-wider text-white">+ Add manual trade</button>
              <button type="button" onClick={() => load()} disabled={syncing} className="flex items-center gap-2 border border-[var(--smc-border)] bg-[var(--smc-surface)] px-3.5 py-2 text-xs font-bold uppercase tracking-wider hover:border-[var(--smc-accent)] transition"><RefreshCw size={14} className={syncing ? 'animate-spin' : ''} /> Refresh</button>
            </div>
          </div>

          <div className="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-5">
            <div className="border border-[var(--smc-border)] bg-[var(--smc-surface)] p-3.5">
              <p className="text-[10px] uppercase tracking-wider text-[var(--smc-muted)] font-bold">Closed setups</p>
              <b className="mt-1 block text-2xl tabular">{stats.closed ?? closedTrades.length}</b>
            </div>
            <div className="border border-[var(--smc-border)] bg-[var(--smc-surface)] p-3.5">
              <p className="text-[10px] uppercase tracking-wider text-[var(--smc-muted)] font-bold">Active setups</p>
              <b className="mt-1 block text-2xl text-[var(--smc-accent)] tabular">{activeTrades.length}</b>
            </div>
            <div className="border border-[var(--smc-border)] bg-[var(--smc-surface)] p-3.5">
              <p className="text-[10px] uppercase tracking-wider text-[var(--smc-muted)] font-bold">Win rate</p>
              <b className="mt-1 block text-2xl tabular">
                {stats.winRate ?? '—'}
                {stats.winRate != null ? '%' : ''}
              </b>
            </div>
            <div className="border border-[var(--smc-border)] bg-[var(--smc-surface)] p-3.5">
              <p className="text-[10px] uppercase tracking-wider text-[var(--smc-muted)] font-bold">Today&apos;s net</p>
              <b
                className={`mt-1 block text-2xl tabular ${
                  (todayResult.net || 0) >= 0 ? 'text-emerald-700' : 'text-rose-700'
                }`}
              >
                {todayResult.trades.length ? formatSignedR(todayResult.net || 0) : '—'}
              </b>
              <span className="mt-1 block text-[9px] text-[var(--smc-muted)]">
                {todayResult.wins}W · {todayResult.losses}L · {todayResult.be} BE
              </span>
            </div>
            <div className="border border-[var(--smc-border)] bg-[var(--smc-surface)] p-3.5">
              <p className="text-[10px] uppercase tracking-wider text-[var(--smc-muted)] font-bold">Green / Red days</p>
              <b className="mt-1 block text-2xl tabular">
                <span className="text-emerald-700">{[...byDay.values()].filter((x) => x.net > 0).length}</span>
                <span className="text-[var(--smc-muted)]"> / </span>
                <span className="text-rose-700">{[...byDay.values()].filter((x) => x.net < 0).length}</span>
              </b>
            </div>
          </div>
        </div>

        {manualOpen && (
          <div className="border-b border-[var(--smc-border)] bg-[var(--smc-surface-raised)] p-4 sm:p-6">
            <form onSubmit={saveManualTrade} className="grid max-w-3xl grid-cols-2 gap-3 border border-[var(--smc-accent)] bg-[var(--smc-surface)] p-4 sm:grid-cols-3">
              <div className="col-span-2 sm:col-span-3"><b className="text-xs font-extrabold uppercase tracking-wider">Add a manual trade</b><p className="mt-1 text-[10px] text-[var(--smc-muted)]">This is recorded as MANUAL and does not need Engine or Gemini confirmation.</p></div>
              <label className="text-[10px]">Symbol<input required value={manualForm.symbol} onChange={e=>setManualForm(v=>({...v,symbol:e.target.value}))} placeholder="XAUUSD" className="mt-1 w-full border border-[var(--smc-border)] bg-[var(--smc-surface-raised)] p-2 text-xs" /></label>
              <label className="text-[10px]">Direction<select value={manualForm.direction} onChange={e=>setManualForm(v=>({...v,direction:e.target.value}))} className="mt-1 w-full border border-[var(--smc-border)] bg-[var(--smc-surface-raised)] p-2 text-xs"><option value="BUY">BUY / LONG</option><option value="SELL">SELL / SHORT</option></select></label>
              <label className="text-[10px]">Timeframe<select value={manualForm.tf} onChange={e=>setManualForm(v=>({...v,tf:e.target.value}))} className="mt-1 w-full border border-[var(--smc-border)] bg-[var(--smc-surface-raised)] p-2 text-xs">{['15m','30m','1H','2H','4H','1D'].map(x=><option key={x}>{x}</option>)}</select></label>
              {['entry','sl','tp1','tp2'].map((field)=><label key={field} className="text-[10px]">{({entry:'Entry',sl:'Stop loss',tp1:'Target 1 (optional)',tp2:'Target 2 (optional)'})[field]}<input type="number" step="any" required={field==='entry'||field==='sl'} value={manualForm[field]} onChange={e=>setManualForm(v=>({...v,[field]:e.target.value}))} className="mt-1 w-full border border-[var(--smc-border)] bg-[var(--smc-surface-raised)] p-2 text-xs" /></label>)}
              <label className="col-span-2 text-[10px] sm:col-span-3">Notes (optional)<input value={manualForm.notes} onChange={e=>setManualForm(v=>({...v,notes:e.target.value}))} className="mt-1 w-full border border-[var(--smc-border)] bg-[var(--smc-surface-raised)] p-2 text-xs" /></label>
              <div className="col-span-2 flex flex-wrap gap-2 sm:col-span-3"><button disabled={busy==='manual-add'} className="bg-[var(--smc-accent)] px-4 py-2 text-xs font-bold uppercase text-white disabled:opacity-50">{busy==='manual-add'?'Saving…':'Save trade'}</button><button type="button" onClick={()=>setManualOpen(false)} className="border border-[var(--smc-border)] px-4 py-2 text-xs font-bold uppercase">Cancel</button></div>
            </form>
          </div>
        )}
        {outcomeDialog && (
          <div className="border-b border-[var(--smc-border)] bg-[var(--smc-surface-raised)] p-4 sm:p-6"><div className="max-w-md space-y-3 border border-[var(--smc-accent)] bg-[var(--smc-surface)] p-4">
            <b className="text-xs font-extrabold uppercase">Mark {outcomeDialog.trade.symbol} as {outcomeDialog.result}</b>
            <label className="block text-[10px]">Realised result in R<input type="number" step="0.01" value={outcomeDialog.pnlR} onChange={e=>setOutcomeDialog(v=>({...v,pnlR:e.target.value}))} className="mt-1 w-full border border-[var(--smc-border)] bg-[var(--smc-surface-raised)] p-2 text-xs" /></label>
            <p className="text-[10px] text-[var(--smc-muted)]">Enter the actual R multiple so total R, expectancy and performance statistics are accurate.</p>
            <div className="flex gap-2"><button type="button" onClick={submitOutcome} className="bg-[var(--smc-accent)] px-4 py-2 text-xs font-bold uppercase text-white">Save outcome</button><button type="button" onClick={()=>setOutcomeDialog(null)} className="border border-[var(--smc-border)] px-4 py-2 text-xs font-bold uppercase">Cancel</button></div>
          </div></div>
        )}

        {exitDialog && (
          <div className="border-b border-[var(--smc-border)] bg-[var(--smc-surface-raised)] p-4 sm:p-6">
            <div className="max-w-md border border-[var(--smc-accent)] bg-[var(--smc-surface)] p-4 space-y-3">
              <p className="text-xs font-extrabold uppercase tracking-wider text-[var(--smc-accent)]">
                Record Exit · {exitDialog.trade.symbol} (Entry {exitDialog.trade.entry})
              </p>
              <input
                type="number"
                step="any"
                value={exitDialog.exitPrice}
                onChange={(e) => setExitDialog((prev) => ({ ...prev, exitPrice: e.target.value }))}
                placeholder="Actual exit price"
                className="w-full border border-[var(--smc-border)] bg-[var(--smc-surface-raised)] px-3 py-2 text-xs outline-none focus:border-[var(--smc-accent)]"
              />
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={submitExitDialog}
                  className="border border-[var(--smc-accent)] bg-[var(--smc-accent)] px-4 py-2 text-xs font-bold uppercase tracking-wider text-white"
                >
                  Save Exit
                </button>
                <button
                  type="button"
                  onClick={() => setExitDialog(null)}
                  className="border border-[var(--smc-border)] px-4 py-2 text-xs font-bold uppercase tracking-wider"
                >
                  Cancel
                </button>
              </div>
            </div>
          </div> 
        )}

        {confirmDialog && (
          <div className="border-b border-[var(--smc-border)] bg-[var(--smc-surface-raised)] p-4 sm:p-6">
            <div className="max-w-md border border-rose-500/40 bg-[var(--smc-surface)] p-4 space-y-3">
              <p className="text-xs font-bold text-[var(--smc-text)]">{confirmDialog.message}</p>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={executeConfirmedAction}
                  className="border border-rose-600 bg-rose-600 px-4 py-2 text-xs font-bold uppercase tracking-wider text-white"
                >
                  Confirm
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmDialog(null)}
                  className="border border-[var(--smc-border)] px-4 py-2 text-xs font-bold uppercase tracking-wider"
                >
                  Keep
                </button>
              </div>
            </div>
          </div>
        )}

        <section className="border-b border-[var(--smc-border)] bg-[var(--smc-surface-raised)] p-4 sm:p-6">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-[var(--smc-accent)]">
                Open trade ledger
              </p>
              <h2 className="mt-1 text-lg font-black">
                Active setups{' '}
                <span className="ml-1 border border-[var(--smc-border)] bg-[var(--smc-surface)] px-2 py-0.5 text-xs">
                  {activeTrades.length}
                </span>
              </h2>
              <p className="mt-1 text-[11px] text-[var(--smc-muted)]">
                Engine, Gemini and manually entered trades stay here until you record an outcome or cancel them.
              </p>
            </div>
            <span className="text-[10px] uppercase tracking-wider text-[var(--smc-muted)]">
              Synced from trade history
            </span>
          </div>

          {activeTrades.length ? (
            <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
              {activeTrades.map((t, i) => {
                const origin = String(t.signalOrigin || t.system || 'UNKNOWN').toUpperCase();
                const direction = String(t.side || t.direction || '').toUpperCase();
                const status = String(t.status || t.validatedStatus || 'CONFIRMED').toUpperCase();
                return (
                  <article
                    key={t.id || i}
                    className="min-w-0 border border-[var(--smc-border)] bg-[var(--smc-surface)] p-4"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <b className="text-sm">{t.symbol}</b>
                          <span className="border border-[var(--smc-border)] bg-[var(--smc-surface-raised)] px-2 py-0.5 text-[9px] font-bold uppercase">
                            {origin}
                          </span>
                        </div>
                        <p
                          className={`mt-1 text-[10px] font-bold ${
                            direction.includes('SELL') || direction.includes('BEAR') || direction.includes('SHORT')
                              ? 'text-rose-700'
                              : 'text-emerald-700'
                          }`}
                        >
                          {direction || '—'} · {t.tf || t.entryTf || '—'}
                        </p>
                      </div>
                      <span className="border border-emerald-500/40 bg-emerald-500/10 px-2 py-0.5 text-[9px] font-bold text-emerald-700">
                        {status}
                      </span>
                    </div>

                    <div className="mt-3 grid grid-cols-3 gap-2 text-[10px]">
                      <div>
                        <p className="text-[var(--smc-muted)]">Entry</p>
                        <b className="font-mono">{formatNumber(t.entry)}</b>
                      </div>
                      <div>
                        <p className="text-[var(--smc-muted)]">Stop loss</p>
                        <b className="font-mono">{formatNumber(t.sl)}</b>
                      </div>
                      <div>
                        <p className="text-[var(--smc-muted)]">Target 1</p>
                        <b className="font-mono">{formatNumber(t.tp1)}</b>
                      </div>
                    </div>

                    <div className="mt-3 flex flex-wrap gap-2 border-t border-[var(--smc-border)] pt-3">
                      <button type="button" disabled={busy===t.id} onClick={()=>setOutcomeDialog({trade:t,result:'WIN',pnlR:String(Number(t.rr || t.rrPlanned || 1) > 0 ? Number(t.rr || t.rrPlanned || 1) : 1)})} className="border border-emerald-600/40 bg-emerald-600/10 px-3 py-2 text-[10px] font-bold uppercase text-emerald-700 disabled:opacity-50">Mark profit</button>
                      <button type="button" disabled={busy===t.id} onClick={()=>setOutcomeDialog({trade:t,result:'LOSS',pnlR:'-1'})} className="border border-rose-600/40 bg-rose-600/10 px-3 py-2 text-[10px] font-bold uppercase text-rose-700 disabled:opacity-50">Mark loss</button>
                      <button type="button" disabled={busy===t.id} onClick={()=>setOutcomeDialog({trade:t,result:'BE',pnlR:'0'})} className="border border-[var(--smc-border)] px-3 py-2 text-[10px] font-bold uppercase disabled:opacity-50">Mark BE</button>
                      <button
                        type="button"
                        disabled={busy === t.id}
                        onClick={() => openExitDialog(t)}
                        className="border border-[var(--smc-accent)] bg-[var(--smc-accent)] px-3 py-2 text-[10px] font-bold uppercase tracking-wider text-white disabled:opacity-50"
                      >
                        Record exit
                      </button>
                      <button
                        type="button"
                        disabled={busy === t.id}
                        onClick={() => act(t.id, () => beHistoryTrade(t.id, t))}
                        className="border border-[var(--smc-border)] bg-[var(--smc-surface-raised)] hover:border-[var(--smc-accent)] px-3 py-2 text-[10px] font-bold uppercase tracking-wider disabled:opacity-50"
                      >
                        Move SL to BE
                      </button>
                      <button
                        type="button"
                        disabled={busy === t.id}
                        onClick={() =>
                          setConfirmDialog({
                            key: t.id,
                            action: 'cancel',
                            trade: t,
                            message: `Cancel ${t.symbol} ${direction} setup?`,
                          })
                        }
                        className="border border-[var(--smc-border)] bg-[var(--smc-surface-raised)] hover:border-rose-500 px-3 py-2 text-[10px] font-bold uppercase tracking-wider disabled:opacity-50"
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        disabled={busy === t.id}
                        onClick={() =>
                          setConfirmDialog({
                            key: t.id,
                            action: 'deleteActive',
                            trade: t,
                            message: `Delete ${t.symbol} setup permanently?`,
                          })
                        }
                        className="ml-auto px-2 py-2 text-rose-600 disabled:opacity-50"
                        aria-label={`Delete ${t.symbol} setup`}
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                  </article>
                );
              })}
            </div>
          ) : (
            <div className="border border-dashed border-[var(--smc-border)] bg-[var(--smc-surface)] p-6 text-center">
              <ShieldCheck className="mx-auto text-[var(--smc-muted)]" size={24} />
              <p className="mt-2 text-xs font-bold">No active confirmed setups</p>
              <p className="mt-1 text-[10px] text-[var(--smc-muted)]">
                New confirmed Engine or Gemini signals will appear here automatically.
              </p>
            </div>
          )}
        </section>

        <div className="grid gap-5 p-4 sm:p-6 lg:grid-cols-[1.2fr_0.8fr]">
          <div className="min-w-0">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-[var(--smc-muted)]">
                  Your trading timeline
                </p>
                <h2 className="mt-1 text-xl font-black">
                  {month.toLocaleDateString(undefined, { month: 'long', year: 'numeric' })}
                </h2>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  aria-label="Previous month"
                  onClick={() => moveMonth(-1)}
                  className="border border-[var(--smc-border)] bg-[var(--smc-surface-raised)] p-2 hover:border-[var(--smc-accent)]"
                >
                  <ChevronLeft size={17} />
                </button>
                <button
                  type="button"
                  onClick={() => setMonth(new Date(now.getFullYear(), now.getMonth(), 1))}
                  className="border border-[var(--smc-border)] bg-[var(--smc-surface-raised)] px-3 py-2 text-xs font-bold uppercase tracking-wider hover:border-[var(--smc-accent)]"
                >
                  Today
                </button>
                <button
                  type="button"
                  aria-label="Next month"
                  disabled={month >= MAX_MONTH}
                  onClick={() => moveMonth(1)}
                  className="border border-[var(--smc-border)] bg-[var(--smc-surface-raised)] p-2 hover:border-[var(--smc-accent)] disabled:opacity-30"
                >
                  <ChevronRight size={17} />
                </button>
              </div>
            </div>

            <div className="smc-calendar-weekdays mb-2 grid grid-cols-7 text-center text-[10px] font-extrabold uppercase tracking-wider text-[var(--smc-muted)]">
              {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((d) => (
                <div key={d} className="py-2">
                  {d}
                </div>
              ))}
            </div>

            <div className="smc-calendar-grid grid grid-cols-7 gap-1.5 sm:gap-2">
              {monthDays.map((d) => {
                const key = dayKey(d);
                const item = byDay.get(key);
                const inMonth = d.getMonth() === month.getMonth();
                const isSelected = key === selectedDay;
                const tone = dayTone(item);

                return (
                  <button
                    type="button"
                    key={key}
                    onClick={() => setSelectedDay(key)}
                    className={`relative flex min-h-[66px] flex-col items-center justify-start border p-1.5 transition sm:min-h-[82px] sm:p-2 ${
                      !inMonth ? 'opacity-35' : ''
                    } ${
                      isSelected
                        ? 'border-[var(--smc-accent)] bg-[var(--smc-accent-soft)]'
                        : tone === 'green'
                        ? 'border-emerald-500/40 bg-emerald-500/10'
                        : tone === 'red'
                        ? 'border-rose-500/40 bg-rose-500/10'
                        : 'border-[var(--smc-border)] bg-[var(--smc-surface)] hover:border-[var(--smc-accent)]'
                    }`}
                  >
                    <span className="text-xs font-bold">{d.getDate()}</span>
                    {item && (
                      <>
                        <span
                          className={`mt-1 text-[9px] font-black sm:text-[11px] tabular ${
                            tone === 'green'
                              ? 'text-emerald-700'
                              : tone === 'red'
                              ? 'text-rose-700'
                              : 'text-[var(--smc-muted)]'
                          }`}
                        >
                          {formatSignedR(item.net)}
                        </span>
                        <span className="mt-auto text-[8px] text-[var(--smc-muted)]">
                          {item.trades.length} setup{item.trades.length === 1 ? '' : 's'}
                        </span>
                      </>
                    )}
                    {!item && inMonth && d <= now && (
                      <span className="mt-auto text-[8px] text-[var(--smc-muted)]">—</span>
                    )}
                  </button>
                );
              })}
            </div>

            <div className="mt-4 flex flex-wrap gap-3 text-[10px] font-semibold text-[var(--smc-muted)]">
              <span className="flex items-center gap-1.5">
                <i className="h-2.5 w-2.5 bg-emerald-600 inline-block" /> Green day
              </span>
              <span className="flex items-center gap-1.5">
                <i className="h-2.5 w-2.5 bg-rose-600 inline-block" /> Red day
              </span>
              <span className="flex items-center gap-1.5">
                <i className="h-2.5 w-2.5 bg-zinc-400 inline-block" /> Break-even
              </span>
            </div>

            <div className="mt-5 grid grid-cols-4 gap-2">
              <div className="border border-[var(--smc-border)] bg-[var(--smc-surface-raised)] p-2.5">
                <p className="text-[9px] uppercase text-[var(--smc-muted)]">Active days</p>
                <b className="text-lg tabular">{monthSummary.count}</b>
              </div>
              <div className="border border-emerald-500/30 bg-emerald-500/10 p-2.5">
                <p className="text-[9px] uppercase text-emerald-700">Green</p>
                <b className="text-lg text-emerald-800 tabular">{monthSummary.green}</b>
              </div>
              <div className="border border-rose-500/30 bg-rose-500/10 p-2.5">
                <p className="text-[9px] uppercase text-rose-700">Red</p>
                <b className="text-lg text-rose-800 tabular">{monthSummary.red}</b>
              </div>
              <div className="border border-[var(--smc-border)] bg-[var(--smc-surface-raised)] p-2.5">
                <p className="text-[9px] uppercase text-[var(--smc-muted)]">Month net</p>
                <b className={`text-lg tabular ${monthSummary.net >= 0 ? 'text-emerald-700' : 'text-rose-700'}`}>
                  {formatSignedR(monthSummary.net)}
                </b>
              </div>
            </div>
          </div>

          <aside className="min-w-0 border border-[var(--smc-border)] bg-[var(--smc-surface-raised)] p-4 sm:p-5">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <p className="text-[10px] font-bold uppercase tracking-[0.16em] text-[var(--smc-muted)]">
                  Selected trading day
                </p>
                <h3 className="mt-1 text-lg font-black">{formatSelectedDayHeading(selectedDay)}</h3>
              </div>
              <span className="border border-[var(--smc-border)] bg-[var(--smc-surface)] px-2.5 py-1 text-[9px] font-black uppercase">
                {dayTone(selected) === 'green'
                  ? 'GREEN DAY'
                  : dayTone(selected) === 'red'
                  ? 'RED DAY'
                  : selected
                  ? 'FLAT DAY'
                  : 'NO CLOSED SETUPS'}
              </span>
            </div>

            <div className="mt-4 border border-[var(--smc-border)] bg-[var(--smc-surface)] p-3">
              <p className="text-[10px] uppercase tracking-wider text-[var(--smc-muted)]">Today's net result</p>
              <p
                className={`mt-1 text-3xl font-black tabular ${
                  dayTone(selected) === 'green'
                    ? 'text-emerald-700'
                    : dayTone(selected) === 'red'
                    ? 'text-rose-700'
                    : ''
                }`}
              >
                {formatSignedR(selected?.net || 0)}
              </p>
              <p className="mt-1 text-[10px] text-[var(--smc-muted)]">
                {selected?.trades.length || 0} closed setup(s) · +{(selected?.gains || 0).toFixed(2)}R gains · −
                {(selected?.lossesR || 0).toFixed(2)}R losses · {selected?.be || 0} BE
              </p>
            </div>

            <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
              <h4 className="text-sm font-extrabold">Day&apos;s setups</h4>
              <select
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
                className="border border-[var(--smc-border)] bg-[var(--smc-surface)] px-2 py-1.5 text-[10px] font-bold outline-none focus:border-[var(--smc-accent)]"
              >
                <option value="ALL">All results</option>
                <option value="WIN">Wins</option>
                <option value="LOSS">Losses</option>
                <option value="BE">Break-even</option>
              </select>
            </div>

            <div className="mt-3 max-h-[440px] space-y-2 overflow-y-auto">
              {selectedTrades.map((t, i) => {
                const realized = parsePnlR(t);
                const result =
                  realized == null ? normalizeResult(t) : realized > 0 ? 'WIN' : realized < 0 ? 'LOSS' : 'BE';
                const good = result === 'WIN';
                const bad = result === 'LOSS';
                const fallbackR = result === 'LOSS' ? -1 : result === 'WIN' ? Math.abs(Number(t.rr) || 0) : 0;

                return (
                  <article
                    key={t.id || i}
                    className="border border-[var(--smc-border)] bg-[var(--smc-surface)] p-3"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <b className="text-sm">{t.symbol}</b>
                        <span className="ml-2 text-[9px] font-bold text-[var(--smc-muted)] uppercase">
                          {String(t.side || t.direction || '')}
                        </span>
                      </div>
                      <span
                        className={`border px-2 py-0.5 text-[9px] font-black ${
                          good
                            ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700'
                            : bad
                            ? 'border-rose-500/40 bg-rose-500/10 text-rose-700'
                            : 'border-[var(--smc-border)] bg-[var(--smc-surface-raised)]'
                        }`}
                      >
                        {result}
                      </span>
                    </div>
                    <div className="mt-2 grid grid-cols-3 gap-2 text-[10px]">
                      <div>
                        <p className="text-[var(--smc-muted)]">Entry</p>
                        <b className="font-mono">{formatNumber(t.entry)}</b>
                      </div>
                      <div>
                        <p className="text-[var(--smc-muted)]">Exit</p>
                        <b className="font-mono">{formatNumber(t.exitPrice)}</b>
                      </div>
                      <div>
                        <p className="text-[var(--smc-muted)]">Result</p>
                        <b className={good ? 'text-emerald-700 tabular' : bad ? 'text-rose-700 tabular' : 'tabular'}>
                          {formatSignedR(realized ?? fallbackR)}
                        </b>
                      </div>
                    </div>
                    <div className="mt-2 flex flex-wrap justify-end gap-2 border-t border-[var(--smc-border)] pt-2">
                      <button
                        type="button"
                        disabled={busy === t.id}
                        onClick={() =>
                          setConfirmDialog({
                            key: t.id,
                            action: 'deleteClosed',
                            trade: t,
                            message: `Delete closed ${t.symbol} record permanently?`,
                          })
                        }
                        className="text-[10px] font-bold text-rose-600"
                        aria-label={`Delete closed ${t.symbol} record`}
                      >
                        <Trash2 size={12} />
                      </button>
                    </div>
                  </article>
                );
              })}

              {!selectedTrades.length && (
                <div className="border border-dashed border-[var(--smc-border)] bg-[var(--smc-surface)] p-6 text-center">
                  <CalendarDays className="mx-auto text-[var(--smc-muted)]" size={24} />
                  <p className="mt-2 text-xs font-bold text-[var(--smc-muted)]">No setups for this day</p>
                  <p className="mt-1 text-[10px] text-[var(--smc-muted)]">
                    Choose another marked date to inspect its trade history.
                  </p>
                </div>
              )}
            </div>

            <div className="mt-4 flex flex-wrap justify-between gap-2 border-t border-[var(--smc-border)] pt-3">
              <button
                type="button"
                disabled={busy === 'dedupe'}
                onClick={() =>
                  setConfirmDialog({
                    key: 'dedupe',
                    action: 'dedupe',
                    message: 'Remove duplicate history records?',
                  })
                }
                className="text-[10px] font-bold uppercase tracking-wider text-[var(--smc-muted)] hover:text-[var(--smc-accent)]"
              >
                Clean duplicates
              </button>
              <span className="text-[9px] text-[var(--smc-muted)]">Calendar available through 31 Dec 2030</span>
            </div>
          </aside>
        </div>
      </section>

      {notice && (
        <div className="border border-emerald-500/40 bg-emerald-500/10 p-3 text-xs text-emerald-800 font-medium">
          {notice}
        </div>
      )}
      {error && (
        <div className="border border-rose-500/40 bg-rose-500/10 p-3 text-xs text-rose-700 font-medium">
          {error}
        </div>
      )}
      {initialLoading && (
        <p className="text-center text-[10px] text-[var(--smc-muted)]">Syncing trading journal…</p>
      )}
    </main>
  );
}
