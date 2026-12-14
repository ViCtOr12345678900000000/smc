import { Cpu, Bot, RefreshCw } from 'lucide-react';

const fmt = (v) => (v == null || !Number.isFinite(Number(v)) ? '—' : Number(v).toFixed(2));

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
