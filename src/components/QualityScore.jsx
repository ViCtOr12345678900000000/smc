import { Cpu, Bot, RefreshCw } from 'lucide-react';

const fmt = (v) => (v == null || !Number.isFinite(Number(v)) ? '—' : Number(v).toFixed(2));
const FACTORS = [['htfContext','HTF context'],['srLocation','S/R location'],['structure','Structure'],['liquidity','Liquidity'],['obFvg','OB / FVG'],['displacement','Displacement'],['candleConfirmation','Candle confirmation'],['ltfConfirmation','LTF confirmation'],['targetSpace','Target space'],['rrQuality','RR quality']];

const QUALITY_THEME_VARS = {
  '--smc-grad-engine': 'linear-gradient(135deg, rgba(139,92,246,0.09) 0%, rgba(255,255,255,0.96) 100%)',
  '--smc-grad-gemini': 'linear-gradient(135deg, rgba(217,119,6,0.09) 0%, rgba(255,255,255,0.96) 100%)',
  '--smc-grad-active': 'linear-gradient(135deg, rgba(201,162,39,0.12) 0%, rgba(255,255,255,0.98) 100%)',
};

function Panel({ title, data, engine, refreshing = false }) {
  const status = String(data?.validatedStatus || data?.status || 'WAITING').toUpperCase();
  const side = String(data?.side || data?.direction || 'NEUTRAL').toUpperCase();
  const score = data?.score20 ?? data?.score?.total;

  return (
    <div
      style={{ backgroundImage: engine ? 'var(--smc-grad-engine)' : 'var(--smc-grad-gemini)' }}
      className={`rounded-2xl border p-4 shadow-xs ${engine ? 'border-violet-200/90' : 'border-amber-200/90'}`}
    >
      <div className="flex items-center justify-between">
        <div
          className={`flex items-center gap-2 text-xs font-mono font-extrabold tracking-wider ${
            engine ? 'text-violet-800' : 'text-amber-900'
          }`}
        >
          {engine ? <Cpu size={15} /> : <Bot size={15} />} {title}
        </div>
        <span className="rounded-full bg-white/95 border border-black/5 px-2.5 py-1 text-[10px] font-mono font-bold">
          {status}
        </span>
      </div>
      <div className="mt-3 flex items-center justify-between">
        <span className="font-serif text-lg font-semibold tracking-tight text-[#12161F]">{side}</span>
        <span className="font-mono tabular-nums text-sm font-bold text-[#12161F]">
          {score == null ? '—' : `${score}/20`}
        </span>
      </div>
      <div className="mt-3 grid grid-cols-3 gap-2 text-[11px] font-mono tabular-nums">
        <div>
          <p className="text-zinc-400 font-sans">Entry</p>
          <b>{fmt(data?.entry)}</b>
        </div>
        <div>
          <p className="text-zinc-400 font-sans">SL</p>
          <b>{fmt(data?.sl)}</b>
        </div>
        <div>
          <p className="text-zinc-400 font-sans">TP1</p>
          <b>{fmt(data?.tp1)}</b>
        </div>
      </div>
      {engine && data?.engineAnalysisStatus && <p className="mt-2 text-[10px] font-mono font-bold text-emerald-700">
        {data.engineAnalysisStatus === 'ANALYZED' ? `ENGINE SCAN COMPLETED · ${data.engineAnalysisTimeframe || '1H + 4H'}` : 'ENGINE SCAN UNAVAILABLE'}
      </p>}
      <p className="mt-3 text-[11px] leading-relaxed text-zinc-600">
        {!engine && refreshing ? 'Please wait — refreshing Gemini analysis…' : (data?.reason || data?.aiExplanation || 'No qualifying setup at this time.')}
      </p>
      {engine && Number(score) === 0 && <p className="mt-2 text-[10px] leading-relaxed text-zinc-500">0/20 means no directional confluence qualified on this scan; it does not mean the Engine scanner is switched off.</p>}
      {Object.keys(data?.scoreBreakdown || data?.score?.breakdown || {}).length > 0 && <div className="mt-3 border-t border-black/10 pt-2">
        <p className="mb-2 text-[10px] font-bold uppercase tracking-wide text-zinc-500">20-point confirmation factors</p>
        <div className="grid grid-cols-2 gap-x-3 gap-y-1.5">
          {FACTORS.map(([key, label]) => {
            const value = (data?.scoreBreakdown || data?.score?.breakdown || {})[key];
            return <div key={key} className="flex items-center justify-between gap-2 text-[10px]">
              <span className="text-zinc-600">{label}</span><b className="font-mono text-zinc-800">{value == null ? '—' : `${value}/2`}</b>
            </div>;
          })}
        </div>
      </div>}
      {Array.isArray(data?.confirmationDiagnostics?.checks) && <div className="mt-3 border-t border-black/10 pt-2">
        <p className="mb-2 text-[10px] font-bold uppercase tracking-wide text-zinc-500">Entry confirmation gates</p>
        <div className="space-y-1.5">{data.confirmationDiagnostics.checks.map((check, index) => <div key={`${check.name}-${index}`} className="flex items-start gap-2 text-[10px] leading-relaxed">
          <span className={check.state === 'UNAVAILABLE' ? 'font-bold text-zinc-500' : check.passed ? 'font-bold text-emerald-700' : 'font-bold text-rose-700'}>{check.state === 'UNAVAILABLE' ? 'N/A' : check.passed ? 'PASS' : 'WAIT'}</span>
          <span className="min-w-0"><b className="text-zinc-700">{check.name}:</b> <span className="text-zinc-500">{check.detail}</span></span>
        </div>)}</div>
      </div>}
      {(data?.missingConditions?.length > 0 || data?.structuralFailures?.length > 0) && <div className="mt-3 rounded-lg border border-rose-200 bg-rose-50/70 p-2">
        <p className="mb-1 text-[10px] font-bold uppercase tracking-wide text-rose-700">Why confirmation is waiting</p>
        <ul className="list-disc space-y-0.5 pl-4 text-[10px] leading-relaxed text-rose-800">
          {[...(data?.missingConditions || []), ...(data?.structuralFailures || [])].filter((item, index, all) => all.indexOf(item) === index).slice(0, 8).map((item, index) => <li key={index}>{typeof item === 'string' ? item : item?.reason || JSON.stringify(item)}</li>)}
        </ul>
      </div>}
      <div className="mt-2.5 border-t border-black/10 pt-2 text-[10px] text-zinc-500">
        <b>Active location:</b> {data?.activeZone?.name || data?.activeZone?.type || 'None'} ·{' '}
        {data?.activeZone?.status || data?.reactionEvent?.status || 'WAITING'}
        {data?.reactionConfirmed ? ' · rejection/retest confirmed' : ''}
      </div>
    </div>
  );
}

