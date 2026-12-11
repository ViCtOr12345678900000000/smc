import { useCallback, useEffect, useMemo, useState } from 'react';
import { Activity, RefreshCw, TrendingUp, AlertCircle, GitCompare } from 'lucide-react';
import { API_URL, fetchHistory, fetchSystemEvaluations } from '../lib/api';
import {
  extractHistoryRows,
  formatPrice,
  formatSignedR,
  isTerminalStatus,
  normalizeResult,
  parsePnlR,
  resolveOrigin,
  resolveTimestamp,
} from '../lib/tradeHelpers';

function summarize(rows) {
  const outcomes = rows.map((t) => {
    const rawResult = normalizeResult(t);
    const pnl = parsePnlR(t);
    const result = pnl == null ? rawResult : pnl > 0 ? 'WIN' : pnl < 0 ? 'LOSS' : 'BE';
    return { trade: t, result, pnl };
  });

  const closed = outcomes
    .filter((x) => ['WIN', 'LOSS', 'BE'].includes(x.result) && x.pnl != null)
    .sort((a, b) => resolveTimestamp(a.trade) - resolveTimestamp(b.trade));

  const missingR = outcomes.filter((x) => ['WIN', 'LOSS', 'BE'].includes(x.result) && x.pnl == null).length;
  const resolved = outcomes.filter((x) => isTerminalStatus(x.trade));
  const wins = closed.filter((x) => x.result === 'WIN');
  const losses = closed.filter((x) => x.result === 'LOSS');
  const be = closed.filter((x) => x.result === 'BE').length;
  const grossWin = wins.reduce((sum, x) => sum + Math.max(0, x.pnl), 0);
  const grossLoss = Math.abs(losses.reduce((sum, x) => sum + Math.min(0, x.pnl), 0));
  const totalR = closed.reduce((sum, x) => sum + x.pnl, 0);

  let equity = 0;
  let peak = 0;
  let maxDD = 0;
  for (const x of closed) {
    equity += x.pnl;
    peak = Math.max(peak, equity);
    maxDD = Math.max(maxDD, peak - equity);
  }

  const open = outcomes.filter((x) => !isTerminalStatus(x.trade));
  const decisive = wins.length + losses.length;

  return {
    signals: rows.length,
    open: open.length,
    closed: closed.length,
    resolved: resolved.length,
    missingR,
    wins: wins.length,
    losses: losses.length,
    be,
    winRate: decisive ? (wins.length / decisive) * 100 : null,
    avgWin: wins.length ? grossWin / wins.length : null,
    avgLoss: losses.length ? grossLoss / losses.length : null,
    totalR,
    maxDD,
  };
}

function segmentBreakdown(rows, dimension, getKey) {
  const buckets = new Map();
  for (const trade of rows) {
    const key = getKey(trade) || 'Unknown';
    const list = buckets.get(key) || [];
    list.push(trade);
    buckets.set(key, list);
  }

  return [...buckets.entries()]
    .map(([segment, items]) => {
      const closed = items.filter((t) => ['WIN', 'LOSS', 'BE'].includes(normalizeResult(t)));
      const wins = closed.filter((t) => normalizeResult(t) === 'WIN').length;
      const losses = closed.filter((t) => normalizeResult(t) === 'LOSS').length;
      const decisive = wins + losses;
      const netR = closed.reduce((sum, t) => sum + (parsePnlR(t) ?? 0), 0);
      return {
        dimension,
        segment,
        signals: items.length,
        closed: closed.length,
        winRate: decisive ? `${((wins / decisive) * 100).toFixed(1)}%` : '—',
        netR,
      };
    })
    .sort((a, b) => b.signals - a.signals);
}

