import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  ArrowLeft, ArrowDownRight, ArrowUpRight, Activity, BarChart3, CalendarDays, Layers,
  RefreshCw, ShieldCheck, Sigma, Target, TrendingDown, Trophy, Wallet,
} from 'lucide-react';
import {
  AreaChart, Area, BarChart, Bar, Cell, LineChart, Line, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid, ReferenceLine,
} from 'recharts';
import { fetchHistory } from '../lib/api';
import { computeTradeStats } from '../lib/tradeStats';
import {
  closedChronological, riskMetrics, sqnRating, equityAndDrawdown, drawdownSummary, rollingExpectancy,
  rDistribution, byWeekday, monthlyStats, weeklyConsistency, sampleConfidence,
} from '../lib/performanceAnalytics';

const GREEN = '#059669';
const RED = '#e11d48';
const INK = '#020617';

const resultOf = t => String(t?.result || 'OPEN').toUpperCase();
const dateOf = t => {
  const d = new Date(t?.createdAt || t?.confirmedAt || t?.time || t?.updatedAt || 0);
  return Number.isNaN(d.getTime()) || !d.getTime() ? null : d;
};
const sideOf = t => {
  const v = String(t?.side || t?.direction || t?.finalDecision || t?.bias || '').toLowerCase();
  if (['buy', 'bull', 'long'].some(x => v.includes(x))) return 'LONG';
  if (['sell', 'bear', 'short'].some(x => v.includes(x))) return 'SHORT';
  return '—';
};
const weekStart = d => {
  const x = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  x.setDate(x.getDate() - ((x.getDay() + 6) % 7));
  return x;
};
const keyOf = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const fmtDay = d => d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
const fmtR = v => (v === null || v === undefined || !Number.isFinite(v) ? '—' : `${v > 0 ? '+' : ''}${v.toFixed(2)}R`);
const fmtNum = v => (v === null || v === undefined || !Number.isFinite(v) ? '—' : v.toFixed(2));
const fmtPct = v => (v === null || v === undefined ? '—' : `${v}%`);
const fmtPF = v => (v === null || v === undefined ? '—' : v === Infinity ? '∞' : v.toFixed(2));
const toneR = v => (v > 0 ? 'text-emerald-700' : v < 0 ? 'text-rose-700' : 'text-slate-950');
const eyebrowCls = 'text-[10px] font-extrabold uppercase tracking-[.22em] text-slate-400';

function normalize(list) {
  return list
    .filter(t => t && typeof t === 'object')
    .map(t => ({ ...t, result: resultOf(t), pnlR: Number(t.pnlR ?? t.resultR) || 0, date: dateOf(t), side: sideOf(t), symbol: String(t.symbol || '—').toUpperCase() }))
    .filter(t => t.result !== 'CANCELLED');
}

function Stat({ label, value, note, tone = 'text-slate-950' }) {
  return (
    <article className="min-w-0 rounded-[24px] border border-slate-200/80 bg-white p-5 shadow-[0_16px_40px_rgba(15,23,42,.05)]">
      <p className={eyebrowCls}>{label}</p>
      <p className={`mt-3 truncate text-[26px] font-extrabold leading-none tracking-tight tabular-nums ${tone}`}>{value}</p>
      {note && <p className="mt-2 truncate text-[11px] font-medium text-slate-500">{note}</p>}
    </article>
  );
}

