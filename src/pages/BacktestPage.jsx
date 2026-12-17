import { useState } from 'react';
import { AreaChart, Area, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid } from 'recharts';
import { runBacktest } from '../lib/api';

const SYMBOLS = ['XAUUSD', 'XAGUSD', 'BTCUSD', 'ETHUSD', 'EURUSD', 'GBPUSD', 'AUDUSD', 'USDJPY'];
const INTRADAY_TFS = ['1H', '4H'];
const inputCls =
  'bg-[var(--smc-surface-raised)] border border-[var(--smc-border)] px-3.5 py-2 text-[13px] outline-none focus:border-[var(--smc-accent)] text-[var(--smc-text)] transition';

function gradeForTrade(t) {
  if (t.grade) return t.grade;
  const s = Number(t.score ?? 0);
  if (s >= 18) return 'A+';
  if (s >= 15) return 'A';
  if (s >= 12) return 'B';
  return 'C';
}

function computeByGrade(trades) {
  const byGrade = {};
  for (const t of trades || []) {
    const g = gradeForTrade(t);
    if (!byGrade[g]) byGrade[g] = { trades: 0, wins: 0, netR: 0 };
    byGrade[g].trades++;
    if (t.outcome === 'WIN') byGrade[g].wins++;
    byGrade[g].netR = Math.round((byGrade[g].netR + Number(t.pnlR || 0)) * 100) / 100;
  }
  for (const g of Object.keys(byGrade)) {
    byGrade[g].winRate = byGrade[g].trades ? Math.round((byGrade[g].wins / byGrade[g].trades) * 100) : 0;
  }
  return byGrade;
}