function Metric({ label, value, note, positive }) {
  return (
    <div className="border border-[var(--smc-border)] bg-[var(--smc-surface-raised)] p-4 min-w-0">
      <p className="text-[10px] uppercase tracking-[0.18em] text-[var(--smc-muted)] font-bold">{label}</p>
      <p
        className={`text-[21px] font-semibold mt-1 tabular ${
          positive === true ? 'text-emerald-700' : positive === false ? 'text-rose-700' : ''
        }`}
      >
        {value}
      </p>
      {note && <p className="text-[10px] text-[var(--smc-muted)] mt-1">{note}</p>}
    </div>
  );
}

function SystemPanel({ title, subtitle, stats, tone }) {
  const engine = tone === 'engine';
  const wr = stats.winRate == null ? '—' : `${stats.winRate.toFixed(1)}%`;
  const avgWin = stats.avgWin == null ? '—' : `+${stats.avgWin.toFixed(2)}R`;
  const avgLoss = stats.avgLoss == null ? '—' : `-${stats.avgLoss.toFixed(2)}R`;
  const drawdown = stats.closed ? `${stats.maxDD.toFixed(2)}R` : '—';

  return (
    <section className="border border-[var(--smc-border)] bg-[var(--smc-surface)] p-4 sm:p-5">
      <div className="flex items-center justify-between gap-3 mb-4 pb-3 border-b border-[var(--smc-border)]">
        <div>
          <div className="text-[11px] font-extrabold tracking-[0.18em] uppercase text-[var(--smc-accent)]">
            {title}
          </div>
          <p className="text-[11px] text-[var(--smc-muted)] mt-1">{subtitle}</p>
        </div>
        <span className="w-9 h-9 border border-[var(--smc-border)] bg-[var(--smc-surface-raised)] flex items-center justify-center text-[var(--smc-accent)]">
          {engine ? <GitCompare size={18} /> : <Activity size={18} />}
        </span>
      </div>
      <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
        <Metric label="Signals" value={stats.signals} note={`${stats.open} open · ${stats.closed} closed`} />
        <Metric label="Win rate" value={wr} note={`${stats.wins}W · ${stats.losses}L · ${stats.be} BE`} />
        <Metric label="Average win" value={avgWin} note="Mean realized R across winning trades" positive={true} />
        <Metric label="Average loss" value={avgLoss} note="Mean absolute realized R across losses" positive={false} />
        <Metric
          label="Max drawdown"
          value={drawdown}
          note={stats.missingR ? `${stats.missingR} closed trade(s) missing R` : 'Peak-to-trough across closed trades'}
          positive={false}
        />
      </div>
    </section>
  );
}

