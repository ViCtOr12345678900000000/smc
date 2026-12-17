import { useEffect, useMemo, useRef, useState } from 'react';
import { RefreshCw, Search, Activity, Clock3, FlaskConical, BadgeCheck } from 'lucide-react';
import { fetchScanner, connectLivePrices } from '../lib/api';

const fmt = (v, d = 2) => (v == null || !Number.isFinite(Number(v)) ? '—' : Number(v).toFixed(d));
const dec = (s) => ({ BTCUSD: 0, EURUSD: 5, GBPUSD: 5, USDJPY: 3, ETHUSD: 2 }[s] ?? 2);
const statusOf = (data) => String(data?.validatedStatus || data?.status || 'WAITING').toUpperCase();

const SCANNER_THEME_VARS = {
  '--smc-grad-hero': 'linear-gradient(135deg, #0b101b 0%, #152238 55%, #1f2e48 100%)',
  '--smc-grad-surface': 'linear-gradient(180deg, rgba(255,255,255,0.98) 0%, rgba(248,247,244,0.95) 100%)',
  '--smc-grad-engine': 'linear-gradient(135deg, rgba(139,92,246,0.08) 0%, rgba(255,255,255,0.96) 100%)',
  '--smc-grad-gemini': 'linear-gradient(135deg, rgba(217,119,6,0.08) 0%, rgba(255,255,255,0.96) 100%)',
};