function Panel({ title, sub, icon: Icon, children }) {
  return (
    <section className="min-w-0 rounded-[28px] border border-slate-200/80 bg-white p-5 shadow-[0_20px_50px_rgba(15,23,42,.06)] sm:p-7">
      <div className="mb-6 flex items-start gap-4">
        {Icon && <span className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-slate-950" style={{ color: '#ffffff' }}><Icon size={18} /></span>}
        <div className="min-w-0">
          <h2 className="text-[18px] font-extrabold tracking-tight text-slate-950">{title}</h2>
          {sub && <p className="mt-0.5 text-[12px] leading-relaxed text-slate-500">{sub}</p>}
        </div>
      </div>
      {children}
    </section>
  );
}

function PeriodTable({ rows, firstHeader }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[720px] text-left text-[12px]">
        <thead>
          <tr className="border-b border-slate-200 text-[10px] font-extrabold uppercase tracking-[.14em] text-slate-400">
            <th className="py-3 pr-3">{firstHeader}</th>
            <th className="py-3 pr-3 text-right">Trades</th>
            <th className="py-3 pr-3 text-right">W / L / BE</th>
            <th className="py-3 pr-3 text-right">Open</th>
            <th className="py-3 pr-3 text-right">Win rate</th>
            <th className="py-3 pr-3 text-right">Net R</th>
            <th className="py-3 pr-3 text-right">Expectancy</th>
            <th className="py-3 pr-3 text-right">Profit factor</th>
            <th className="py-3 pr-3 text-right">Max DD</th>
            <th className="py-3 text-right">Cum R</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(w => (
            <tr key={w.key} className="border-b border-slate-100 transition last:border-0 hover:bg-slate-50">
              <td className="py-3.5 pr-3 font-extrabold text-slate-950">
                <span className="inline-flex items-center gap-1.5">
                  {w.closed > 0 && (w.netR > 0 ? <ArrowUpRight size={13} className="text-emerald-600" /> : w.netR < 0 ? <ArrowDownRight size={13} className="text-rose-600" /> : null)}
                  {w.label}
                </span>
              </td>
              <td className="py-3.5 pr-3 text-right tabular-nums text-slate-600">{w.signals}</td>
              <td className="py-3.5 pr-3 text-right tabular-nums text-slate-600">{w.wins} / {w.losses} / {w.be}</td>
              <td className="py-3.5 pr-3 text-right tabular-nums text-slate-600">{w.open}</td>
              <td className="py-3.5 pr-3 text-right tabular-nums text-slate-600">{fmtPct(w.winRate)}</td>
              <td className={`py-3.5 pr-3 text-right font-extrabold tabular-nums ${toneR(w.netR)}`}>{fmtR(w.netR)}</td>
              <td className="py-3.5 pr-3 text-right tabular-nums text-slate-600">{fmtR(w.expectancy)}</td>
              <td className="py-3.5 pr-3 text-right tabular-nums text-slate-600">{fmtPF(w.profitFactor)}</td>
              <td className="py-3.5 pr-3 text-right tabular-nums text-slate-600">{w.maxDD ? `-${w.maxDD.toFixed(2)}R` : '—'}</td>
              <td className={`py-3.5 text-right font-extrabold tabular-nums ${toneR(w.cumR)}`}>{fmtR(w.cumR)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function MiniTable({ head, children }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-left text-[12px]">
        <thead><tr className="border-b border-slate-200 text-[10px] font-extrabold uppercase tracking-[.14em] text-slate-400">{head.map((h, i) => <th key={h} className={`py-3 pr-3 ${i ? 'text-right' : ''} ${i === head.length - 1 ? 'pr-0' : ''}`}>{h}</th>)}</tr></thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  );
}

const tooltipStyle = { background: '#020617', border: '1px solid #020617', borderRadius: 14, fontSize: 12, color: '#ffffff', boxShadow: '0 16px 40px rgba(15,23,42,.25)' };
const CONFIDENCE_TONE = {
  amber: 'border-amber-200 bg-amber-50 text-amber-900',
  blue: 'border-slate-200 bg-white text-slate-800',
  green: 'border-emerald-200 bg-emerald-50 text-emerald-900',
};
const EMPTY_CHART = 'flex h-[220px] items-center justify-center rounded-[20px] border border-dashed border-slate-200 bg-slate-50 px-4 text-center text-[12px] font-medium text-slate-500';

export default function WeeklyPerformancePage() {
  const navigate = useNavigate();
  const [trades, setTrades] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async (quiet = false) => {
    if (!quiet) setRefreshing(true);
    try {
      setError('');
      const response = await fetchHistory();
      const list = Array.isArray(response) ? response : (Array.isArray(response?.trades) ? response.trades : []);
      setTrades(normalize(list));
    } catch (e) {
      setError(e?.message || 'Unable to load performance data. Check the API connection.');
    } finally { setLoading(false); setRefreshing(false); }
  }, []);

  useEffect(() => { load(true); const timer = setInterval(() => load(true), 30000); return () => clearInterval(timer); }, [load]);

  const overall = useMemo(() => computeTradeStats(trades), [trades]);
  const closed = useMemo(() => closedChronological(trades), [trades]);
  const risk = useMemo(() => riskMetrics(closed), [closed]);
  const confidence = useMemo(() => sampleConfidence(risk.n), [risk.n]);
  const equity = useMemo(() => equityAndDrawdown(closed).map(p => ({ ...p, whenLabel: p.when ? fmtDay(p.when) : '—' })), [closed]);
  const dd = useMemo(() => drawdownSummary(equity), [equity]);
  const rolling = useMemo(() => rollingExpectancy(closed, 20), [closed]);
  const distribution = useMemo(() => rDistribution(closed, 0.5), [closed]);
  const weekdays = useMemo(() => byWeekday(trades), [trades]);
  const months = useMemo(() => monthlyStats(trades), [trades]);

  const weeks = useMemo(() => {
    const map = new Map();
    for (const t of trades) {
      if (!t.date) continue;
      const key = keyOf(weekStart(t.date));
      if (!map.has(key)) map.set(key, { key, start: weekStart(t.date), rows: [] });
      map.get(key).rows.push(t);
    }
    let cum = 0;
    return [...map.values()].sort((a, b) => a.start - b.start).map(w => {
      const s = computeTradeStats(w.rows);
      cum = +(cum + s.netR).toFixed(2);
      const end = new Date(w.start); end.setDate(end.getDate() + 6);
      return { key: w.key, start: w.start, end, label: `${fmtDay(w.start)} – ${fmtDay(end)}`, short: fmtDay(w.start), ...s, cumR: cum };
    });
  }, [trades]);

  const consistency = useMemo(() => weeklyConsistency(weeks), [weeks]);
  const summary = useMemo(() => {
    const closedWeeks = weeks.filter(w => w.closed > 0);
    const profitable = closedWeeks.filter(w => w.netR > 0).length;
    const best = closedWeeks.reduce((b, w) => (!b || w.netR > b.netR ? w : b), null);
    const worst = closedWeeks.reduce((b, w) => (!b || w.netR < b.netR ? w : b), null);
    const avgWeekR = closedWeeks.length ? +(closedWeeks.reduce((s, w) => s + w.netR, 0) / closedWeeks.length).toFixed(2) : null;
    const avgTradesPerWeek = weeks.length ? +(overall.signals / weeks.length).toFixed(1) : null;
    return { closedWeeks: closedWeeks.length, profitable, best, worst, avgWeekR, avgTradesPerWeek };
  }, [weeks, overall]);

  const bySide = useMemo(() => ['LONG', 'SHORT'].map(side => ({ side, ...computeTradeStats(trades.filter(t => t.side === side)) })), [trades]);
  const bySymbol = useMemo(() => {
    const symbols = [...new Set(trades.map(t => t.symbol))];
    return symbols.map(symbol => ({ symbol, ...computeTradeStats(trades.filter(t => t.symbol === symbol)) })).sort((a, b) => b.netR - a.netR);
  }, [trades]);

  const weeklyBars = useMemo(() => weeks.filter(w => w.closed > 0).map(w => ({ label: w.short, netR: w.netR })), [weeks]);
  const hasData = trades.length > 0;
  const recovery = overall.maxDD > 0 ? +(overall.netR / overall.maxDD).toFixed(2) : null;

  return (
    <div className="mx-auto w-full max-w-[1440px] space-y-5 pb-8">
      <header className="relative overflow-hidden rounded-[32px] bg-slate-950 px-6 py-8 shadow-[0_24px_60px_rgba(15,23,42,.22)] sm:px-9 sm:py-10" style={{ color: '#ffffff' }}>
        <div className="pointer-events-none absolute -right-20 -top-32 h-72 w-72 rounded-full bg-white/10 blur-3xl" />
        <div className="relative">
          <div className="mb-7 flex flex-wrap items-center justify-between gap-3">
            <button type="button" onClick={() => navigate('/history')} className="inline-flex min-h-10 items-center gap-2 rounded-full border border-white/20 bg-white/5 px-4 text-[12px] font-bold transition hover:bg-white/10" style={{ color: '#ffffff' }}><ArrowLeft size={15} /> Back to Trade Journal</button>
            <button type="button" onClick={() => load(false)} disabled={refreshing} className="inline-flex min-h-10 items-center gap-2 rounded-full bg-white px-4 text-[12px] font-extrabold text-slate-950 transition hover:bg-slate-100 disabled:opacity-60"><RefreshCw size={14} className={refreshing ? 'animate-spin' : ''} /> Refresh</button>
          </div>
          <div className="mb-3 flex items-center gap-2 text-[10px] font-extrabold uppercase tracking-[.24em]" style={{ color: 'rgba(255,255,255,.55)' }}><Activity size={14} /> Performance analytics</div>
          <h1 className="text-[34px] font-extrabold leading-none tracking-tight sm:text-[42px]" style={{ color: '#ffffff' }}>Weekly performance</h1>
          <p className="mt-3 max-w-xl text-[13px] leading-relaxed" style={{ color: 'rgba(255,255,255,.62)' }}>Week-by-week results, risk metrics, equity, drawdown and whether the edge is actually holding.</p>
          {hasData && (
            <div className="mt-7 flex flex-wrap gap-2">
              <span className="rounded-full bg-white px-3.5 py-1.5 text-[11px] font-extrabold text-slate-950">Net {fmtR(overall.netR)}</span>
              <span className="rounded-full border border-white/20 bg-white/5 px-3.5 py-1.5 text-[11px] font-extrabold" style={{ color: '#ffffff' }}>{fmtPct(overall.winRate)} win rate</span>
              <span className="rounded-full border border-white/20 bg-white/5 px-3.5 py-1.5 text-[11px] font-extrabold" style={{ color: '#ffffff' }}>{overall.closed} closed · {overall.open} open</span>
              <span className="rounded-full border border-white/20 bg-white/5 px-3.5 py-1.5 text-[11px] font-extrabold" style={{ color: '#ffffff' }}>Expectancy {fmtR(overall.expectancy)}</span>
            </div>
          )}
        </div>
      </header>

      {error && <div className="rounded-[24px] border border-rose-200 bg-rose-50 p-5 text-[12px] font-semibold text-rose-700">{error}</div>}
      {loading && !hasData && <div className="text-[12px] text-slate-500">Loading performance data…</div>}
      {!loading && !hasData && !error && <div className="rounded-[28px] border border-slate-200 bg-white p-8 text-center text-[13px] text-slate-500 shadow-[0_20px_50px_rgba(15,23,42,.06)]">No trades recorded yet. Weekly analytics appear here once trades are logged.</div>}

      {hasData && (
        <>
          <div className={`rounded-[24px] border p-5 text-[12px] font-medium leading-relaxed shadow-[0_16px_40px_rgba(15,23,42,.04)] ${CONFIDENCE_TONE[confidence.tone]}`}>
            <span className="font-extrabold">Sample confidence: {confidence.level}.</span> {confidence.note}
          </div>

          <section className="grid grid-cols-2 gap-3 xl:grid-cols-6">
            <Stat label="Net result" value={fmtR(overall.netR)} note={`${overall.closed} closed trades`} tone={toneR(overall.netR)} />
            <Stat label="Win rate" value={fmtPct(overall.winRate)} note={`${overall.wins}W · ${overall.losses}L · ${overall.be}BE`} />
            <Stat label="Expectancy" value={fmtR(overall.expectancy)} note="Average R per closed trade" tone={toneR(overall.expectancy)} />
            <Stat label="Profit factor" value={fmtPF(overall.profitFactor)} note="Gross win ÷ gross loss" />
            <Stat label="Max drawdown" value={`-${overall.maxDD.toFixed(2)}R`} note="Largest peak-to-trough fall" tone="text-rose-700" />
            <Stat label="Recovery factor" value={recovery === null ? '—' : recovery.toFixed(2)} note="Net R ÷ max drawdown" />
          </section>

          <Panel title="Risk and quality" sub="Per-trade statistics on closed trades, R-multiple basis" icon={ShieldCheck}>
            <section className="grid grid-cols-2 gap-3 xl:grid-cols-4">
              <Stat label="SQN" value={fmtNum(risk.sqn)} note={`${sqnRating(risk.sqn)} · Van Tharp scale`} tone={toneR(risk.sqn)} />
              <Stat label="Sharpe per trade" value={fmtNum(risk.sharpePerTrade)} note="Mean R ÷ stdev of R" />
              <Stat label="Payoff ratio" value={fmtNum(risk.payoff)} note="Average win ÷ average loss" />
              <Stat label="Kelly fraction" value={fmtPct(risk.kellyPct)} note="Reference only, not sizing advice" />
              <Stat label="Median R" value={fmtR(risk.median)} note="Middle closed trade" tone={toneR(risk.median)} />
              <Stat label="Stdev of R" value={fmtNum(risk.stdev)} note="Dispersion of trade outcomes" />
              <Stat label="Largest win" value={fmtR(risk.largestWin)} note="Single best trade" tone="text-emerald-700" />
              <Stat label="Largest loss" value={fmtR(risk.largestLoss)} note="Single worst trade" tone="text-rose-700" />
            </section>
          </Panel>

          <section className="grid grid-cols-2 gap-3 xl:grid-cols-4">
            <Stat label="Profitable weeks" value={summary.closedWeeks ? `${Math.round(summary.profitable / summary.closedWeeks * 100)}%` : '—'} note={`${summary.profitable} of ${summary.closedWeeks} closed weeks`} tone="text-emerald-700" />
            <Stat label="Average week" value={fmtR(summary.avgWeekR)} note="Net R per closed week" tone={toneR(summary.avgWeekR)} />
            <Stat label="Weekly Sharpe" value={fmtNum(consistency.sharpeAnnual)} note={consistency.sharpeAnnual === null ? 'Needs 4+ closed weeks' : 'Annualised, weekly net R'} />
            <Stat label="Weekly stdev" value={fmtR(consistency.stdev)} note="Spread of weekly net R" />
            <Stat label="Best week" value={summary.best ? fmtR(summary.best.netR) : '—'} note={summary.best ? summary.best.label : 'No closed weeks'} tone="text-emerald-700" />
            <Stat label="Worst week" value={summary.worst ? fmtR(summary.worst.netR) : '—'} note={summary.worst ? summary.worst.label : 'No closed weeks'} tone="text-rose-700" />
            <Stat label="Avg trades / week" value={summary.avgTradesPerWeek ?? '—'} note={`${overall.signals} trades over ${weeks.length} weeks`} />
            <Stat label="Open trades" value={overall.open} note="Not yet resolved" />
          </section>

          <section className="grid grid-cols-2 gap-3 xl:grid-cols-4">
            <Stat label="Average win" value={fmtR(risk.avgWin)} note="Mean R of winning trades" tone="text-emerald-700" />
            <Stat label="Average loss" value={fmtR(risk.avgLoss)} note="Mean R of losing trades" tone="text-rose-700" />
            <Stat label="Longest win streak" value={risk.maxConsecWins} note="Consecutive wins" tone="text-emerald-700" />
            <Stat label="Longest loss streak" value={risk.maxConsecLosses} note={`Consecutive losses · longest losing-week run: ${consistency.longestLosingWeeks}`} tone="text-rose-700" />
          </section>

          <section className="grid gap-4 xl:grid-cols-2">
            <Panel title="Equity curve" sub="Cumulative R across closed trades, in close order" icon={BarChart3}>
              {equity.length < 2 ? <p className={EMPTY_CHART}>Close at least two trades to see the curve.</p> : (
                <div className="h-[240px] w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <AreaChart data={equity} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
                      <defs><linearGradient id="eqFill" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor={INK} stopOpacity={0.18} /><stop offset="100%" stopColor={INK} stopOpacity={0} /></linearGradient></defs>
                      <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                      <XAxis dataKey="n" tick={{ fontSize: 11, fill: '#94a3b8' }} axisLine={false} tickLine={false} label={{ value: 'Closed trade #', position: 'insideBottom', offset: -2, fontSize: 11, fill: '#94a3b8' }} />
                      <YAxis tick={{ fontSize: 11, fill: '#94a3b8' }} axisLine={false} tickLine={false} tickFormatter={v => `${v}R`} />
                      <ReferenceLine y={0} stroke="#cbd5e1" />
                      <Tooltip contentStyle={tooltipStyle} formatter={v => fmtR(v)} labelFormatter={(n, p) => `Trade ${n} · ${p?.[0]?.payload?.symbol || ''} · ${p?.[0]?.payload?.whenLabel || ''}`} />
                      <Area type="monotone" dataKey="cumR" name="Cumulative R" stroke={INK} strokeWidth={2.5} fill="url(#eqFill)" />
                    </AreaChart>
                  </ResponsiveContainer>
                </div>
              )}
            </Panel>

            <Panel title="Drawdown" sub={`Depth below the running peak · max ${dd.maxDD === null ? '—' : `${dd.maxDD}R`} · longest ${dd.longestTrades} trade${dd.longestTrades === 1 ? '' : 's'} underwater`} icon={TrendingDown}>
              {equity.length < 2 ? <p className={EMPTY_CHART}>Drawdown appears once two trades have closed.</p> : (
                <div className="h-[240px] w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <AreaChart data={equity} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
                      <defs><linearGradient id="ddFill" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor={RED} stopOpacity={0} /><stop offset="100%" stopColor={RED} stopOpacity={0.28} /></linearGradient></defs>
                      <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                      <XAxis dataKey="n" tick={{ fontSize: 11, fill: '#94a3b8' }} axisLine={false} tickLine={false} label={{ value: 'Closed trade #', position: 'insideBottom', offset: -2, fontSize: 11, fill: '#94a3b8' }} />
                      <YAxis tick={{ fontSize: 11, fill: '#94a3b8' }} axisLine={false} tickLine={false} tickFormatter={v => `${v}R`} domain={['dataMin', 0]} />
                      <ReferenceLine y={0} stroke="#cbd5e1" />
                      <Tooltip contentStyle={tooltipStyle} formatter={v => fmtR(v)} labelFormatter={(n, p) => `Trade ${n} · ${p?.[0]?.payload?.whenLabel || ''}`} />
                      <Area type="monotone" dataKey="ddR" name="Drawdown" stroke={RED} strokeWidth={2.5} fill="url(#ddFill)" />
                    </AreaChart>
                  </ResponsiveContainer>
                </div>
              )}
            </Panel>
          </section>

          <section className="grid gap-4 xl:grid-cols-2">
            <Panel title="Rolling expectancy" sub="Average R over the last 20 closed trades, so you can see whether the edge is holding" icon={Activity}>
              {rolling.length === 0 ? <p className={EMPTY_CHART}>Needs 20 closed trades before the rolling line appears.</p> : (
                <div className="h-[220px] w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <LineChart data={rolling} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                      <XAxis dataKey="n" tick={{ fontSize: 11, fill: '#94a3b8' }} axisLine={false} tickLine={false} label={{ value: 'Closed trade #', position: 'insideBottom', offset: -2, fontSize: 11, fill: '#94a3b8' }} />
                      <YAxis tick={{ fontSize: 11, fill: '#94a3b8' }} axisLine={false} tickLine={false} tickFormatter={v => `${v}R`} />
                      <ReferenceLine y={0} stroke="#cbd5e1" />
                      <Tooltip contentStyle={tooltipStyle} formatter={v => fmtR(v)} labelFormatter={n => `Through trade ${n}`} />
                      <Line type="monotone" dataKey="exp" name="Rolling expectancy" stroke={INK} strokeWidth={2.5} dot={false} />
                    </LineChart>
                  </ResponsiveContainer>
                </div>
              )}
            </Panel>

            <Panel title="R distribution" sub="How often trades closed in each 0.5R band" icon={Sigma}>
              {distribution.length === 0 ? <p className={EMPTY_CHART}>Close a trade to see the distribution.</p> : (
                <div className="h-[220px] w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={distribution} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                      <XAxis dataKey="label" tick={{ fontSize: 11, fill: '#94a3b8' }} axisLine={false} tickLine={false} label={{ value: 'R band (lower edge)', position: 'insideBottom', offset: -2, fontSize: 11, fill: '#94a3b8' }} />
                      <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#94a3b8' }} axisLine={false} tickLine={false} />
                      <Tooltip contentStyle={tooltipStyle} formatter={v => `${v} trades`} labelFormatter={(l, p) => (p?.[0]?.payload ? `${p[0].payload.lo}R to ${p[0].payload.hi}R` : l)} />
                      <Bar dataKey="count" name="Trades" radius={[8, 8, 0, 0]}>{distribution.map((b, i) => <Cell key={i} fill={b.lo >= 0 ? GREEN : RED} />)}</Bar>
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              )}
            </Panel>
          </section>

          <Panel title="Net R by week" sub="Green weeks closed in profit, red weeks closed in loss" icon={CalendarDays}>
            {weeklyBars.length === 0 ? <p className="text-[12px] text-slate-500">No closed weeks yet.</p> : (
              <div className="h-[220px] w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={weeklyBars} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                    <XAxis dataKey="label" tick={{ fontSize: 11, fill: '#94a3b8' }} axisLine={false} tickLine={false} />
                    <YAxis tick={{ fontSize: 11, fill: '#94a3b8' }} axisLine={false} tickLine={false} tickFormatter={v => `${v}R`} />
                    <ReferenceLine y={0} stroke="#cbd5e1" />
                    <Tooltip contentStyle={tooltipStyle} formatter={v => fmtR(v)} />
                    <Bar dataKey="netR" name="Net R" radius={[8, 8, 0, 0]}>{weeklyBars.map((w, i) => <Cell key={i} fill={w.netR >= 0 ? GREEN : RED} />)}</Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>
            )}
          </Panel>

          <Panel title="Monthly performance" sub="Calendar months, newest first. Cum R is the running total." icon={Layers}>
            <PeriodTable rows={[...months].reverse()} firstHeader="Month" />
          </Panel>

          <Panel title="Week by week" sub="Newest first. Weeks start Monday. Cum R is the running total." icon={Trophy}>
            <PeriodTable rows={[...weeks].reverse()} firstHeader="Week" />
          </Panel>

          <section className="grid gap-4 xl:grid-cols-3">
            <Panel title="By weekday" sub="Grouped by the day each trade was opened" icon={CalendarDays}>
              <MiniTable head={['Day', 'Closed', 'Win rate', 'Expectancy', 'Net R']}>
                {weekdays.map(r => (
                  <tr key={r.label} className="border-b border-slate-100 last:border-0 hover:bg-slate-50">
                    <td className="py-3 pr-3 font-extrabold text-slate-950">{r.label}</td>
                    <td className="py-3 pr-3 text-right tabular-nums text-slate-600">{r.closed}</td>
                    <td className="py-3 pr-3 text-right tabular-nums text-slate-600">{fmtPct(r.winRate)}</td>
                    <td className="py-3 pr-3 text-right tabular-nums text-slate-600">{fmtR(r.expectancy)}</td>
                    <td className={`py-3 text-right font-extrabold tabular-nums ${toneR(r.netR)}`}>{fmtR(r.netR)}</td>
                  </tr>
                ))}
              </MiniTable>
            </Panel>

            <Panel title="By direction" sub="Long and short results, closed trades only" icon={Target}>
              <MiniTable head={['Side', 'Closed', 'Win rate', 'Expectancy', 'Net R']}>
                {bySide.map(r => (
                  <tr key={r.side} className="border-b border-slate-100 last:border-0 hover:bg-slate-50">
                    <td className="py-3 pr-3">
                      <span className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[10px] font-extrabold ${r.side === 'LONG' ? 'border-emerald-200 bg-emerald-50 text-emerald-800' : 'border-rose-200 bg-rose-50 text-rose-800'}`}>
                        {r.side === 'LONG' ? <ArrowUpRight size={11} /> : <ArrowDownRight size={11} />} {r.side}
                      </span>
                    </td>
                    <td className="py-3 pr-3 text-right tabular-nums text-slate-600">{r.closed}</td>
                    <td className="py-3 pr-3 text-right tabular-nums text-slate-600">{fmtPct(r.winRate)}</td>
                    <td className="py-3 pr-3 text-right tabular-nums text-slate-600">{fmtR(r.expectancy)}</td>
                    <td className={`py-3 text-right font-extrabold tabular-nums ${toneR(r.netR)}`}>{fmtR(r.netR)}</td>
                  </tr>
                ))}
              </MiniTable>
            </Panel>

            <Panel title="By market" sub="Every symbol with trades, best performer first" icon={Wallet}>
              <MiniTable head={['Symbol', 'Trades', 'Win rate', 'Expectancy', 'Net R']}>
                {bySymbol.map(r => (
                  <tr key={r.symbol} className="border-b border-slate-100 last:border-0 hover:bg-slate-50">
                    <td className="py-3 pr-3 font-extrabold text-slate-950">{r.symbol}</td>
                    <td className="py-3 pr-3 text-right tabular-nums text-slate-600">{r.signals}</td>
                    <td className="py-3 pr-3 text-right tabular-nums text-slate-600">{fmtPct(r.winRate)}</td>
                    <td className="py-3 pr-3 text-right tabular-nums text-slate-600">{fmtR(r.expectancy)}</td>
                    <td className={`py-3 text-right font-extrabold tabular-nums ${toneR(r.netR)}`}>{fmtR(r.netR)}</td>
                  </tr>
                ))}
              </MiniTable>
            </Panel>
          </section>

          <div className="rounded-[24px] bg-slate-950 p-6 text-[12px] leading-relaxed" style={{ color: 'rgba(255,255,255,.68)' }}>
            <p className="mb-2 text-[10px] font-extrabold uppercase tracking-[.22em]" style={{ color: 'rgba(255,255,255,.45)' }}>Methodology</p>
            <p style={{ color: 'rgba(255,255,255,.68)' }}>Overall figures use the same calculation as the Performance page. Cancelled trades are excluded. Breakeven trades count toward net R, expectancy and the R statistics, but not win rate, and they neither extend nor break a streak. Open and pending trades are shown separately until they resolve. SQN is √N × mean R ÷ stdev of R. Sharpe ratios here are not risk-free-rate adjusted. Statistics from fewer than 30 trades are indicative only.</p>
          </div>
        </>
      )}
    </div>
  );
}