export default function BacktestPage() {
  const [symbol, setSymbol] = useState('XAUUSD');
  const [tf, setTf] = useState('1H');
  const [minScore, setMinScore] = useState(12);
  const [minRR, setMinRR] = useState(1.01);
  const [result, setResult] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const isFrozen = !!result?.settingsUsed?.frozen;
  const effectiveMinScore = result?.settingsUsed?.minScore ?? minScore;
  const effectiveMinRR = result?.settingsUsed?.minRR ?? minRR;

  const run = async () => {
    const parsedScore = Number(minScore);
    const parsedRR = Number(minRR);
    if (!Number.isFinite(parsedScore) || parsedScore < 0 || parsedScore > 20) {
      setError('Minimum score must be between 0 and 20.');
      return;
    }
    if (!Number.isFinite(parsedRR) || parsedRR < 0.5 || parsedRR > 10) {
      setError('Minimum R:R must be between 0.5 and 10.');
      return;
    }

    setLoading(true);
    setError('');
    try {
      const res = await runBacktest({ symbol, tf, limit: 2000, minScore: parsedScore, minRR: parsedRR });
      if (res?.error) throw new Error(res.error);
      const byGrade = res.byGrade || computeByGrade(res.trades);
      const enriched = { ...res, byGrade };
      setResult(enriched);

      const entry = {
        symbol,
        tf,
        minScore: res.settingsUsed?.minScore ?? parsedScore,
        minRR: res.settingsUsed?.minRR ?? parsedRR,
        runAt: new Date().toISOString(),
        result: enriched,
      };
      try {
        localStorage.setItem('lastBacktest', JSON.stringify(entry));
        const prev = JSON.parse(localStorage.getItem('backtestHistory') || '[]');
        const safePrev = Array.isArray(prev) ? prev : [];
        localStorage.setItem('backtestHistory', JSON.stringify([entry, ...safePrev].slice(0, 10)));
      } catch {}
    } catch (e) {
      setError(e.message || 'Backtest failed.');
    } finally {
      setLoading(false);
    }
  };

  const formatDay = (v) => {
    if (typeof v !== 'string' || !v.includes('T')) return v;
    return INTRADAY_TFS.includes(tf) ? `${v.slice(5, 10)} ${v.slice(11, 16)}` : v.slice(5, 10);
  };

  return (
    <div className="smc-page smc-backtest-page smc-page-backtest smc-view-backtest space-y-5">
      <div className="border border-[var(--smc-border)] bg-[var(--smc-surface)] p-5 sm:p-6">
        <p className="text-[10px] font-bold uppercase tracking-[0.22em] text-[var(--smc-accent)]">Historical Replay</p>
        <h2 className="font-serif font-semibold tracking-tight text-[22px] mt-1">
          Strategy Backtesting — Real Engine Replay
        </h2>
        <p className="text-[12px] text-[var(--smc-muted)] mt-1 leading-relaxed">
          Replays closed candles only without repainting or future lookahead. Uses the strategy engine with risk
          filters applied.
        </p>
        {result?.settingsUsed && (
          <p className="text-[11px] text-[var(--smc-accent)] font-medium mt-2">
            Using: Min Score {result.settingsUsed.minScore} / Min RR {result.settingsUsed.minRR}{' '}
            {result.settingsUsed.frozen ? '· Rules FROZEN — frontend values locked by backend' : ''}
          </p>
        )}
        {isFrozen && (
          <p className="text-[11px] text-rose-700 font-medium mt-1">
            Rules are FROZEN — Min Score and Min R:R inputs are locked. Unfreeze in Settings to modify them.
          </p>
        )}

        <div className="flex flex-wrap items-center gap-2.5 mt-4">
          <select value={symbol} onChange={(e) => setSymbol(e.target.value)} className={inputCls}>
            {SYMBOLS.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
          <select value={tf} onChange={(e) => setTf(e.target.value)} className={inputCls}>
            {['1H', '4H', '1D', '1W'].map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>
          <label className="text-[12px] text-[var(--smc-muted)] flex items-center gap-2">
            Min Score
            <input
              type="number"
              min="0"
              max="20"
              value={minScore}
              onChange={(e) => setMinScore(e.target.value === '' ? '' : Number(e.target.value))}
              disabled={isFrozen}
              className="w-[72px] bg-[var(--smc-surface-raised)] border border-[var(--smc-border)] px-3 py-2 text-[13px] disabled:opacity-50 outline-none focus:border-[var(--smc-accent)]"
            />
          </label>
          <label className="text-[12px] text-[var(--smc-muted)] flex items-center gap-2">
            Min R:R
            <input
              type="number"
              step="0.5"
              min="0.5"
              max="10"
              value={minRR}
              onChange={(e) => setMinRR(e.target.value === '' ? '' : Number(e.target.value))}
              disabled={isFrozen}
              className="w-[72px] bg-[var(--smc-surface-raised)] border border-[var(--smc-border)] px-3 py-2 text-[13px] disabled:opacity-50 outline-none focus:border-[var(--smc-accent)]"
            />
          </label>
          <button
            type="button"
            onClick={run}
            disabled={loading}
            className="border border-[var(--smc-accent)] bg-[var(--smc-accent)] text-white px-5 py-2 text-[12px] font-bold uppercase tracking-wider disabled:opacity-50 transition"
          >
            {loading ? 'Running...' : 'Run Backtest'}
          </button>
        </div>
      </div>

      {error && (
        <div className="border border-rose-500/40 bg-rose-500/10 p-4 text-center text-[13px] text-rose-700 font-medium">
          {error}
        </div>
      )}

      {result && result.totalTrades === 0 && (
        <div className="border border-[var(--smc-border)] bg-[var(--smc-surface)] p-5 text-center text-[13px] text-[var(--smc-muted)]">
          No trades passed Min Score {effectiveMinScore} / Min R:R {effectiveMinRR} under the current filter rules.
        </div>
      )}

      {result && result.totalTrades > 0 && (
        <>
          <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
            {[
              ['Total Trades', result.totalTrades],
              ['Win Rate', `${result.winRate}%`],
              ['Net R', `${result.netR}R`],
              ['Final Equity', `$${Number(result.finalEquity || 0).toLocaleString()}`],
              ['Max Drawdown', `${result.maxDrawdown}%`],
            ].map(([label, val]) => (
              <div key={label} className="border border-[var(--smc-border)] bg-[var(--smc-surface)] p-5">
                <p className="text-[10px] uppercase tracking-[0.18em] text-[var(--smc-muted)] font-bold">{label}</p>
                <p className="font-serif text-[24px] font-semibold tracking-tight mt-1 tabular">{val}</p>
              </div>
            ))}
          </div>

          <div className="border border-[var(--smc-border)] bg-[var(--smc-surface)] p-5">
            <h3 className="font-serif font-semibold tracking-tight text-[17px]">Equity Curve</h3>
            <div className="h-[280px] mt-3">
              <ResponsiveContainer>
                <AreaChart data={result.equityCurve || []}>
                  <CartesianGrid stroke="var(--smc-border)" vertical={false} />
                  <XAxis
                    dataKey="day"
                    tickFormatter={formatDay}
                    tick={{ fill: 'var(--smc-muted)', fontSize: 11 }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <YAxis
                    tick={{ fill: 'var(--smc-muted)', fontSize: 11 }}
                    axisLine={false}
                    tickLine={false}
                    width={64}
                    domain={['auto', 'auto']}
                  />
                  <Tooltip
                    contentStyle={{
                      background: 'var(--smc-surface)',
                      border: '1px solid var(--smc-border)',
                      borderRadius: 0,
                    }}
                    formatter={(v) => [`$${Number(v).toLocaleString(undefined, { maximumFractionDigits: 2 })}`, 'Equity']}
                  />
                  <Area
                    type="monotone"
                    dataKey="equity"
                    stroke="var(--smc-accent)"
                    fill="var(--smc-accent-soft)"
                    strokeWidth={2}
                  />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          </div>

          {result.byGrade && (
            <div className="border border-[var(--smc-border)] bg-[var(--smc-surface)] p-5">
              <h3 className="font-serif font-semibold tracking-tight text-[17px]">Win Rate by Grade — A+ / A / B / C</h3>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mt-4">
                {['A+', 'A', 'B', 'C'].map((g) => (
                  <div key={g} className="border border-[var(--smc-border)] bg-[var(--smc-surface-raised)] p-3.5 text-center">
                    <p className="font-serif font-semibold text-[18px]">{g}</p>
                    <p className="text-[12px] text-[var(--smc-muted)] mt-1">{result.byGrade[g]?.trades ?? 0} trades</p>
                    <p className="text-[12px] font-semibold mt-0.5 tabular">
                      {result.byGrade[g]?.winRate ?? 0}% WR · {result.byGrade[g]?.netR ?? 0}R
                    </p>
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="border border-[var(--smc-border)] bg-[var(--smc-surface)] overflow-hidden">
            <div className="overflow-x-auto overscroll-x-contain">
              <table className="w-full min-w-[900px] text-[12px]">
                <thead>
                  <tr className="text-left text-[var(--smc-muted)] border-b border-[var(--smc-border)] bg-[var(--smc-surface-raised)]">
                    {['Symbol', 'Dir', 'Entry', 'SL', 'TP1', 'R:R', 'Score', 'Grade', 'Outcome', 'P/L'].map((h) => (
                      <th key={h} className="px-5 py-3 text-[10px] uppercase tracking-[0.16em] font-bold">
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {(result.trades || []).map((t) => (
                    <tr key={t.id} className="border-b border-[var(--smc-border)] hover:bg-[var(--smc-surface-raised)]">
                      <td className="px-5 py-3 font-serif font-semibold">{t.symbol}</td>
                      <td className="px-5 py-3">{t.direction}</td>
                      <td className="px-5 py-3 font-mono tabular">{t.entry}</td>
                      <td className="px-5 py-3 font-mono tabular">{t.sl}</td>
                      <td className="px-5 py-3 font-mono tabular">{t.tp1}</td>
                      <td className="px-5 py-3 tabular">{t.rr}R</td>
                      <td className="px-5 py-3 tabular">{t.score}/100</td>
                      <td className="px-5 py-3 font-semibold">{gradeForTrade(t)}</td>
                      <td className="px-5 py-3">
                        <span
                          className={
                            t.outcome === 'WIN' ? 'text-emerald-700 font-semibold' : 'text-rose-700 font-semibold'
                          }
                        >
                          {t.outcome}
                        </span>
                      </td>
                      <td className="px-5 py-3 font-mono tabular">{t.pnlR}R</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
