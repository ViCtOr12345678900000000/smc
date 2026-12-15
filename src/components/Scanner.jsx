import { useEffect, useMemo, useRef, useState } from 'react';
import { RefreshCw, Search, Activity, Bot, Cpu, Clock3, FlaskConical, BadgeCheck } from 'lucide-react';
import { fetchScanner, connectLivePrices } from '../lib/api';

const fmt = (v, d = 2) => (v == null || !Number.isFinite(Number(v)) ? '—' : Number(v).toFixed(d));
const dec = (s) => ({ BTCUSD: 0, EURUSD: 5, GBPUSD: 5, USDJPY: 3, ETHUSD: 2 }[s] ?? 2);
const getSystems = (row) =>
  row?.systems ||
  (row?.systemResults && { engine: row.systemResults.ENGINE, gemini: row.systemResults.GEMINI }) || {
    engine: row?.engineSignal || null,
    gemini: row?.signalOrigin === 'GEMINI' ? row : null,
  };
const statusOf = (data) => String(data?.validatedStatus || data?.status || 'WAITING').toUpperCase();

const SCANNER_THEME_VARS = {
  '--smc-grad-hero': 'linear-gradient(135deg, #0b101b 0%, #152238 55%, #1f2e48 100%)',
  '--smc-grad-surface': 'linear-gradient(180deg, rgba(255,255,255,0.98) 0%, rgba(248,247,244,0.95) 100%)',
  '--smc-grad-engine': 'linear-gradient(135deg, rgba(139,92,246,0.08) 0%, rgba(255,255,255,0.96) 100%)',
  '--smc-grad-gemini': 'linear-gradient(135deg, rgba(217,119,6,0.08) 0%, rgba(255,255,255,0.96) 100%)',
};


function AnalyticalReport({ report }) {
  if (!report) return null;
  const zones = Array.isArray(report.keyZones) ? report.keyZones : [];
  const confirmed = report.confirmation?.confirmed || [];
  const missing = report.confirmation?.missing || [];
  const rows = [
    ['1. Market Bias', report.marketBias || 'NEUTRAL'],
    ['2. Key Zones', zones.length ? zones.map(z => `${z.type}: ${z.low ?? '—'}–${z.high ?? '—'} (${z.timeframe || 'TF n/a'})`).join(' · ') : 'No verified zones returned'],
    ['3. Setup', report.setup || 'No qualified setup'],
    ['4. Confirmation', `Confirmed: ${confirmed.length ? confirmed.join('; ') : 'None'} | Missing: ${missing.length ? missing.join('; ') : 'None reported'}`],
    ['5. Score', `${report.score?.total ?? 0}/${report.score?.max ?? 20} · ${JSON.stringify(report.score?.breakdown || {})}`],
    ['6. Classification', report.classification || 'NOT READY'],
    ['7. Decision', report.decision || 'WAIT'],
    ['8. Entry', report.entry ?? '—'],
    ['9. Stop Loss', report.sl ?? '—'],
    ['10. TP1 / TP2 / TP3', `${report.tp1 ?? '—'} / ${report.tp2 ?? '—'} / ${report.tp3 ?? '—'}`],
    ['11. Risk-to-Reward', report.riskToReward == null ? 'Not valid / unavailable' : `${report.riskToReward}R`],
    ['12. Invalidation', report.invalidation || 'Not specified'],
  ];
  return (
    <details className="mt-3 rounded-lg border border-zinc-200 bg-white/90 p-2">
      <summary className="cursor-pointer text-[10px] font-extrabold uppercase tracking-wider text-zinc-700">Open 12-section analytical report</summary>
      <div className="mt-2 space-y-2">
        {rows.map(([label, value]) => (
          <div key={label} className="border-t border-zinc-100 pt-1.5">
            <p className="text-[9px] font-extrabold uppercase tracking-wide text-zinc-500">{label}</p>
            <p className="mt-0.5 break-words text-[10px] leading-relaxed text-zinc-700">{String(value)}</p>
          </div>
        ))}
        {report.rationale && <p className="text-[10px] leading-relaxed text-zinc-600">{report.rationale}</p>}
      </div>
    </details>
  );
}

