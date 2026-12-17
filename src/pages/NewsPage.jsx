import { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, CalendarDays, Clock3, RefreshCw, TrendingDown, TrendingUp, Minus } from 'lucide-react';
import { fetchDailyNews } from '../lib/api';
import { formatLagosDateTime } from '../lib/tradeHelpers';

function toneClass(bias) {
  if (bias === 'BULLISH') return 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700';
  if (bias === 'BEARISH') return 'border-rose-500/40 bg-rose-500/10 text-rose-700';
  if (bias === 'MIXED') return 'border-amber-500/40 bg-amber-500/10 text-amber-700';
  return 'border-[var(--smc-border)] bg-[var(--smc-surface-raised)] text-[var(--smc-muted)]';
}

function BiasIcon({ bias }) {
  if (bias === 'BULLISH') return <TrendingUp size={16} />;
  if (bias === 'BEARISH') return <TrendingDown size={16} />;
  return <Minus size={16} />;
}

export default function NewsPage() {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async (force = false) => {
    if (force) setRefreshing(true);
    else setLoading(true);
    setError('');
    try {
      const payload = await fetchDailyNews(force);
      setData(payload);
    } catch (e) {
      setError(e.message || 'Could not load high-impact news.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    load(false);
    const id = setInterval(() => load(false), 15 * 60 * 1000);
    return () => clearInterval(id);
  }, [load]);

  return (
    <div className="smc-page smc-page-news smc-view-news space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3 border border-[var(--smc-border)] bg-[var(--smc-surface)] p-5">
        <div>
          <div className="flex items-center gap-2 text-[var(--smc-accent)] text-[10px] font-bold uppercase tracking-[0.22em]">
            <CalendarDays size={14} /> Daily Macro Briefing
          </div>
          <h1 className="text-2xl font-bold tracking-tight mt-1">High-impact news</h1>
          <p className="text-xs text-[var(--smc-muted)] mt-1">
            Scheduled red-folder events, current directional bias, and conditional bullish/bearish scenarios for each instrument.
          </p>
        </div>
        <button
          type="button"
          onClick={() => load(true)}
          disabled={refreshing}
          className="flex items-center gap-2 border border-[var(--smc-border)] bg-[var(--smc-surface-raised)] hover:border-[var(--smc-accent)] px-4 py-2.5 text-xs font-bold uppercase tracking-wider disabled:opacity-50 transition"
        >
          <RefreshCw size={14} className={refreshing ? 'animate-spin' : ''} /> Refresh analysis
        </button>
      </div>

      {error && (
        <div className="border border-rose-500/40 bg-rose-500/10 p-4 text-sm text-rose-700">
          <AlertTriangle className="inline mr-2" size={16} />
          {error}
        </div>
      )}

      {loading && !data ? (
        <div className="border border-[var(--smc-border)] bg-[var(--smc-surface)] p-10 text-center text-sm text-[var(--smc-muted)]">
          Loading today&apos;s high-impact calendar and macro assessment…
        </div>
      ) : (
        data && (
          <>
            <div className="border border-[var(--smc-border)] bg-[var(--smc-surface)] p-4 sm:p-5">
              <div className="flex flex-wrap justify-between gap-2 pb-3 border-b border-[var(--smc-border)]">
                <div>
                  <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-[var(--smc-muted)]">
                    Lagos Date
                  </p>
                  <p className="font-bold mt-1">{data.date || '—'}</p>
                </div>
                <div className="text-right">
                  <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-[var(--smc-muted)]">
                    Analysis Model
                  </p>
                  <p className="font-semibold text-xs mt-1">{data.analysis?.model || '—'}</p>
                </div>
              </div>

              {data.stale && (
                <p className="text-xs text-amber-700 font-medium mt-3">
                  Showing last saved analysis; refresh failed: {data.refreshError || 'Unknown error'}
                </p>
              )}

              <p className="text-sm leading-relaxed mt-3">
                {data.analysis?.summary || 'No daily summary returned.'}
              </p>

              <p className="text-[10px] text-[var(--smc-muted)] mt-3">
                Analysis: {data.analysis?.analyzedAt ? formatLagosDateTime(data.analysis.analyzedAt) : '—'} ·
                Calendar generated:{' '}
                {data.calendar?.generatedAt ? formatLagosDateTime(data.calendar.generatedAt) : '—'}
              </p>
            </div>

            <section>
              <h2 className="font-bold text-xs uppercase tracking-[0.18em] text-[var(--smc-muted)] mb-3">
                Instrument impact & directional scenarios
              </h2>
              <p className="text-[11px] text-[var(--smc-muted)] -mt-2 mb-3">Bullish/bearish panels describe conditional reactions, not guaranteed price moves. For unreleased data, the actual direction remains unknown until the release and market reaction are observed.</p>
              <div className="grid sm:grid-cols-2 xl:grid-cols-4 gap-3">
                {(data.analysis?.instrumentBias || []).map((item) => (
                  <article
                    key={item.symbol}
                    className="border border-[var(--smc-border)] bg-[var(--smc-surface)] p-4"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="font-bold text-sm">{item.symbol}</h3>
                      <span
                        className={`flex items-center gap-1 border px-2 py-0.5 text-[10px] font-bold ${toneClass(
                          item.bias
                        )}`}
                      >
                        <BiasIcon bias={item.bias} />
                        {item.bias}
                      </span>
                    </div>
                    <p className="text-[10px] text-[var(--smc-muted)] mt-1">
                      Current bias confidence: {item.confidence ?? '—'}
                    </p>
                    <p className="text-xs text-[var(--smc-muted)] leading-relaxed mt-3">{item.baseCase || item.reason}</p>
                    <div className="mt-3 grid gap-2">
                      <div className="border border-emerald-500/25 bg-emerald-500/5 p-2.5">
                        <p className="text-[9px] font-bold uppercase tracking-wider text-emerald-700">Bullish scenario · what could push it up</p>
                        <p className="text-xs leading-relaxed mt-1">{item.bullishIf || 'No bullish scenario returned by the analysis.'}</p>
                      </div>
                      <div className="border border-rose-500/25 bg-rose-500/5 p-2.5">
                        <p className="text-[9px] font-bold uppercase tracking-wider text-rose-700">Bearish scenario · what could push it down</p>
                        <p className="text-xs leading-relaxed mt-1">{item.bearishIf || 'No bearish scenario returned by the analysis.'}</p>
                      </div>
                    </div>
                    {item.drivers?.length > 0 && <p className="text-[10px] text-[var(--smc-muted)] leading-relaxed mt-2">Drivers: {item.drivers.join(' · ')}</p>}
                    <p className="text-[10px] text-[var(--smc-muted)] leading-relaxed mt-2">Evidence: {item.reason}</p>
                  </article>
                ))}
              </div>
            </section>

            <section className="border border-[var(--smc-border)] bg-[var(--smc-surface)] overflow-hidden">
              <div className="p-4 border-b border-[var(--smc-border)] bg-[var(--smc-surface-raised)]">
                <h2 className="font-bold text-sm">Today&apos;s high-impact events</h2>
                <p className="text-[10px] text-[var(--smc-muted)] mt-1">
                  Scheduled releases and central-bank events · displayed in West Africa Time
                </p>
              </div>

              {data.calendar?.events?.length ? (
                <div className="divide-y divide-[var(--smc-border)]">
                  {data.calendar.events.map((ev) => (
                    <div
                      key={ev.id || `${ev.time}-${ev.title}`}
                      className="p-4 flex flex-wrap items-center gap-3 hover:bg-[var(--smc-surface-raised)] transition"
                    >
                      <div className="min-w-[120px]">
                        <p className="text-xs font-bold">{formatLagosDateTime(ev.time)}</p>
                        <p className="text-[10px] text-[var(--smc-muted)]">{ev.currency} · HIGH</p>
                      </div>
                      <div className="flex-1 min-w-[180px]">
                        <p className="text-sm font-semibold">{ev.title}</p>
                        <p className="text-[10px] text-[var(--smc-muted)]">
                          {ev.status}
                          {ev.confidence ? ` · ${String(ev.confidence).replaceAll('_', ' ')}` : ''}
                        </p>
                      </div>
                      <div className="text-[10px] text-[var(--smc-muted)] font-mono">
                        {ev.actual ? `Actual ${ev.actual}` : 'Actual pending'}
                        {ev.forecast ? ` · Forecast ${ev.forecast}` : ''}
                        {ev.previous ? ` · Previous ${ev.previous}` : ''}
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="p-7 text-center text-sm text-[var(--smc-muted)]">
                  No high-impact releases are listed for today.
                </div>
              )}
            </section>

            <div className="flex flex-wrap justify-between gap-2 text-[10px] text-[var(--smc-muted)]">
              <span className="flex items-center gap-1">
                <Clock3 size={12} /> Refreshes every 15 minutes · manual refresh available
              </span>
              <a
                href="https://showmytrades.com/tools/economic-calendar"
                target="_blank"
                rel="noreferrer"
                className="underline hover:text-[var(--smc-accent)]"
              >
                Economic calendar by ShowMyTrades
              </a>
            </div>
          </>
        )
      )}
    </div>
  );
}