export default function QualityScore({ result, onRefresh, refreshing = false, refreshError = '' }) {
  const systems = result?.systems || {
    engine: result?.engineSignal,
    gemini: result?.signalOrigin === 'GEMINI' ? result : null,
  };
  return (
    <section
      style={QUALITY_THEME_VARS}
      className="smc-quality-module smc-quality-score smc-component-quality space-y-3 font-sans antialiased"
    >
      <div className="flex items-center justify-between gap-3">
        <h3 className="font-serif font-semibold tracking-tight text-[16px] text-[#12161F]">Independent analysis results</h3>
        <button type="button" onClick={onRefresh} disabled={!onRefresh || refreshing} aria-live="polite" className="inline-flex shrink-0 items-center gap-2 rounded-lg border border-amber-300 bg-white px-3 py-2 text-[11px] font-bold text-amber-800 shadow-sm disabled:cursor-not-allowed disabled:opacity-60">
          <RefreshCw size={13} className={refreshing ? 'animate-spin' : ''} />
          {refreshing ? 'Please wait…' : 'Refresh analysis'}
        </button>
      </div>
      {refreshError && !refreshing && <p role="status" className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-[11px] leading-relaxed text-rose-700">{refreshError}</p>}
      <div className="grid md:grid-cols-2 gap-3.5">
        <Panel title="SMC ENGINE" data={systems.engine} engine />
        <Panel title="GEMINI" data={systems.gemini} refreshing={refreshing} />
      </div>
    </section>
  );
}

export function QualityScoreList({ items = [], selected, onSelect }) {
  return (
    <div style={QUALITY_THEME_VARS} className="smc-quality-list smc-quality-score-list space-y-2 font-sans antialiased">
      {items.map((row) => {
        const systems = row.systems || {
          engine: row.engineSignal,
          gemini: row.signalOrigin === 'GEMINI' ? row : null,
        };
        const isSelected = selected === row.symbol;
        return (
          <button
            type="button"
            key={row.symbol}
            onClick={() => onSelect?.(row.symbol)}
            style={isSelected ? { backgroundImage: 'var(--smc-grad-active)' } : undefined}
            className={`w-full rounded-xl border p-3 text-left transition ${
              isSelected ? 'border-[#C9A227] shadow-xs' : 'border-[#EEE8DC] bg-white hover:border-[#DFD6C5]'
            }`}
          >
            <div className="mb-2 flex justify-between items-center">
              <b className="font-mono text-[13px] text-[#12161F]">{row.symbol}</b>
              <span className="text-xs font-mono tabular-nums text-zinc-500">
                {fmt(row.price || row.currentPrice)}
              </span>
            </div>
            <div className="grid grid-cols-2 gap-2 font-mono tabular-nums">
              <div className="text-[10px]">
                <b className="text-violet-700">ENGINE</b>
                <div>
                  {systems.engine?.validatedStatus || systems.engine?.status || 'WAITING'} ·{' '}
                  {systems.engine?.score20 ?? '—'}/20
                </div>
              </div>
              <div className="text-[10px]">
                <b className="text-amber-800">GEMINI</b>
                <div>
                  {systems.gemini?.validatedStatus || systems.gemini?.status || 'WAITING'} ·{' '}
                  {systems.gemini?.score20 ?? '—'}/20
                </div>
              </div>
            </div>
          </button>
        );
      })}
    </div>
  );
}