function SystemCard({ name, data, symbol }) {
  const engine = name === 'SMC ENGINE';
  const status = statusOf(data);
  const side = String(data?.side || data?.direction || '—').toUpperCase();
  const score = data?.score20 ?? data?.score?.total;
  const report = data?.analyticalReport;
  const displayEntry = report ? report.entry : data?.entry;
  const displaySL = report ? report.sl : data?.sl;
  const displayTP1 = report ? report.tp1 : data?.tp1;
  const lowScore = status === 'CONFIRMED' && Number(score ?? 0) < 15;
  // Opaque emerald status chips remain legible on light, dark and gradient surfaces.
  const statusTone =
    status === 'CONFIRMED'
      ? 'text-white bg-emerald-800 border border-emerald-950'
      : status === 'TESTING'
      ? 'text-white bg-emerald-700 border border-emerald-900'
      : status === 'WAITING'
      ? 'text-emerald-950 bg-emerald-100 border border-emerald-600'
      : ['UNAVAILABLE', 'OFF'].includes(status)
      ? 'text-white bg-rose-700 border border-rose-900'
      : 'text-emerald-950 bg-emerald-50 border border-emerald-500';

  return (
    <div
      style={{ backgroundImage: engine ? 'var(--smc-grad-engine)' : 'var(--smc-grad-gemini)' }}
      className={`smc-system-candidate rounded-xl border p-3 ${
        engine ? 'border-violet-200/90' : 'border-amber-200/90'
      }`}
    >
      <div className="flex items-center justify-between gap-2">
        <span
          className={`flex items-center gap-1.5 text-[10px] font-mono font-extrabold tracking-wider ${
            engine ? 'text-violet-800' : 'text-amber-900'
          }`}
        >
          {engine ? <Cpu size={13} /> : <Bot size={13} />} {name}
        </span>
        <span className={`rounded-full px-2 py-0.5 text-[9px] font-mono font-extrabold ${statusTone}`}>
          {status}
        </span>
      </div>

      {lowScore && (
        <div className="mt-2 rounded-lg border border-amber-300 bg-amber-50 px-2 py-1.5 text-[9px] font-mono font-extrabold text-amber-800">
          ⚠ LOW SCORE — {score}/20 (below 15). Review manually.
        </div>
      )}

      <div className="mt-2 flex items-baseline justify-between">
        <span
          className={`text-sm font-mono font-extrabold ${
            side.includes('SELL') || side.includes('BEAR')
              ? 'text-rose-700'
              : side.includes('BUY') || side.includes('BULL')
              ? 'text-emerald-700'
              : 'text-zinc-500'
          }`}
        >
          {side}
        </span>
        <span className="text-[11px] font-mono tabular-nums font-bold text-zinc-500">
          {score == null ? '—' : `${score}/20`}
        </span>
      </div>

      <div className="mt-2 grid grid-cols-3 gap-2 text-[10px] font-mono tabular-nums">
        <div>
          <p className="text-zinc-400 font-sans">Entry</p>
          <b>{fmt(displayEntry, dec(symbol))}</b>
        </div>
        <div>
          <p className="text-zinc-400 font-sans">SL</p>
          <b>{fmt(displaySL, dec(symbol))}</b>
        </div>
        <div>
          <p className="text-zinc-400 font-sans">TP1</p>
          <b>{fmt(displayTP1, dec(symbol))}</b>
        </div>
      </div>

      <div className="mt-2 text-[10px] font-mono tabular-nums text-zinc-500">
        R:R {report ? (report.riskToReward == null ? '—' : `${fmt(report.riskToReward, 2)}R`) : (data?.rr == null ? '—' : `${fmt(data.rr, 2)}R`)}
      </div>
      <div className="mt-2 rounded-lg border border-white/80 bg-white/75 px-2 py-1.5 text-[9px] font-mono tabular-nums text-zinc-600">
        <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
          <span>ANALYSED PRICE <b className="text-zinc-900">{fmt(data?.analysisPrice, dec(symbol))}</b></span>
          <span>{data?.analysisAt ? `AT ${new Date(data.analysisAt).toLocaleString('en-GB', { timeZone: 'Africa/Lagos', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false })} WAT` : 'ANALYSIS TIME —'}</span>
        </div>
      </div>

      {data?.activeZone && (
        <p className="mt-2 text-[10px] text-zinc-500">
          Location: {data.activeZone.name || data.activeZone.type || 'Mapped zone'} ·{' '}
          {data.activeZone.status || data.reactionEvent?.status || 'WATCHING'}
        </p>
      )}

      {!engine && data?.directionalAudit && (
        <div className="mt-2 grid grid-cols-2 gap-2 rounded-lg border border-amber-100 bg-white/90 p-2 text-[9px]">
          {[['BUY', data.directionalAudit.buyAssessment], ['SELL', data.directionalAudit.sellAssessment]].map(([label, assessment]) => (
            <div key={label}>
              <p className={`font-extrabold uppercase ${label === 'BUY' ? 'text-emerald-700' : 'text-rose-700'}`}>{label} side · {assessment?.state || 'NOT EVALUATED'}</p>
              <p className="mt-0.5 text-zinc-600">Score: {assessment?.score20 == null ? '—' : `${assessment.score20}/20`}</p>
              {(assessment?.missingConditions || []).slice(0, 2).map((item, index) => <p key={index} className="mt-0.5 text-zinc-500">{item}</p>)}
            </div>
          ))}
        </div>
      )}
      {!engine && data?.setupCandidates?.length > 0 && (
        <p className="mt-2 text-[9px] text-zinc-500">Other candidates: {data.setupCandidates.map(c => `${c.side || '—'} ${c.model} (${c.state})`).join(' · ')}</p>
      )}

      {engine && (data?.regime?.regime || data?.lifecycleState || data?.rejectionDiagnostics?.rejectedAt) && (
        <div className="mt-2 rounded-lg border border-violet-100 bg-white/85 p-2 text-[9px] text-zinc-500">
          <div className="flex flex-wrap gap-x-3 gap-y-1">
            <span>
              Regime <b className="font-mono text-zinc-700">{String(data?.regime?.regime || 'UNKNOWN').replaceAll('_', ' ')}</b>
            </span>
            <span>
              Stage <b className="font-mono text-zinc-700">{String(data?.lifecycleState || 'SCANNING').replaceAll('_', ' ')}</b>
            </span>
          </div>
          {data?.candidateModels?.some((x) => x.state !== 'NOT_PRESENT') && (
            <p className="mt-1 font-mono">
              Models:{' '}
              {data.candidateModels
                .filter((x) => x.state !== 'NOT_PRESENT')
                .map((x) => `${x.model.replaceAll('_', ' ')} · ${x.state}`)
                .join(' | ')}
            </p>
          )}
          {data?.rejectionDiagnostics?.rejectedAt && (
            <p className="mt-1">Waiting: {String(data.rejectionDiagnostics.rejectedAt).replaceAll('_', ' ')}</p>
          )}
        </div>
      )}

      {data?.reason && <p className="mt-2 text-[10px] leading-relaxed text-zinc-600 line-clamp-2">{data.reason}</p>}
      <AnalyticalReport report={data?.analyticalReport} />
      {data?.error && <p className="mt-2 text-[10px] text-rose-600 line-clamp-2">{data.error}</p>}
    </div>
  );
}

