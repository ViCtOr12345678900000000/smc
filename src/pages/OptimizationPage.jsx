import { useEffect, useState } from 'react';
import { API_URL } from '../lib/api';

const PROP_SCENARIOS = [
  ['Conservative', '40%', '1:2', '+$1,000'],
  ['Moderate', '45%', '1:2', '+$1,750'],
  ['Strong', '50%', '1:2', '+$2,500'],
  ['Excellent', '55%', '1:2', '+$3,250'],
  ['Exceptional', '60%', '1:2', '+$4,000'],
];

export default function OptimizationPage() {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    fetch(`${API_URL}/api/optimization`)
      .then(async (r) => {
        const json = await r.json().catch(() => ({}));
        if (!r.ok || json?.error) {
          throw new Error(json?.error || `Failed to load optimisation data (${r.status})`);
        }
        return json;
      })
      .then((json) => {
        if (!active) return;
        setData(json);
      })
      .catch((err) => {
        if (!active) return;
        setError(err.message || 'Unable to load strategy optimisation metrics.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, []);

  if (loading) {
    return (
      <div className="border border-[var(--smc-border)] bg-[var(--smc-surface)] p-6 text-[13px] text-[var(--smc-muted)]">
        Loading optimisation…
      </div>
    );
  }

  if (error) {
    return (
      <div className="border border-rose-500/40 bg-rose-500/10 p-5 text-[13px] text-rose-700 font-medium">
        {error}
      </div>
    );
  }

  const inSample = data?.inSample || { totalR: 0, winRate: 0 };
  const outOfSample = data?.outOfSample || { totalR: 0, winRate: 0 };
  const insights = Array.isArray(data?.insights) ? data.insights : [];

  return (
    <div className="smc-page smc-optimization-page smc-page-optimization smc-view-optimization space-y-5">
      <div className="border border-[var(--smc-border)] bg-[var(--smc-surface)] p-5 sm:p-6">
        <p className="text-[10px] font-bold uppercase tracking-[0.22em] text-[var(--smc-accent)]">
          Empirical Evaluation
        </p>
        <h2 className="font-serif font-semibold tracking-tight text-[22px] mt-1">
          Strategy Optimisation — Evidence, Not Assumptions
        </h2>
        <p className="text-[12px] text-[var(--smc-muted)] mt-1">
          Optimise for higher-quality setups rather than trade volume.
        </p>

        <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mt-4">
          {[
            ['Total Closed', data?.totalClosed ?? 0],
            ['In-Sample (First 50%)', `${inSample.totalR}R · ${inSample.winRate}% WR`],
            ['Out-of-Sample (Last 50%)', `${outOfSample.totalR}R · ${outOfSample.winRate}% WR`],
            ['Robust?', data?.isRobust ? 'Yes — OOS Profitable' : 'Need More Data'],
          ].map(([label, val]) => (
            <div
              key={label}
              className="bg-[var(--smc-surface-raised)] border border-[var(--smc-border)] p-3.5"
            >
              <p className="text-[10px] uppercase tracking-[0.16em] text-[var(--smc-muted)] font-bold">{label}</p>
              <p className="text-[15px] font-serif font-semibold tracking-tight mt-1 tabular">{val}</p>
            </div>
          ))}
        </div>

        {data?.recommendation && (
          <div className="mt-4 p-3.5 bg-[var(--smc-accent-soft)] border border-[var(--smc-accent)] text-[13px] font-medium">
            {data.recommendation}
          </div>
        )}
      </div>

      {insights.map((insight) => {
        const rows = Array.isArray(insight?.data) ? insight.data : [];
        return (
          <div
            key={insight.question}
            className="border border-[var(--smc-border)] bg-[var(--smc-surface)] p-5 overflow-hidden"
          >
            <h3 className="font-serif font-semibold tracking-tight text-[17px]">{insight.question}</h3>
            <div className="overflow-x-auto mt-3">
              <table className="w-full min-w-[600px] text-[12px]">
                <thead>
                  <tr className="text-left text-[var(--smc-muted)] border-b border-[var(--smc-border)] bg-[var(--smc-surface-raised)]">
                    {['Condition', 'Trades', 'Win Rate', 'Total R', 'Avg R', 'Verdict'].map((h) => (
                      <th key={h} className="px-3 py-2.5 font-bold uppercase tracking-wider text-[10px]">
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row) => (
                    <tr key={row.key} className="border-b border-[var(--smc-border)]">
                      <td className="px-3 py-2.5 font-serif font-semibold">{row.key}</td>
                      <td className="px-3 py-2.5 tabular">{row.trades}</td>
                      <td className="px-3 py-2.5 tabular">{row.winRate}%</td>
                      <td className="px-3 py-2.5 font-mono tabular">{row.totalR}R</td>
                      <td className="px-3 py-2.5 font-mono tabular">{row.avgR}R</td>
                      <td className="px-3 py-2.5">{row.verdict}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {rows.length === 0 && (
              <p className="text-[12px] text-[var(--smc-muted)] mt-3">
                No closed trades yet for this breakdown. Close trades in the History view to generate data.
              </p>
            )}
          </div>
        );
      })}

      <div className="border border-[var(--smc-border)] bg-[var(--smc-surface)] p-5 overflow-hidden">
        <h3 className="font-serif font-semibold tracking-tight text-[17px]">
          Risk Model Reference — $5,000 Account, $50 Risk (1%)
        </h3>
        <p className="text-[12px] text-[var(--smc-muted)] mt-1">
          Illustrative model assuming fixed $50 risk per trade at 1:2 R:R, before commissions or slippage.
        </p>
        <div className="overflow-x-auto mt-3">
          <table className="w-full min-w-[540px] text-[12px]">
            <thead>
              <tr className="text-left text-[var(--smc-muted)] border-b border-[var(--smc-border)] bg-[var(--smc-surface-raised)]">
                {['Scenario', 'Win Rate', 'Avg RR', 'Net After 100 Trades'].map((h) => (
                  <th key={h} className="px-3 py-2.5 text-[10px] uppercase tracking-wider font-bold">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {PROP_SCENARIOS.map((r) => (
                <tr key={r[0]} className="border-b border-[var(--smc-border)]">
                  <td className="px-3 py-2.5 font-serif font-semibold">{r[0]}</td>
                  <td className="px-3 py-2.5 tabular">{r[1]}</td>
                  <td className="px-3 py-2.5">{r[2]}</td>
                  <td className="px-3 py-2.5 font-mono font-semibold tabular">{r[3]}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="text-[11px] text-[var(--smc-muted)] mt-3">
          Positive expectancy requires Expectancy &gt; 0. For example, 45% win rate at 1:2 yields (0.45 × 2) − (0.55 × 1) =
          +0.35R per trade (+$1,750 across 100 trades at $50 risk).
        </p>
      </div>
    </div>
  );
}