export default function DualSystemDashboard() {
  const [trades, setTrades] = useState([]);
  const [evaluations, setEvaluations] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [lastUpdated, setLastUpdated] = useState(null);
  const [marketFilter, setMarketFilter] = useState(() => {
    try {
      return localStorage.getItem('dualLab.marketFilter') || 'ALL';
    } catch {
      return 'ALL';
    }
  });
  const [pendingAction, setPendingAction] = useState(null);
  const [actionBusy, setActionBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      setError('');
      const [payload, evaluationPayload] = await Promise.all([fetchHistory(), fetchSystemEvaluations(500)]);
      setTrades(extractHistoryRows(payload));
      setEvaluations(Array.isArray(evaluationPayload?.evaluations) ? evaluationPayload.evaluations : []);
      setLastUpdated(new Date());
    } catch (e) {
      setError(e.message || 'Unable to load signal history');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
    const timer = setInterval(load, 30000);
    return () => clearInterval(timer);
  }, [load]);

  useEffect(() => {
    try {
      localStorage.setItem('dualLab.marketFilter', marketFilter);
    } catch {}
  }, [marketFilter]);

  const markets = useMemo(() => [...new Set(trades.map((t) => t.symbol).filter(Boolean))].sort(), [trades]);
  const visibleTrades = useMemo(
    () => (marketFilter === 'ALL' ? trades : trades.filter((t) => t.symbol === marketFilter)),
    [trades, marketFilter]
  );

  const filteredEvaluations = useMemo(
    () => evaluations.filter((e) => marketFilter === 'ALL' || e.symbol === marketFilter),
    [evaluations, marketFilter]
  );

  const grouped = useMemo(() => {
    const engine = visibleTrades.filter((t) => resolveOrigin(t) === 'ENGINE');
    const gemini = visibleTrades.filter((t) => resolveOrigin(t) === 'GEMINI');
    const contextual = visibleTrades.filter((t) => resolveOrigin(t) === 'CONTEXTUAL' || String(t.signalOrigin || t.system || '').toUpperCase() === 'CONTEXTUAL');
    const unknown = visibleTrades.filter((t) => !['ENGINE','GEMINI','CONTEXTUAL'].includes(resolveOrigin(t)));
    return {
      engine,
      gemini,
      unknown,
      contextual,
      contextualStats: summarize(contextual),
      engineStats: summarize(engine),
      geminiStats: summarize(gemini),
      unknownStats: summarize(unknown),
    };
  }, [visibleTrades]);

  const recent = useMemo(
    () => [...visibleTrades].sort((a, b) => resolveTimestamp(b) - resolveTimestamp(a)).slice(0, 20),
    [visibleTrades]
  );

  const evaluationStats = useMemo(
    () =>
      Object.fromEntries(
        ['ENGINE', 'GEMINI'].map((system) => {
          const rows = filteredEvaluations.filter((e) => e.system === system);
          const scored = rows.filter((e) => e.score20 != null && Number.isFinite(Number(e.score20)));
          const counts = Object.fromEntries(
            ['CONFIRMED', 'TESTING', 'WAITING', 'UNAVAILABLE', 'OFF'].map((status) => [
              status,
              rows.filter((e) => e.status === status).length,
            ])
          );
          return [
            system,
            {
              total: rows.length,
              scored: scored.length,
              average: scored.length ? scored.reduce((sum, e) => sum + Number(e.score20), 0) / scored.length : null,
              counts,
              recent: rows.slice(0, 10),
            },
          ];
        })
      ),
    [filteredEvaluations]
  );

  const breakdown = useMemo(
    () => [
      ...segmentBreakdown(visibleTrades, 'Market', (t) => t.symbol),
      ...segmentBreakdown(visibleTrades, 'Timeframe', (t) => t.timeframe || t.tf || t.entryTf),
      ...segmentBreakdown(visibleTrades, 'Session', (t) => t.session),
      ...segmentBreakdown(visibleTrades, 'Direction', (t) => t.direction || t.side),
    ],
    [visibleTrades]
  );

  const openManageDialog = (trade, action) => {
    setPendingAction({
      trade,
      action,
      exitPrice: action === 'beClose' ? String(trade.entry ?? '') : '',
      percentClosed: '50',
      pnlR: action === 'beClose' ? '0' : '',
    });
  };

  const executeManagedAction = async () => {
    if (!pendingAction) return;
    const { trade, action, exitPrice, percentClosed, pnlR } = pendingAction;
    setActionBusy(true);
    setError('');
    try {
      let endpoint = '';
      let body = {};

      if (action === 'partial') {
        const parsedExit = Number(exitPrice);
        const parsedPct = Number(percentClosed);
        const parsedR = Number(pnlR);
        if (!Number.isFinite(parsedExit) || parsedExit <= 0) {
          throw new Error('Enter a valid positive exit price.');
        }
        if (!Number.isFinite(parsedPct) || parsedPct <= 0 || parsedPct > 100) {
          throw new Error('Percentage closed must be between 1 and 100.');
        }
        if (!Number.isFinite(parsedR)) {
          throw new Error('Enter a valid R multiple for this partial exit.');
        }
        endpoint = 'partial';
        body = { exitPrice: parsedExit, percentClosed: parsedPct, pnlR: parsedR };
      } else if (action === 'close') {
        const parsedExit = Number(exitPrice);
        const parsedR = Number(pnlR);
        if (!Number.isFinite(parsedExit) || parsedExit <= 0) {
          throw new Error('Enter a valid positive exit price.');
        }
        if (!Number.isFinite(parsedR)) {
          throw new Error('Enter a valid R multiple for this final exit.');
        }
        endpoint = 'close';
        body = { exitPrice: parsedExit, pnlR: parsedR };
      } else if (action === 'beClose') {
        const parsedExit = Number(exitPrice || trade.entry);
        endpoint = 'close';
        body = { exitPrice: parsedExit, pnlR: 0 };
      } else if (action === 'be') {
        endpoint = 'be';
      } else if (action === 'cancel') {
        endpoint = 'cancel';
      }

      const response = await fetch(`${API_URL}/api/history/${encodeURIComponent(trade.id)}/${endpoint}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok || result.error) {
        throw new Error(result.error || 'Unable to update trade');
      }
      setPendingAction(null);
      await load();
    } catch (e) {
      setError(e.message || 'Trade update failed');
    } finally {
      setActionBusy(false);
    }
  };

  return (
    <div className="smc-page smc-dual-page smc-page-dual smc-view-dual space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3 border border-[var(--smc-border)] bg-[var(--smc-surface)] p-5">
        <div>
          <div className="flex items-center gap-2 text-[10px] font-extrabold uppercase tracking-[0.22em] text-[var(--smc-accent)]">
            <GitCompare size={14} /> Independent system experiment
          </div>
          <h1 className="text-[24px] sm:text-[28px] font-semibold tracking-tight mt-1">Dual-System Dashboard</h1>
          <p className="text-[12px] text-[var(--smc-muted)] mt-1">
            Compare the standalone SMC engine against Gemini using separately tagged trade records.{' '}
            {grouped.unknown.length
              ? `${grouped.unknown.length} record(s) have no origin and are excluded from both panels.`
              : ''}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <select
            value={marketFilter}
            onChange={(e) => setMarketFilter(e.target.value)}
            className="px-3.5 py-2.5 bg-[var(--smc-surface-raised)] border border-[var(--smc-border)] text-[12px] font-semibold outline-none focus:border-[var(--smc-accent)]"
          >
            <option value="ALL">All markets</option>
            {markets.map((m) => (
              <option key={m} value={m}>
                {m}
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={load}
            disabled={loading}
            className="inline-flex items-center gap-2 px-4 py-2.5 bg-[var(--smc-surface-raised)] border border-[var(--smc-border)] text-[12px] font-bold uppercase tracking-wider hover:border-[var(--smc-accent)] disabled:opacity-50 transition"
          >
            <RefreshCw size={14} className={loading ? 'animate-spin' : ''} /> Refresh
          </button>
        </div>
      </div>

      {pendingAction && (
        <div className="border border-[var(--smc-accent)] bg-[var(--smc-surface)] p-5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs font-extrabold uppercase tracking-wider text-[var(--smc-accent)]">
              Manage Trade · {pendingAction.trade.symbol} ({pendingAction.action.toUpperCase()})
            </p>
            <button
              type="button"
              onClick={() => setPendingAction(null)}
              className="text-xs text-[var(--smc-muted)] hover:text-[var(--smc-text)]"
            >
              Cancel
            </button>
          </div>

          {(pendingAction.action === 'partial' || pendingAction.action === 'close') && (
            <div className="grid sm:grid-cols-3 gap-3 text-xs">
              <label className="space-y-1">
                <span className="text-[10px] uppercase tracking-wider text-[var(--smc-muted)] font-bold">
                  Exit Price
                </span>
                <input
                  type="number"
                  step="any"
                  value={pendingAction.exitPrice}
                  onChange={(e) => setPendingAction((prev) => ({ ...prev, exitPrice: e.target.value }))}
                  className="w-full bg-[var(--smc-surface-raised)] border border-[var(--smc-border)] px-3 py-2 outline-none focus:border-[var(--smc-accent)]"
                />
              </label>
              {pendingAction.action === 'partial' && (
                <label className="space-y-1">
                  <span className="text-[10px] uppercase tracking-wider text-[var(--smc-muted)] font-bold">
                    Closed % (1–100)
                  </span>
                  <input
                    type="number"
                    min="1"
                    max="100"
                    value={pendingAction.percentClosed}
                    onChange={(e) => setPendingAction((prev) => ({ ...prev, percentClosed: e.target.value }))}
                    className="w-full bg-[var(--smc-surface-raised)] border border-[var(--smc-border)] px-3 py-2 outline-none focus:border-[var(--smc-accent)]"
                  />
                </label>
              )}
              <label className="space-y-1">
                <span className="text-[10px] uppercase tracking-wider text-[var(--smc-muted)] font-bold">
                  R Multiple (e.g. 1.25 or -0.5)
                </span>
                <input
                  type="number"
                  step="any"
                  value={pendingAction.pnlR}
                  onChange={(e) => setPendingAction((prev) => ({ ...prev, pnlR: e.target.value }))}
                  className="w-full bg-[var(--smc-surface-raised)] border border-[var(--smc-border)] px-3 py-2 outline-none focus:border-[var(--smc-accent)]"
                />
              </label>
            </div>
          )}

          {pendingAction.action === 'be' && (
            <p className="text-xs text-[var(--smc-muted)]">
              Move the recorded stop loss to entry ({pendingAction.trade.entry}). This does not close the trade.
            </p>
          )}
          {pendingAction.action === 'beClose' && (
            <p className="text-xs text-[var(--smc-muted)]">
              Record a paper-tracking close at 0.00R at entry ({pendingAction.trade.entry}).
            </p>
          )}
          {pendingAction.action === 'cancel' && (
            <p className="text-xs text-[var(--smc-muted)]">
              Mark this signal as cancelled without recording a win or loss.
            </p>
          )}

          <div className="flex gap-2">
            <button
              type="button"
              disabled={actionBusy}
              onClick={executeManagedAction}
              className="px-4 py-2 border border-[var(--smc-accent)] bg-[var(--smc-accent)] text-white text-xs font-bold uppercase tracking-wider disabled:opacity-50"
            >
              {actionBusy ? 'Saving...' : 'Confirm Update'}
            </button>
            <button
              type="button"
              disabled={actionBusy}
              onClick={() => setPendingAction(null)}
              className="px-4 py-2 border border-[var(--smc-border)] text-xs font-bold uppercase tracking-wider"
            >
              Dismiss
            </button>
          </div>
        </div>
      )}

      {error && (
        <div className="flex gap-2 items-start p-3.5 bg-rose-500/10 border border-rose-500/40 text-[12px] text-rose-700">
          <AlertCircle size={16} className="mt-0.5 shrink-0" />
          <span>{error}. Check that the backend is running and VITE_API_URL is configured.</span>
        </div>
      )}

      <div className="border border-[var(--smc-border)] bg-[var(--smc-surface-raised)] px-4 py-3 text-[11px] leading-relaxed text-[var(--smc-muted)]">
        <strong className="text-[var(--smc-text)]">Manual trade tracking:</strong> Execute and manage positions in your
        broker terminal, then record partial exits and final exits here. Moving SL to breakeven only updates the
        recorded stop.
      </div>

      {loading && !trades.length ? (
        <div className="border border-[var(--smc-border)] bg-[var(--smc-surface)] p-10 text-center text-[13px] text-[var(--smc-muted)]">
          Loading independent trade records…
        </div>
      ) : (
        <>
          <div className="grid lg:grid-cols-2 gap-4">
            <SystemPanel
              title="SMC Engine"
              subtitle="Independent rule-based engine signals"
              stats={grouped.engineStats}
              tone="engine"
            />
            <SystemPanel
              title="Gemini"
              subtitle="AI-decided signals, tracked separately"
              stats={grouped.geminiStats}
              tone="gemini"
            />
            <SystemPanel
              title="Contextual setups"
              subtitle="Non-primary chart setups tracked to outcome"
              stats={grouped.contextualStats}
              tone="engine"
            />
          </div>

          <section className="grid lg:grid-cols-2 gap-4">
            {['ENGINE', 'GEMINI'].map((system) => {
              const e = evaluationStats[system];
              const engine = system === 'ENGINE';
              return (
                <div
                  key={system}
                  className="border border-[var(--smc-border)] bg-[var(--smc-surface)] p-4"
                >
                  <div className="flex items-center justify-between">
                    <h2 className="font-bold text-sm uppercase tracking-wider">
                      {engine ? 'SMC Engine' : 'Gemini'} · Evaluation log
                    </h2>
                    <span className="text-[10px] text-[var(--smc-muted)]">5-minute snapshots</span>
                  </div>
                  <div className="grid grid-cols-3 gap-2 mt-3">
                    <Metric label="Evaluations" value={e.total} />
                    <Metric label="Scored" value={e.scored} />
                    <Metric
                      label="Average score"
                      value={e.average == null ? '—' : `${e.average.toFixed(1)}/20`}
                    />
                  </div>
                  <div className="flex flex-wrap gap-2 mt-3 text-[10px]">
                    {Object.entries(e.counts).map(([status, count]) => (
                      <span
                        key={status}
                        className="bg-[var(--smc-surface-raised)] border border-[var(--smc-border)] px-2 py-1"
                      >
                        {status}: <b>{count}</b>
                      </span>
                    ))}
                  </div>
                  <div className="mt-3 text-[10px] text-[var(--smc-muted)]">
                    Latest:{' '}
                    {e.recent
                      .slice(0, 4)
                      .map((x) => `${x.symbol} ${x.score20 == null ? '—' : `${x.score20}/20`} ${x.status}`)
                      .join(' · ') || 'No evaluation snapshots yet'}
                  </div>
                </div>
              );
            })}
          </section>

          <section className="border border-[var(--smc-border)] bg-[var(--smc-surface)] overflow-hidden">
            <div className="p-4 sm:p-5 border-b border-[var(--smc-border)]">
              <h2 className="text-[17px] font-semibold">Score evaluation comparison</h2>
              <p className="text-[11px] text-[var(--smc-muted)] mt-1">
                Independent score snapshots logged even when a setup is TESTING or WAITING.
              </p>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[760px] text-[11px]">
                <thead className="bg-[var(--smc-surface-raised)] text-[var(--smc-muted)] border-b border-[var(--smc-border)]">
                  <tr>
                    {['System', 'Time', 'Market', 'TF', 'Status', 'Direction', 'Score', 'Price'].map((h) => (
                      <th key={h} className="text-left px-4 py-3 uppercase tracking-wider font-bold">
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {filteredEvaluations.slice(0, 30).map((e) => (
                    <tr key={e.id} className="border-t border-[var(--smc-border)]">
                      <td className="px-4 py-2 font-bold">{e.system}</td>
                      <td className="px-4 py-2 whitespace-nowrap text-[var(--smc-muted)]">
                        {e.updatedAt ? new Date(e.updatedAt).toLocaleString() : '—'}
                      </td>
                      <td className="px-4 py-2 font-bold">{e.symbol}</td>
                      <td className="px-4 py-2">{e.tf}</td>
                      <td className="px-4 py-2">{e.status}</td>
                      <td className="px-4 py-2">{e.direction}</td>
                      <td className="px-4 py-2 font-mono">
                        {e.score20 == null ? '—' : `${e.score20}/20`}
                      </td>
                      <td className="px-4 py-2 font-mono">{formatPrice(e.symbol, e.price)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {!filteredEvaluations.length && (
                <div className="p-6 text-center text-xs text-[var(--smc-muted)]">
                  No score evaluations recorded yet. New scanner cycles will populate this section.
                </div>
              )}
            </div>
          </section>

          <section className="border border-[var(--smc-border)] bg-[var(--smc-surface)] overflow-hidden">
            <div className="p-4 sm:p-5 border-b border-[var(--smc-border)]">
              <h2 className="text-[17px] font-semibold">Performance breakdown</h2>
              <p className="text-[11px] text-[var(--smc-muted)] mt-1">
                By market, timeframe, session, and direction. Win rate = wins ÷ (wins + losses); BE is neutral.
              </p>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[680px] text-[11px]">
                <thead className="bg-[var(--smc-surface-raised)] text-[var(--smc-muted)] border-b border-[var(--smc-border)]">
                  <tr>
                    {['Dimension', 'Segment', 'Signals', 'Resolved', 'Win rate', 'Net R'].map((h) => (
                      <th key={h} className="text-left px-4 py-3 uppercase tracking-wider font-bold">
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {breakdown.map((r, i) => (
                    <tr key={`${r.dimension}-${r.segment}-${i}`} className="border-t border-[var(--smc-border)]">
                      <td className="px-4 py-2 text-[var(--smc-muted)]">{r.dimension}</td>
                      <td className="px-4 py-2 font-semibold">{r.segment}</td>
                      <td className="px-4 py-2">{r.signals}</td>
                      <td className="px-4 py-2">{r.closed}</td>
                      <td className="px-4 py-2">{r.winRate}</td>
                      <td className={`px-4 py-2 font-mono ${r.netR >= 0 ? 'text-emerald-700' : 'text-rose-700'}`}>
                        {formatSignedR(r.netR)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          <section className="border border-[var(--smc-border)] bg-[var(--smc-surface)] overflow-hidden">
            <div className="p-4 sm:p-5 border-b border-[var(--smc-border)] flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-[17px] font-semibold">Recent signal ledger</h2>
                <p className="text-[11px] text-[var(--smc-muted)] mt-1">
                  Latest 20 records · refreshes every 30 seconds
                </p>
              </div>
              <span className="text-[10px] text-[var(--smc-muted)]">
                {lastUpdated ? `Updated ${lastUpdated.toLocaleTimeString()}` : 'Not yet updated'}
              </span>
            </div>

            {!recent.length ? (
              <div className="p-9 text-center">
                <p className="text-[13px] font-semibold">No recorded signals yet</p>
                <p className="text-[11px] text-[var(--smc-muted)] mt-1">
                  Once either system publishes a signal, it will appear here.
                </p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[1100px] text-[11px]">
                  <thead className="bg-[var(--smc-surface-raised)] text-[var(--smc-muted)] border-b border-[var(--smc-border)]">
                    <tr>
                      {['System', 'Time', 'Market', 'Direction', 'Entry', 'SL', 'TP1', 'Score', 'Result', 'Realized R', 'Manage'].map(
                        (h) => (
                          <th key={h} className="text-left px-4 py-3 uppercase tracking-wider font-bold">
                            {h}
                          </th>
                        )
                      )}
                    </tr>
                  </thead>
                  <tbody>
                    {recent.map((t, i) => {
                      const origin = resolveOrigin(t);
                      const result = String(t.result || 'OPEN').toUpperCase();
                      const dir = String(t.side || t.direction || '').toUpperCase();
                      const closed = isTerminalStatus(t);
                      const ts = resolveTimestamp(t);

                      return (
                        <tr key={t.id || i} className="border-t border-[var(--smc-border)]">
                          <td className="px-4 py-3">
                            <span className="px-2 py-1 border border-[var(--smc-border)] bg-[var(--smc-surface-raised)] font-bold">
                              {origin === 'ENGINE' ? 'SMC ENGINE' : origin === 'GEMINI' ? 'GEMINI' : origin === 'CONTEXTUAL' ? 'CONTEXTUAL' : 'UNKNOWN'}
                            </span>
                          </td>
                          <td className="px-4 py-3 whitespace-nowrap text-[var(--smc-muted)]">
                            {ts ? new Date(ts).toLocaleString() : '—'}
                          </td>
                          <td className="px-4 py-3 font-bold">{t.symbol || '—'}</td>
                          <td
                            className={`px-4 py-3 font-bold ${
                              dir.includes('SELL') || dir.includes('BEAR') || dir.includes('SHORT')
                                ? 'text-rose-700'
                                : 'text-emerald-700'
                            }`}
                          >
                            {dir || '—'}
                          </td>
                          <td className="px-4 py-3 font-mono">{formatPrice(t.symbol, t.entry)}</td>
                          <td className="px-4 py-3 font-mono">{formatPrice(t.symbol, t.sl)}</td>
                          <td className="px-4 py-3 font-mono">{formatPrice(t.symbol, t.tp1)}</td>
                          <td className="px-4 py-3 font-mono">{t.score20 ?? t.engineScore20 ?? '—'}/20</td>
                          <td className="px-4 py-3">
                            <span
                              className={`px-2 py-1 border font-bold ${
                                result === 'WIN'
                                  ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700'
                                  : result === 'LOSS'
                                  ? 'border-rose-500/40 bg-rose-500/10 text-rose-700'
                                  : result === 'BE'
                                  ? 'border-sky-500/40 bg-sky-500/10 text-sky-700'
                                  : 'border-[var(--smc-border)] bg-[var(--smc-surface-raised)]'
                              }`}
                            >
                              {result}
                            </span>
                          </td>
                          <td className="px-4 py-3 font-mono">
                            {Number(t.pnlR) !== 0 || ['WIN', 'LOSS', 'BE'].includes(result)
                              ? formatSignedR(t.pnlR)
                              : '—'}
                            {t.partials?.length ? (
                              <div className="text-[9px] text-[var(--smc-muted)]">
                                {t.partials.length} partial(s) ·{' '}
                                {Number(t.partials.reduce((sum, p) => sum + Number(p.percentClosed || 0), 0)).toFixed(0)}%
                                closed
                              </div>
                            ) : null}
                          </td>
                          <td className="px-4 py-3">
                            <div className="flex flex-wrap gap-1 min-w-[220px]">
                              <button
                                type="button"
                                disabled={closed}
                                onClick={() => openManageDialog(t, 'partial')}
                                className="px-2 py-1 border border-[var(--smc-border)] bg-[var(--smc-surface-raised)] hover:border-[var(--smc-accent)] font-bold disabled:opacity-40"
                              >
                                Partial close
                              </button>
                              <button
                                type="button"
                                disabled={closed}
                                onClick={() => openManageDialog(t, 'close')}
                                className="px-2 py-1 border border-[var(--smc-border)] bg-[var(--smc-surface-raised)] hover:border-[var(--smc-accent)] font-bold disabled:opacity-40"
                              >
                                Final close
                              </button>
                              <button
                                type="button"
                                disabled={closed}
                                onClick={() => openManageDialog(t, 'be')}
                                className="px-2 py-1 border border-[var(--smc-border)] bg-[var(--smc-surface-raised)] hover:border-[var(--smc-accent)] font-bold disabled:opacity-40"
                              >
                                Move SL to BE
                              </button>
                              {String(t.beStatus || t.status).toUpperCase().includes('BE') && (
                                <button
                                  type="button"
                                  disabled={closed}
                                  onClick={() => openManageDialog(t, 'beClose')}
                                  className="px-2 py-1 border border-[var(--smc-border)] bg-[var(--smc-surface-raised)] hover:border-[var(--smc-accent)] font-bold disabled:opacity-40"
                                >
                                  Record BE exit
                                </button>
                              )}
                              <button
                                type="button"
                                disabled={closed}
                                onClick={() => openManageDialog(t, 'cancel')}
                                className="px-2 py-1 border border-[var(--smc-border)] bg-[var(--smc-surface-raised)] hover:border-rose-500 font-bold disabled:opacity-40"
                              >
                                Cancel
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </>
      )}

      <div className="text-[10px] text-[var(--smc-muted)] flex items-center gap-2">
        <TrendingUp size={13} /> Compare after a meaningful sample. A few trades are not enough to establish a
        statistical edge.
      </div>
    </div>
  );
}