const tabs = [
  { id: 'CONFIRMED', label: 'Confirmed', icon: BadgeCheck, help: 'Confirmed trade candidates from either independent system.' },
  { id: 'TESTING', label: 'Testing', icon: FlaskConical, help: 'Setups being evaluated; not published as trades.' },
  { id: 'WAITING', label: 'Waiting', icon: Clock3, help: 'No confirmation yet. Keep these under observation.' },
];

export default function Scanner({ onSelect, selected }) {
  const [rows, setRows] = useState([]);
  const diagnostics = rows.find((r) => r.scannerDiagnostics)?.scannerDiagnostics;
  const [loading, setLoading] = useState(true);
  const [manualRefreshing, setManualRefreshing] = useState(false);
  const manualRefreshLock = useRef(false);
  const hasLoaded = useRef(false);
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');
  const [updated, setUpdated] = useState(null);
  const [activeTab, setActiveTab] = useState('CONFIRMED');

  const load = async (force = false) => {
    if (force || !hasLoaded.current) setLoading(true);
    try {
      const result = await fetchScanner(force);
      const data = Array.isArray(result) ? result : result?.data || [];
      setRows(data);
      hasLoaded.current = true;
      setError('');
      setUpdated(new Date());
    } catch (e) {
      setError(e.message || 'Scanner unavailable');
    } finally {
      setLoading(false);
    }
  };

  const handleManualRefresh = async () => {
    if (manualRefreshLock.current) return;
    manualRefreshLock.current = true;
    setManualRefreshing(true);
    try { await load(true); }
    finally {
      manualRefreshLock.current = false;
      setManualRefreshing(false);
    }
  };

  useEffect(() => {
    load();
    // Keep the scanner snapshot on a five-minute cadence; price ticks remain live.
    const t = setInterval(() => load(), 300000);
    const stop = connectLivePrices((tick) => {
      if (tick?.type === 'price') {
        setRows((prev) =>
          prev.map((r) =>
            r.symbol === tick.symbol ? { ...r, price: tick.price, livePrice: tick.price, currentPrice: tick.price } : r
          )
        );
        return;
      }
      if (tick?.type === 'alert' && tick.symbol) {
        const origin = String(tick.signalOrigin || '').toUpperCase();
        const key = origin === 'ENGINE' ? 'engine' : origin === 'GEMINI' ? 'gemini' : null;
        setRows((prev) => {
          const idx = prev.findIndex((r) => r.symbol === tick.symbol);
          const base = idx >= 0 ? prev[idx] : { symbol: tick.symbol };
          const systems = key
            ? { ...(base.systems || {}), [key]: { ...(base.systems?.[key] || {}), ...tick, system: origin } }
            : base.systems;
          const nextRow = {
            ...base,
            ...(systems ? { systems } : {}),
            price: tick.livePrice ?? tick.price ?? base.price,
            livePrice: tick.livePrice ?? tick.price ?? base.livePrice,
          };
          if (idx < 0) return [...prev, nextRow];
          const next = [...prev];
          next[idx] = nextRow;
          return next;
        });
      }
    });
    return () => {
      clearInterval(t);
      stop?.();
    };
  }, []);

  const filtered = useMemo(
    () => rows.filter((r) => String(r.symbol || '').toUpperCase().includes(query.toUpperCase())),
    [rows, query]
  );

  const groupByInstrumentStatus = (sourceRows) => {
    const result = { CONFIRMED: [], TESTING: [], WAITING: [] };
    const seen = new Set();
    sourceRows.forEach((row) => {
      const symbol = String(row?.symbol || '').toUpperCase();
      if (!symbol || seen.has(symbol)) return;
      seen.add(symbol);
      const systems = getSystems(row) || {};
      const statuses = ['engine', 'gemini']
        .map((k) => systems[k] ? statusOf(systems[k]) : null)
        .filter(Boolean);
      // Include an explicit instrument-level status when a scanner snapshot has
      // not yet supplied the per-system detail. Never let an empty systems object
      // hide a confirmed/testing instrument from the headline totals.
      const topLevelStatus = row?.validatedStatus || row?.status;
      if (topLevelStatus) statuses.push(String(topLevelStatus).toUpperCase());
      // Count each instrument once. CONFIRMED takes precedence over TESTING,
      // which takes precedence over WAITING when the two independent systems differ.
      const bucket = statuses.includes('CONFIRMED') ? 'CONFIRMED' : statuses.includes('TESTING') ? 'TESTING' : 'WAITING';
      result[bucket].push(row);
    });
    return result;
  };

  // Headline totals represent the full scanner universe; search only filters the list below.
  const totals = useMemo(() => groupByInstrumentStatus(rows), [rows]);
  const grouped = useMemo(() => groupByInstrumentStatus(filtered), [filtered]);
  const active = grouped[activeTab] || [];

  return (
    <section
      style={SCANNER_THEME_VARS}
      className="smc-scanner-module smc-page-scanner overflow-hidden rounded-[26px] border border-[#E6DEC8] bg-[#F8F7F4] shadow-sm font-sans antialiased"
    >
      <header
        style={{ backgroundImage: 'var(--smc-grad-hero)' }}
        className="relative overflow-hidden p-5 text-white sm:p-7"
      >
        <div className="pointer-events-none absolute -right-12 -top-20 h-64 w-64 rounded-full border border-amber-300/15" />
        <div className="pointer-events-none absolute -right-2 -top-10 h-44 w-44 rounded-full border border-cyan-300/15" />
        <div className="relative flex flex-wrap items-start justify-between gap-4">
          <div>
            <div className="flex items-center gap-2 text-[10px] font-mono font-bold uppercase tracking-[.22em] text-amber-300">
              <Activity size={13} /> Market intelligence
            </div>
            <h2 className="mt-2 font-serif text-2xl font-semibold tracking-tight sm:text-3xl">
              Opportunity Scanner
            </h2>
            <p className="mt-1 max-w-lg text-xs leading-relaxed text-slate-300">
              Two independent analysts. Both directions. Only validated setups advance.
            </p>
          </div>
          <button
            type="button"
            onClick={handleManualRefresh}
            disabled={manualRefreshing}
            className="flex items-center gap-2 rounded-xl border border-white/15 bg-white/10 px-4 py-2.5 text-xs font-bold transition hover:bg-white/15"
          >
            <RefreshCw size={14} className={manualRefreshing ? 'animate-spin' : ''} /> {manualRefreshing ? 'Refreshing…' : 'Refresh scan'}
          </button>
        </div>
        <div className="relative mt-5 flex flex-wrap items-center gap-2">
          <span className="rounded-lg border border-white/10 bg-white/[.07] px-3 py-2 text-[10px] font-mono tabular-nums text-slate-300">
            {updated ? `Last scan · ${updated.toLocaleTimeString()}` : 'Waiting for market data'}
          </span>
          <label className="flex items-center gap-2 rounded-lg border border-white/10 bg-white/[.07] px-3 py-2">
            <Search size={12} className="text-slate-400" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Find instrument"
              className="w-32 bg-transparent font-mono text-xs outline-none placeholder:text-slate-400"
            />
          </label>
          <span className="ml-auto flex items-center gap-1.5 text-[10px] font-mono text-emerald-300">
            <i className="h-1.5 w-1.5 rounded-full bg-emerald-400" /> Independent systems
          </span>
        </div>
      </header>

      {diagnostics && (
        <div className="grid grid-cols-2 gap-2 border-b border-[#EAE6DE] bg-white p-3 sm:grid-cols-4 font-mono tabular-nums">
          <div className="rounded-2xl bg-[#F6F5F2] p-3">
            <p className="text-[9px] font-sans font-bold uppercase tracking-wider text-zinc-400">Symbols scanned</p>
            <b className="mt-1 block text-2xl text-zinc-900">{diagnostics.symbolsScanned}</b>
          </div>
          <div className="rounded-2xl bg-emerald-50 p-3">
            <p className="text-[9px] font-sans font-bold uppercase tracking-wider text-emerald-700">Bullish candidates</p>
            <b className="mt-1 block text-2xl text-emerald-800">{diagnostics.bullishCandidates}</b>
          </div>
          <div className="rounded-2xl bg-rose-50 p-3">
            <p className="text-[9px] font-sans font-bold uppercase tracking-wider text-rose-700">Bearish candidates</p>
            <b className="mt-1 block text-2xl text-rose-800">{diagnostics.bearishCandidates}</b>
          </div>
          <div className="rounded-2xl bg-violet-50 p-3">
            <p className="text-[9px] font-sans font-bold uppercase tracking-wider text-violet-700">Gemini reviews</p>
            <b className="mt-1 block text-2xl text-violet-800">{diagnostics.geminiSubmitted}</b>
          </div>
          <div className="col-span-2 rounded-2xl border border-zinc-100 bg-white p-3 sm:col-span-4">
            <p className="text-[10px] font-sans font-extrabold uppercase tracking-wider text-zinc-500">Gemini two-sided opportunity audit</p>
            <div className="mt-2 flex flex-wrap gap-3 text-[10px] font-mono">
              <span className="rounded-lg bg-emerald-50 px-2 py-1 text-emerald-800">BUY candidates: <b>{diagnostics.geminiBullishCandidates ?? 0}</b></span>
              <span className="rounded-lg bg-rose-50 px-2 py-1 text-rose-800">SELL candidates: <b>{diagnostics.geminiBearishCandidates ?? 0}</b></span>
              <span className="rounded-lg bg-emerald-50 px-2 py-1 text-emerald-800">BUY confirmed: <b>{diagnostics.geminiBuyConfirmed ?? 0}</b></span>
              <span className="rounded-lg bg-rose-50 px-2 py-1 text-rose-800">SELL confirmed: <b>{diagnostics.geminiSellConfirmed ?? 0}</b></span>
            </div>
          </div>
          <div className="col-span-2 rounded-2xl border border-zinc-100 bg-white p-3 sm:col-span-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-[10px] font-sans font-extrabold uppercase tracking-wider text-zinc-500">
                Decision pipeline
              </p>
              <div className="flex flex-wrap gap-3 text-[10px] text-zinc-500">
                <span>
                  Engine rejected <b className="text-zinc-800">{diagnostics.engineRejected}</b>
                </span>
                <span>
                  Gemini rejected <b className="text-zinc-800">{diagnostics.geminiRejected}</b>
                </span>
                <span>
                  Gemini submitted <b className="text-zinc-800">{diagnostics.geminiSubmitted}</b>
                </span>
              </div>
            </div>
            {Object.keys(diagnostics.rejections || {}).length > 0 && (
              <details className="mt-2 font-sans">
                <summary className="cursor-pointer text-[10px] font-bold text-zinc-600">
                  Inspect rejection reasons
                </summary>
                <div className="mt-2 flex flex-wrap gap-2 font-mono">
                  {Object.entries(diagnostics.rejections)
                    .sort((a, b) => b[1] - a[1])
                    .map(([reason, count]) => (
                      <span key={reason} className="rounded-lg bg-zinc-100 px-2 py-1 text-[9px] text-zinc-600">
                        {count}× {reason}
                      </span>
                    ))}
                </div>
              </details>
            )}
          </div>
        </div>
      )}

      <div className="p-3 sm:p-5">
        <div className="mb-3 grid grid-cols-3 gap-2" aria-label="Instrument status totals">
          {[
            { id: 'CONFIRMED', label: 'Confirmed instruments' },
            { id: 'TESTING', label: 'Testing instruments' },
            { id: 'WAITING', label: 'Waiting instruments' },
          ].map((item) => (
            <div key={item.id} className="min-w-0 rounded-xl border border-emerald-800 bg-emerald-700 px-2 py-2.5 text-center text-white shadow-sm">
              <p className="text-[8px] font-extrabold uppercase leading-tight tracking-wide text-emerald-50 sm:text-[10px]">{item.label}</p>
              <p className="mt-1 text-xl font-black font-mono tabular-nums leading-none sm:text-2xl">{totals[item.id].length}</p>
            </div>
          ))}
        </div>
        <div className="grid grid-cols-3 gap-2">
          {tabs.map((tab) => {
            const Icon = tab.icon;
            const count = grouped[tab.id].length;
            const isActive = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                aria-pressed={isActive}
                style={isActive ? { backgroundImage: 'var(--smc-grad-hero)' } : undefined}
                className={`flex min-w-0 items-center justify-center gap-2 rounded-2xl border px-2 py-3.5 text-xs font-extrabold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 focus-visible:ring-offset-2 ${
                  isActive
                    ? 'border-emerald-900 bg-emerald-800 text-white shadow-md'
                    : 'border-emerald-700 bg-emerald-50 text-emerald-950 hover:bg-emerald-100'
                }`}
              >
                <Icon size={15} />
                <span>{tab.label}</span>
                <span
                  className={`rounded-full px-2 py-0.5 font-mono tabular-nums text-[10px] font-black ${
                    isActive ? 'bg-white text-emerald-900' : 'bg-emerald-700 text-white'
                  }`}
                >
                  {count}
                </span>
              </button>
            );
          })}
        </div>

        <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
          <p className="text-[10px] text-zinc-500">{tabs.find((t) => t.id === activeTab)?.help}</p>
          <span className="text-[9px] font-mono font-semibold text-zinc-400">
            Engine ≠ Gemini · separate verdicts
          </span>
        </div>

        <div className="mt-3 grid grid-cols-1 gap-3 xl:grid-cols-2">
          {active.map((row) => {
            const systems = getSystems(row);
            const isCardSelected = selected === row.symbol;
            return (
              <article
                key={row.symbol}
                className={`overflow-hidden rounded-2xl border bg-white shadow-[0_2px_12px_rgba(20,25,30,.035)] ${
                  isCardSelected ? 'border-[#C9A227]' : 'border-[#E6DEC8]'
                }`}
              >
                <button
                  type="button"
                  onClick={() =>
                    onSelect?.({ symbol: row.symbol, price: row.price ?? row.livePrice ?? row.currentPrice ?? 0 })
                  }
                  className="flex w-full items-center justify-between gap-3 border-b border-[#F0ECE5] bg-white px-4 py-3 text-left transition hover:bg-[#FBFAF7]"
                >
                  <div>
                    <span className={`font-mono text-sm font-black tracking-wide ${
                  (totals.CONFIRMED.some((item) => item.symbol === row.symbol))
                    ? 'text-emerald-900'
                    : totals.TESTING.some((item) => item.symbol === row.symbol)
                    ? 'text-emerald-700'
                    : 'text-emerald-600'
                }`}>{row.symbol}</span>
                    <span className="ml-2 rounded-md bg-[#F2F0EA] px-2 py-1 font-mono text-[9px] font-bold text-zinc-600">
                      OPEN LIVE CHART ↗
                    </span>
                  </div>
                  <span className="flex flex-col items-end font-mono tabular-nums">
                    <small className="text-[8px] font-bold tracking-wider text-zinc-400">LIVE PRICE</small>
                    <b className="text-xs text-zinc-700">{fmt(row.price ?? row.livePrice ?? row.currentPrice, dec(row.symbol))}</b>
                  </span>
                </button>
                {row.confluence && (
                  <div className="mx-3 mt-3 rounded-lg border border-sky-200 bg-sky-50 px-3 py-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <b className="text-[10px] uppercase tracking-wider text-sky-900">Decision & Confluence · {row.confluence.classification} · {row.confluence.finalDecision || 'WAIT'}</b>
                      <span className="text-[9px] font-mono text-sky-700">Advisory · independent verdicts preserved</span>
                    </div>
                    <p className="mt-1 text-[10px] leading-relaxed text-sky-900">{row.confluence.note}</p>
                  </div>
                )}
                <div className="grid grid-cols-1 gap-2 p-3 md:grid-cols-2">
                  <SystemCard
                    name="SMC ENGINE"
                    data={systems.engine || { status: 'WAITING', reason: 'No Engine candidate currently.' }}
                    symbol={row.symbol}
                  />
                  <SystemCard
                    name="GEMINI"
                    data={systems.gemini || { status: 'WAITING', reason: 'No Gemini candidate currently.' }}
                    symbol={row.symbol}
                  />
                </div>
              </article>
            );
          })}
        </div>

        {!active.length && (
          <div className="rounded-2xl border border-dashed border-zinc-300 bg-white px-5 py-14 text-center">
            <Activity className="mx-auto text-zinc-300" size={28} />
            <p className="mt-3 text-sm font-bold text-zinc-700">
              {loading ? 'Scanning market conditions…' : `No ${activeTab.toLowerCase()} setups found`}
            </p>
            <p className="mt-1 text-[10px] text-zinc-400">
              No qualifying result is not a signal to force a trade.
            </p>
          </div>
        )}
        {error && <p className="mt-3 rounded-xl bg-rose-50 p-3 text-xs text-rose-700">{error}</p>}
      </div>
    </section>
  );
}
