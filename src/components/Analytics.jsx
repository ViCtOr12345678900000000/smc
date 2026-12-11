import { useEffect, useState, useMemo, useCallback } from 'react';
import { AreaChart, Area, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid } from 'recharts';
import { fetchHistory } from '../lib/api';

const ANALYTICS_THEME_VARS = {
  '--smc-grad-hero': 'linear-gradient(135deg, #0b101b 0%, #152238 55%, #1f2e48 100%)',
  '--smc-grad-accent': 'linear-gradient(135deg, #b8922a 0%, #e0c15e 52%, #9d7919 100%)',
  '--smc-grad-surface': 'linear-gradient(180deg, rgba(255,255,255,0.98) 0%, rgba(249,246,239,0.94) 100%)',
  '--smc-grad-engine': 'linear-gradient(135deg, rgba(139,92,246,0.09) 0%, rgba(255,255,255,0.96) 100%)',
  '--smc-grad-gemini': 'linear-gradient(135deg, rgba(217,119,6,0.09) 0%, rgba(255,255,255,0.96) 100%)',
};

export default function Analytics() {
  const [curve, setCurve] = useState([]);
  const [meta, setMeta] = useState(null);
  const [gradeStats, setGradeStats] = useState(null);
  const [loading, setLoading] = useState(true);
  const [history, setHistory] = useState([]);
  const [selectedIdx, setSelectedIdx] = useState(0);
  const [tradeLedger, setTradeLedger] = useState([]);

  const applyEntry = useCallback((entry) => {
    const eq = entry.result?.equityCurve || [];
    setCurve(eq);
    setMeta({
      symbol: entry.symbol,
      tf: entry.tf,
      minScore: entry.minScore,
      minRR: entry.minRR,
      runAt: entry.runAt,
      totalTrades: entry.result?.totalTrades,
      winRate: entry.result?.winRate,
      netR: entry.result?.netR,
      maxDrawdown: entry.result?.maxDrawdown,
      finalEquity: entry.result?.finalEquity,
    });
    if (entry.result?.byGrade) setGradeStats(entry.result.byGrade);
    else setGradeStats(null);
  }, []);

  useEffect(() => {
    let active = true;
    const refreshLedger = () =>
      fetchHistory()
        .then((j) => {
          if (!active) return;
          setTradeLedger(Array.isArray(j) ? j : (j?.trades || j?.data || []));
        })
        .catch(() => {});

    refreshLedger();
    const timer = setInterval(refreshLedger, 15000);
    const onFocus = () => {
      if (document.visibilityState === 'visible') refreshLedger();
    };
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onFocus);

    try {
      const histRaw = localStorage.getItem('backtestHistory');
      const parsed = histRaw ? JSON.parse(histRaw) : [];
      const hist = Array.isArray(parsed) ? parsed.filter((x) => x && typeof x === 'object' && x.result) : [];
      if (!hist.length) {
        const saved = localStorage.getItem('lastBacktest');
        if (saved) {
          const legacy = JSON.parse(saved);
          if (legacy && legacy.result) hist.push(legacy);
        }
      }
      if (active) {
        setHistory(hist);
        if (hist[0]) applyEntry(hist[0]);
      }
    } catch {}

    if (active) setLoading(false);
    return () => {
      active = false;
      clearInterval(timer);
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onFocus);
    };
  }, [applyEntry]);

  const selectEntry = (idx) => {
    setSelectedIdx(idx);
    if (history[idx]) applyEntry(history[idx]);
  };

  const aggregate = useMemo(() => {
    const results = history.map((h) => h?.result || {}).filter((r) => Number.isFinite(Number(r.totalTrades)));
    const totalTrades = results.reduce((sum, r) => sum + (Number(r.totalTrades) || 0), 0);
    const weightedWins = results.reduce(
      (sum, r) => sum + ((Number(r.totalTrades) || 0) * (Number(r.winRate) || 0)) / 100,
      0
    );
    const netR = results.reduce((sum, r) => sum + (Number(r.netR) || 0), 0);
    const bestRun = results.reduce(
      (best, r) => (!best || Number(r.netR || 0) > Number(best.netR || 0) ? r : best),
      null
    );
    return {
      runs: results.length,
      totalTrades,
      winRate: totalTrades ? +((weightedWins / totalTrades) * 100).toFixed(1) : 0,
      netR: +netR.toFixed(2),
      bestRun: bestRun ? Number(bestRun.netR || 0) : null,
    };
  }, [history]);

  const systemStats = useMemo(
    () =>
      Object.fromEntries(
        ['ENGINE', 'GEMINI', 'CONTEXTUAL'].map((system) => {
          const rows = tradeLedger.filter((t) => {
            const origin = String(t.signalOrigin || t.system || t.origin || '').toUpperCase();
            const source = String(t.source || t.provider || '').toUpperCase();
            if (origin === 'CONTEXTUAL' || source.includes('CONTEXTUAL')) return system === 'CONTEXTUAL';
            if (
              ['ENGINE', 'SMC_ENGINE', 'ENGINE_INDEPENDENT'].includes(origin) ||
              source.includes('ENGINE_INDEPENDENT') ||
              source.includes('SMC-ENGINE')
            ) {
              return system === 'ENGINE';
            }
            if (
              ['GEMINI', 'GOOGLE_GEMINI'].includes(origin) ||
              source.includes('GEMINI') ||
              t.geminiModel ||
              t._usedModel
            ) {
              return system === 'GEMINI';
            }
            return false;
          });

          const closed = rows
            .map((t) => {
              const raw = t.pnlR ?? t.pnl_r ?? t.realizedR ?? t.realized_r;
              const pnl = raw == null || raw === '' ? null : Number(raw);
              const rawOutcome = String(t.result || t.status || '').toUpperCase();
              const outcome = Number.isFinite(pnl) ? (pnl > 0 ? 'WIN' : pnl < 0 ? 'LOSS' : 'BE') : rawOutcome;
              return { ...t, outcome, pnl };
            })
            .filter((t) => ['WIN', 'LOSS', 'BE'].includes(t.outcome) && Number.isFinite(t.pnl))
            .sort(
              (a, b) =>
                new Date(a.closedAt || a.closed_at || a.updatedAt || a.createdAt || 0) -
                new Date(b.closedAt || b.closed_at || b.updatedAt || b.createdAt || 0)
            );

          const wins = closed.filter((t) => t.outcome === 'WIN');
          const losses = closed.filter((t) => t.outcome === 'LOSS');
          const netR = closed.reduce((sum, t) => sum + t.pnl, 0);
          const avgWin = wins.length ? wins.reduce((sum, t) => sum + Math.max(0, t.pnl), 0) / wins.length : null;
          const avgLoss = losses.length
            ? Math.abs(losses.reduce((sum, t) => sum + Math.min(0, t.pnl), 0) / losses.length)
            : null;

          let equity = 0;
          let peak = 0;
          let maxDD = 0;
          for (const t of closed) {
            equity += t.pnl;
            peak = Math.max(peak, equity);
            maxDD = Math.max(maxDD, peak - equity);
          }

          return [
            system,
            {
              signals: rows.length,
              closed: closed.length,
              winRate:
                wins.length + losses.length
                  ? +((wins.length / (wins.length + losses.length)) * 100).toFixed(1)
                  : null,
              avgWin: avgWin == null ? null : +avgWin.toFixed(2),
              avgLoss: avgLoss == null ? null : +avgLoss.toFixed(2),
              maxDD: +maxDD.toFixed(2),
              netR: +netR.toFixed(2),
              wins: wins.length,
              losses: losses.length,
            },
          ];
        })
      ),
    [tradeLedger]
  );

  const totalPnl = useMemo(() => {
    if (curve.length < 2) return 0;
    return Math.round((Number(curve[curve.length - 1].equity) - Number(curve[0].equity)) * 100) / 100;
  }, [curve]);

  const isIntraday = ['5m', '15m', '30m', '1H'].includes(meta?.tf);
  const formatDay = (v) => {
    if (typeof v !== 'string' || !v.includes('T')) return v;
    return isIntraday ? `${v.slice(5, 10)} ${v.slice(11, 16)}` : v.slice(5, 10);
  };

  return (
    <div
      style={ANALYTICS_THEME_VARS}
      className="smc-ui-module smc-page smc-analytics-page smc-page-analytics space-y-5 font-sans antialiased text-[#161922]"
    >
      <section className="space-y-3">
        <div>
          <h3 className="font-serif font-semibold tracking-tight text-[18px] text-[#12161F]">
            Independent live-trading performance
          </h3>
          <p className="text-[11px] text-zinc-500 mt-1">
            Manually resolved and automatically tracked outcomes are separated by source: ENGINE, GEMINI and CONTEXTUAL.
          </p>
        </div>

        <div className="grid md:grid-cols-3 gap-3.5">
          {['ENGINE', 'GEMINI', 'CONTEXTUAL'].map((system) => {
            const x = systemStats[system];
            const engine = system !== 'GEMINI';
            return (
              <div
                key={system}
                style={{ backgroundImage: engine ? 'var(--smc-grad-engine)' : 'var(--smc-grad-gemini)' }}
                className={`rounded-2xl border p-4 shadow-[0_4px_18px_rgba(11,16,27,0.04)] ${
                  engine ? 'border-violet-200/90' : 'border-amber-200/90'
                }`}
              >
                <div className="flex items-center justify-between">
                  <p className={`text-xs font-mono font-extrabold tracking-wider ${engine ? 'text-violet-800' : 'text-amber-900'}`}>
                    {system === 'ENGINE' ? 'SMC ENGINE' : system === 'GEMINI' ? 'GEMINI' : 'CONTEXTUAL SETUPS'}
                  </p>
                  <span className="text-[10px] font-mono tabular-nums text-zinc-500">
                    Net {x.netR >= 0 ? `+${x.netR}R` : `${x.netR}R`}
                  </span>
                </div>
                <div className="mt-3 grid grid-cols-3 gap-2.5 text-[11px]">
                  <div>
                    <p className="text-zinc-500">Signals</p>
                    <b className="font-mono tabular-nums text-[#12161F]">{x.signals}</b>
                  </div>
                  <div>
                    <p className="text-zinc-500">Win rate</p>
                    <b className="font-mono tabular-nums text-[#12161F]">{x.winRate == null ? '—' : `${x.winRate}%`}</b>
                  </div>
                  <div>
                    <p className="text-zinc-500">Average win</p>
                    <b className="font-mono tabular-nums text-emerald-700">{x.avgWin == null ? '—' : `+${x.avgWin}R`}</b>
                  </div>
                  <div>
                    <p className="text-zinc-500">Average loss</p>
                    <b className="font-mono tabular-nums text-rose-700">{x.avgLoss == null ? '—' : `-${x.avgLoss}R`}</b>
                  </div>
                  <div>
                    <p className="text-zinc-500">Max drawdown</p>
                    <b className="font-mono tabular-nums text-rose-700">{x.closed ? `${x.maxDD.toFixed(2)}R` : '—'}</b>
                  </div>
                  <div>
                    <p className="text-zinc-500">W / L</p>
                    <b className="font-mono tabular-nums text-[#12161F]">
                      {x.wins} / {x.losses}
                    </b>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {history.length > 0 && (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          {[
            ['Saved Runs', aggregate.runs],
            ['Trades Tested', aggregate.totalTrades],
            ['Weighted Win Rate', `${aggregate.winRate}%`],
            ['Combined Net R', `${aggregate.netR > 0 ? '+' : ''}${aggregate.netR}R`],
          ].map(([label, value]) => (
            <div
              key={label}
              style={{ backgroundImage: 'var(--smc-grad-surface)' }}
              className="card border border-[#E6DEC8] rounded-2xl p-4 shadow-xs"
            >
              <p className="text-[10px] uppercase tracking-wider text-[#8C8476] font-bold">{label}</p>
              <p className="text-[20px] font-mono font-semibold text-[#1A1815] mt-1 tabular-nums">{value}</p>
            </div>
          ))}
        </div>
      )}

      {history.length > 1 && (
        <div
          style={{ backgroundImage: 'var(--smc-grad-surface)' }}
          className="card border border-[#E6DEC8] rounded-2xl p-4 flex flex-wrap items-center gap-2 shadow-xs"
        >
          <span className="text-[12px] text-[#6B655A] font-medium">Backtest:</span>
          <select
            value={selectedIdx}
            onChange={(e) => selectEntry(+e.target.value)}
            className="bg-white border border-[#E2D8C6] rounded-full px-3 py-2 text-[12px] font-mono tabular-nums outline-none focus:border-[#C6A664]"
          >
            {history.map((h, i) => (
              <option key={i} value={i}>
                {h.symbol} {h.tf} • {h.result?.totalTrades ?? 0} trades • {h.result?.netR ?? 0}R •{' '}
                {h.runAt?.slice(0, 10)}
              </option>
            ))}
          </select>
          <span className="text-[11px] text-[#8C8476] ml-auto font-mono tabular-nums">
            {history.length} saved runs — newest first
          </span>
        </div>
      )}

      <div
        style={{ backgroundImage: 'var(--smc-grad-surface)' }}
        className="card border border-[#E6DEC8] rounded-2xl p-5 shadow-[0_6px_24px_rgba(11,16,27,0.04)]"
      >
        <div className="flex items-baseline justify-between gap-2">
          <h3 className="font-serif font-semibold tracking-tight text-[17px] text-[#12161F]">
            Equity Curve — Real Backtest
          </h3>
          {curve.length > 0 && (
            <span
              className={`text-[12px] font-mono font-semibold tabular-nums ${
                totalPnl >= 0 ? 'text-emerald-700' : 'text-rose-700'
              }`}
            >
              {totalPnl >= 0 ? '+' : ''}${totalPnl.toLocaleString()} total
            </span>
          )}
        </div>
        <p className="text-[11px] font-mono tabular-nums text-[#6B655A] mt-1">
          {loading
            ? 'Loading...'
            : curve.length
            ? `${meta?.symbol} ${meta?.tf} • ${meta?.totalTrades} trades • ${meta?.winRate}% win • ${meta?.netR}R net • Run on ${meta?.runAt?.slice(0, 10)}`
            : 'No backtest yet — run one on the Backtest page.'}
        </p>

        {curve.length > 0 && meta?.maxDrawdown != null && (
          <div className="flex flex-wrap gap-3 mt-3">
            <span
              className={`text-[12px] font-mono font-medium tabular-nums px-3 py-1.5 rounded-full ${
                Number(meta.maxDrawdown) > 8
                  ? 'bg-rose-50 text-rose-700 border border-rose-200'
                  : 'bg-white/90 text-[#6B655A] border border-[#E2D8C6]'
              }`}
            >
              Max Drawdown: {meta.maxDrawdown}%{' '}
              {Number(meta.maxDrawdown) > 8
                ? '— over typical 8-10% propfirm limit!'
                : '— within typical 8-10% propfirm limit'}
            </span>
            {meta?.finalEquity != null && (
              <span className="text-[12px] font-mono font-medium tabular-nums px-3 py-1.5 rounded-full bg-white/90 text-[#6B655A] border border-[#E2D8C6]">
                Final Equity: ${Number(meta.finalEquity).toLocaleString()}
              </span>
            )}
          </div>
        )}

        <div className="h-[280px] mt-4">
          {loading ? (
            <div className="h-full flex items-center justify-center text-[13px] text-[#6B655A]">Loading...</div>
          ) : curve.length === 0 ? (
            <div className="h-full flex flex-col items-center justify-center gap-1 text-center">
              <span className="text-[13px] text-[#6B655A]">No real trades yet</span>
              <span className="text-[11px] text-[#8C8476]">Go to Backtest page → Run Backtest → Come back here.</span>
            </div>
          ) : (
            <ResponsiveContainer>
              <AreaChart data={curve}>
                <defs>
                  <linearGradient id="smcEquityFillGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#C6A664" stopOpacity={0.32} />
                    <stop offset="95%" stopColor="#C6A664" stopOpacity={0.02} />
                  </linearGradient>
                </defs>
                <CartesianGrid stroke="#E8E0D3" vertical={false} />
                <XAxis
                  dataKey="day"
                  tickFormatter={formatDay}
                  tick={{ fill: '#6B655A', fontSize: 11 }}
                  axisLine={false}
                  tickLine={false}
                />
                <YAxis
                  tick={{ fill: '#6B655A', fontSize: 11 }}
                  axisLine={false}
                  tickLine={false}
                  width={64}
                  domain={['auto', 'auto']}
                />
                <Tooltip
                  contentStyle={{
                    background: '#fff',
                    border: '1px solid #E8E0D3',
                    borderRadius: 12,
                    boxShadow: '0 8px 24px rgba(26,24,21,0.08)',
                  }}
                  formatter={(v) => [
                    `$${Number(v).toLocaleString(undefined, { maximumFractionDigits: 2 })}`,
                    'Equity',
                  ]}
                />
                <Area
                  type="monotone"
                  dataKey="equity"
                  stroke="#1A1815"
                  fill="url(#smcEquityFillGrad)"
                  strokeWidth={2.2}
                />
              </AreaChart>
            </ResponsiveContainer>
          )}
        </div>
        {curve.length > 0 && (
          <p className="text-[11px] text-[#8C8476] mt-2">
            Source: Last backtest you ran. This is real engine data, not mock.
          </p>
        )}
      </div>

      {gradeStats && (
        <div
          style={{ backgroundImage: 'var(--smc-grad-surface)' }}
          className="card border border-[#E6DEC8] rounded-2xl p-5 shadow-xs"
        >
          <h3 className="font-serif font-semibold tracking-tight text-[16px] text-[#12161F]">
            Win Rate by Grade — A+ / A / B
          </h3>
          <div className="grid grid-cols-3 gap-3 mt-4">
            {['A+', 'A', 'B'].map((g) => (
              <div key={g} className="bg-white/90 border border-[#E6DEC8] rounded-xl p-3 text-center">
                <p className="font-serif font-semibold text-[18px] text-[#12161F]">{g}</p>
                <p className="text-[12px] font-mono tabular-nums text-[#6B655A] mt-1">
                  {gradeStats[g]?.trades ?? 0} trades
                </p>
                <p className="text-[12px] font-mono font-medium tabular-nums mt-0.5 text-[#1A1815]">
                  {gradeStats[g]?.winRate ?? 0}% WR • {gradeStats[g]?.netR ?? 0}R
                </p>
              </div>
            ))}
          </div>
          <p className="text-[11px] text-[#8C8476] mt-3">
            Compare grades across a meaningful sample. Small sample sizes can produce unstable win rates; this breakdown is descriptive, not predictive.
          </p>
        </div>
      )}
    </div>
  );
}