function AnalyticalReport({ report, engineZones = [] }) {
  if (!report) return null;
  const zones = Array.isArray(engineZones) ? engineZones : [];
  const confirmed = report.confirmation?.confirmed || [];
  const missing = report.confirmation?.missing || [];
  const rows = [
    ['1. Market Bias', report.marketBias || 'NEUTRAL'],
    ['2. Engine Locations', zones.length ? zones.map(z => `${z.type}: ${z.low ?? '—'}–${z.high ?? '—'} (${z.timeframe || z.tf || 'TF n/a'})`).join(' · ') : 'No eligible Engine locations returned'],
    ['3. Setup', report.setup || 'No qualified setup'],
    ['4. Confirmation', `Confirmed: ${confirmed.length ? confirmed.join('; ') : 'None'} | Missing: ${missing.length ? missing.join('; ') : 'None reported'}`],
    ['5. Price-action evidence', `Confirmed: ${confirmed.length ? confirmed.join('; ') : 'None'} · Missing: ${missing.length ? missing.join('; ') : 'None reported'}`],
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

function HybridCard({ data, symbol }) {
  const status = statusOf(data);
  const side = String(data?.side || data?.direction || data?.marketBias || 'NEUTRAL').toUpperCase();
  const mode = data?.authorityMode || (data?.geminiAvailable === false ? 'ENGINE_FALLBACK' : 'GEMINI');
  const isFallback = mode === 'ENGINE_FALLBACK';
  const score = data?.authorityScore ?? (isFallback ? data?.engineIntelligence?.score100 : data?.score100);
  const report = data?.analyticalReport;
  const scoring = data?.hybridDecision?.scoring || {};
  const zone = scoring.selectedLocation || data?.entryZone || data?.activeZone || null;
  const referenceZone = scoring.authoritativeLocation || scoring.referenceZone || null;
  const statusTone = status === 'CONFIRMED' ? 'bg-emerald-800 text-white' : status === 'TESTING' ? 'bg-amber-100 text-amber-900' : 'bg-zinc-100 text-zinc-700';
  const ownZones = data?.geminiReactionZones || data?.reactionZones?.filter?.(z => String(z.owner || z.source).toUpperCase() === 'GEMINI') || [];
  return (
    <div className="rounded-xl border border-emerald-200 bg-white p-3">
      <div className="flex items-center justify-between gap-2"><span className="text-[10px] font-extrabold uppercase tracking-wider text-emerald-800">{isFallback ? 'Engine Intelligence' : 'Gemini Trader Decision'}</span><span className={`rounded-full px-2 py-1 text-[9px] font-bold ${statusTone}`}>{status}</span></div>
      {isFallback && <p role="status" className="mt-2 rounded-md border border-rose-300 bg-rose-50 px-2 py-1 text-[9px] font-bold text-rose-800">GEMINI UNAVAILABLE — ENGINE FALLBACK ACTIVE{data?.geminiError ? ` · ${String(data.geminiError).slice(0,140)}` : ''}</p>}
      {!isFallback && data?.diagnosticMode && <p className="mt-2 rounded-md border border-amber-300 bg-amber-50 px-2 py-1 text-[9px] font-bold text-amber-900">DIAGNOSTIC TESTING ONLY · NOT EXECUTABLE</p>}
      <div className="mt-2 flex items-baseline justify-between"><b className={`text-sm font-mono ${side.includes('SELL') || side.includes('BEAR') ? 'text-rose-700' : side.includes('BUY') || side.includes('BULL') ? 'text-emerald-700' : 'text-zinc-500'}`}>{side}</b><b className="font-mono text-lg">{score == null ? '—' : `${score}/100`}</b></div>
      <div className="mt-1 flex items-center justify-between text-[9px] text-zinc-500"><span>{data?.authorityLabel || (isFallback ? 'ENGINE INTELLIGENCE FALLBACK' : 'GEMINI AUTONOMOUS TRADER')}</span><span>{data?.authorityScoreLabel || (isFallback ? 'Engine score' : 'Gemini setup quality')}</span></div>
      {!isFallback && <div className="mt-2 grid grid-cols-2 gap-2"><div className="rounded-lg bg-amber-50 p-2 text-[9px]"><b className="text-amber-900">GEMINI PA EVIDENCE</b><p className="mt-1 text-zinc-700">{data?.geminiConfirmationScore == null ? '—' : `${data.geminiConfirmationScore}/100`}</p></div><div className="rounded-lg bg-emerald-50 p-2 text-[9px]"><b className="text-emerald-900">GEMINI TRADER SCORE</b><p className="mt-1 text-zinc-700">{data?.geminiTraderScore == null ? '—' : `${data.geminiTraderScore}/100`} · {ownZones.length} own 4H zones</p></div></div>}
      {!isFallback && <div className="mt-2 rounded-lg bg-violet-50 p-2 text-[9px]"><b className="text-violet-900">HYBRID VALIDATION</b><p className="mt-1 text-zinc-700">{scoring.hybridValidation?.total == null ? 'Awaiting a directional proposal' : `${scoring.hybridValidation.total}/100`} · {scoring.hybridValidation?.grade || 'PENDING'}</p></div>}
      {isFallback && <div className="mt-2 rounded-lg bg-violet-50 p-2 text-[9px]"><b className="text-violet-900">ENGINE MARKET INTELLIGENCE</b><p className="mt-1 text-zinc-700">Regime, multi-timeframe structure, OB, BB, FVG and support/resistance are shown while Gemini is unavailable. This is not a Gemini-approved trade.</p></div>}
      <div className="mt-2 grid grid-cols-3 gap-2 text-[10px] font-mono tabular-nums"><div><p className="text-zinc-400 font-sans">Entry</p><b>{fmt(data?.entry, dec(symbol))}</b></div><div><p className="text-zinc-400 font-sans">SL</p><b>{fmt(data?.sl, dec(symbol))}</b></div><div><p className="text-zinc-400 font-sans">TP1</p><b>{fmt(data?.tp1, dec(symbol))}</b></div></div>
      {zone ? <p className="mt-2 text-[10px] text-zinc-600">Selected {zone.owner || zone.source || data?.locationOwner || (isFallback ? 'Engine' : 'Gemini')} location: <b>{zone.type || zone.name || 'Mapped zone'}</b> · {fmt(zone.low, dec(symbol))}–{fmt(zone.high, dec(symbol))} · {zone.timeframe || zone.tf || '4H'}</p> : referenceZone ? <p className="mt-2 text-[10px] text-zinc-600">Nearest reference (not yet trade-authorizing): <b>{referenceZone.type || referenceZone.name || 'Mapped zone'}</b> · {fmt(referenceZone.low, dec(symbol))}–{fmt(referenceZone.high, dec(symbol))} · {referenceZone.timeframe || referenceZone.tf || '4H'}</p> : <p className="mt-2 text-[10px] text-zinc-500">{isFallback ? 'No eligible Engine opportunity currently selected.' : 'No eligible location selected yet. Gemini may select its own validated 4H reaction zone or an Engine-provided structural location.'}</p>}
      <p className="mt-2 text-[10px] leading-relaxed text-zinc-600 line-clamp-3">{data?.aiExplanation || data?.reason || 'Gemini is assessing the chart and waiting for a valid trading opportunity.'}</p>
      {Array.isArray(data?.missingConditions) && data.missingConditions.length > 0 && <p className="mt-2 text-[9px] text-amber-800">Awaiting: {data.missingConditions.slice(0,3).join(' · ')}</p>}
      {data?.regime?.regime && <p className="mt-2 text-[9px] font-bold uppercase tracking-wide text-slate-500">Market regime: <span className="text-slate-800">{String(data.regime.regime).replaceAll('_',' ')}</span>{data.regime.confidence ? ` · ${data.regime.confidence} confidence` : ''}</p>}
      <div className="mt-2 grid grid-cols-2 gap-2 text-[9px]">
        <div className="rounded-lg bg-slate-50 p-2"><span className="font-bold uppercase text-slate-500">Scanner priority</span><p className="mt-0.5 font-mono text-sm font-black text-slate-800">{data?.scannerPriority?.score ?? '—'} <span className="text-[9px] font-sans font-semibold">{data?.scannerPriority?.classification || ''}</span></p></div>
        <div className={`rounded-lg p-2 ${data?.scannerDataHealth?.state === 'HEALTHY' ? 'bg-emerald-50' : 'bg-amber-50'}`}><span className="font-bold uppercase text-slate-500">Feed integrity</span><p className="mt-1 font-bold text-slate-800">{data?.scannerDataHealth?.state || 'NOT REPORTED'}</p></div>
      </div>
      {data?.crossInstrumentContext?.state === 'AVAILABLE' && <p className="mt-2 text-[9px] text-slate-500">Cross-market context: {data.crossInstrumentContext.peers.slice(0,2).map(p => `${p.symbol} ${p.correlation > 0 ? '+' : ''}${p.correlation}`).join(' · ') || 'No strong peer relationship'} <span className="text-slate-400">(context only)</span></p>}
      {!!data?.opportunityMap?.candidates?.length && <div className="mt-2 flex flex-wrap gap-1">{data.opportunityMap.candidates.filter(c => c.state !== 'NOT_PRESENT').slice(0,5).map(c => <span key={c.id} title={(c.evidence || []).join(' · ')} className={`rounded-md px-1.5 py-1 text-[8px] font-bold ${c.state === 'CONFIRMED' ? 'bg-blue-50 text-blue-800' : 'bg-amber-50 text-amber-800'}`}>{c.family.replaceAll('_',' ')} · {c.state}</span>)}</div>}
      <AnalyticalReport report={report} engineZones={[...(data?.engineIntelligence?.bullishReactionZones || []), ...(data?.engineIntelligence?.bearishReactionZones || []), ...(data?.engineIntelligence?.supportResistance || [])]} />
    </div>
  );
}

const tabs = [
  { id: 'CONFIRMED', label: 'Confirmed', icon: BadgeCheck, help: 'Gemini-approved setups that passed system risk safeguards.' },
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
        setRows((prev) => {
          const idx = prev.findIndex((r) => r.symbol === tick.symbol);
          const base = idx >= 0 ? prev[idx] : { symbol: tick.symbol };
          const nextRow = {
            ...base, ...tick, system:'HYBRID', signalOrigin:'HYBRID',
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
    sourceRows.forEach(row => {
      const symbol = String(row?.symbol || '').toUpperCase();
      if (!symbol || seen.has(symbol)) return;
      seen.add(symbol);
      const status = statusOf(row);
      const bucket = status === 'CONFIRMED' ? 'CONFIRMED' : status === 'TESTING' ? 'TESTING' : 'WAITING';
      result[bucket].push(row);
    });
    return result;
  };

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
              Engine supplies structural intelligence. Gemini independently analyses the chart and owns the trade decision; Engine fallback is clearly labelled during Gemini outages.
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
            <i className="h-1.5 w-1.5 rounded-full bg-emerald-400" /> Gemini trader · Engine intelligence fallback
          </span>
        </div>
      </header>

      {diagnostics && (
        <div className="grid grid-cols-2 gap-2 border-b border-[#EAE6DE] bg-white p-3 sm:grid-cols-4 font-mono tabular-nums">
          <div className="rounded-2xl bg-[#F6F5F2] p-3"><p className="text-[9px] font-sans font-bold uppercase text-zinc-400">Symbols scanned</p><b className="mt-1 block text-2xl text-zinc-900">{diagnostics.symbolsScanned}</b></div>
          <div className="rounded-2xl bg-emerald-50 p-3"><p className="text-[9px] font-sans font-bold uppercase text-emerald-700">Bullish candidates</p><b className="mt-1 block text-2xl text-emerald-800">{diagnostics.bullishCandidates}</b></div>
          <div className="rounded-2xl bg-rose-50 p-3"><p className="text-[9px] font-sans font-bold uppercase text-rose-700">Bearish candidates</p><b className="mt-1 block text-2xl text-rose-800">{diagnostics.bearishCandidates}</b></div>
          <div className="rounded-2xl bg-violet-50 p-3"><p className="text-[9px] font-sans font-bold uppercase text-violet-700">Gemini analyses</p><b className="mt-1 block text-2xl text-violet-800">{diagnostics.geminiSubmitted ?? 0}</b></div>
        </div>
      )}

      <div className="p-3 sm:p-5">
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
            Gemini autonomous trader · Engine intelligence fallback
          </span>
        </div>

        <div className="mt-3 grid grid-cols-1 gap-3 xl:grid-cols-2">
          {active.map((row) => {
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
                    <span className="font-mono text-sm font-black tracking-wide text-zinc-900">{row.symbol}</span>
                    <span className="ml-2 rounded-md bg-[#F2F0EA] px-2 py-1 font-mono text-[9px] font-bold text-zinc-600">
                      OPEN LIVE CHART ↗
                    </span>
                  </div>
                  <span className="flex flex-col items-end font-mono tabular-nums">
                    <small className="text-[8px] font-bold tracking-wider text-zinc-400">LIVE PRICE</small>
                    <b className="text-xs text-zinc-700">{fmt(row.price ?? row.livePrice ?? row.currentPrice, dec(row.symbol))}</b>
                  </span>
                </button>
                <div className="p-3">
                  <HybridCard data={row} symbol={row.symbol} />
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
