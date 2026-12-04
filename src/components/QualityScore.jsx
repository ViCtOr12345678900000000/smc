// QualityScore.jsx — INTEGRATED: One Gemini object = Score + Alert + Grade + 4H Bias + 1H Structure + Liquidity + Active Zone + Entry Model
// Usage selected: <QualityScore result={data} />
// Usage list: <QualityScoreList items={scannerList} selected={symbol} onSelect={setSymbol} />

export function deriveFromGemini(result = {}) {
  const ai = result.ai || result.gemini || result;
  const smc = ai.geminiSMC || ai.smc || result.geminiSMC || {};
  const mtf = ai.geminiMTF || ai.mtf || result.geminiMTF || result.mtf || {};

  const tf4H = mtf['4H'] || mtf['4h'] || {};
  const tf1H = mtf['1H'] || mtf['1h'] || {};

  return {
    // SCORE — the decider
    score20: ai.score20 ?? result.score20 ?? null,
    scoreBreakdown: ai.scoreBreakdown ?? result.scoreBreakdown ?? null,
    grade: ai.grade ?? result.grade ?? 'C',
    // ALERT
    alertStatus: ai.validatedStatus ?? result.validatedStatus ?? result.status ?? 'WAITING',
    alertType: ai.alertType ?? result.alertType ?? 'NO ALERT',
    alertReason: ai.alertReason ?? ai.finalDecision ?? result.alertReason ?? result.aiExplanation ?? '',
    // CONTEXT — all from same Gemini payload
    bias4H: tf4H.direction || ai.bias4H || result.bias4H || result.htfBias || result.setupDirection || 'Neutral',
    structure1H: tf1H.structure || smc.structure?.type || result.structure?.type || tf1H.direction || '—',
    structure1HDetail: tf1H,
    liquidity: smc.liquidity || ai.liquidity || result.liquidity || null,
    liquidityLabel: smc.liquidity?.swept || smc.liquidity?.label || ai.liquidity?.swept || (smc.liquidity?.liquiditySwept ? 'Swept' : 'No Sweep'),
    activeZone: ai.activeZone ?? result.activeZone ?? smc.activeZone ?? null,
    entryModel: ai.entryModel ?? result.entryModel ?? smc.entryModel ?? null,
    smcEvidence: ai.smcEvidence ?? result.smcEvidence ?? [],
    priceActionEvidence: ai.priceActionEvidence ?? result.priceActionEvidence ?? [],
    finalDecision: ai.finalDecision ?? result.finalDecision ?? result.aiExplanation ?? '',
  };
}

export default function QualityScore({ result, q, score20: score20Prop, scoreBreakdown: breakdownProp, smcEvidence: smcEvProp, priceActionEvidence: paEvProp }) {
  const d = deriveFromGemini(result || {});
  // INTEGRATED: Gemini-first. result = single source. Old props = fallback only.
  const breakdown = d.scoreBreakdown || breakdownProp || null;
  const score20 = d.score20 ?? score20Prop ?? null;
  const hasGeminiScore = score20 != null || !!breakdown;

  const items = breakdown
    ? [['HTF context', breakdown.htfContext], ['S/R location', breakdown.srLocation], ['Market structure', breakdown.structure], ['Liquidity positioning', breakdown.liquidity], ['OB / Breaker / FVG', breakdown.obFvg], ['Displacement', breakdown.displacement], ['Candle confirmation', breakdown.candleConfirmation], ['LTF confirmation', breakdown.ltfConfirmation], ['Target space', breakdown.targetSpace], ['RR quality', breakdown.rrQuality]]
    : [['Location quality', q?.location], ['Rejection', q?.rejection], ['Displacement', q?.displacement], ['Liquidity confirmation', q?.liquidity], ['Lower-TF control', q?.ltf], ['Higher-TF alignment', q?.htf], ['Room to target', q?.room], ['SR Confluence', q?.sr]];

  const max = hasGeminiScore ? 20 : 16;
  const breakdownSum = breakdown ? items.reduce((a, [, v]) => a + (Number(v) || 0), 0) : null;
  const total = score20 ?? breakdownSum ?? q?.total ?? items.reduce((a, [, v]) => a + (v || 0), 0);

  const label = max === 20
    ? total >= 18 ? 'Exceptional' : total >= 15 ? 'Strong' : total >= 12 ? 'Moderate — needs more evidence' : total >= 8 ? 'Developing / Wait' : 'Weak / Avoid'
    : total >= 15 ? 'High-quality setup' : total >= 13 ? 'Valid setup' : total >= 11 ? 'Developing' : total >= 7 ? 'Not ready' : 'Avoid';
  const isGood = max === 20 ? total >= 15 : total >= 13;

  if (!result && !q && !breakdown && score20 == null) return null;

  const smcEvidence = d.smcEvidence?.length ? d.smcEvidence : smcEvProp;
  const priceActionEvidence = d.priceActionEvidence?.length ? d.priceActionEvidence : paEvProp;
  const zone = d.activeZone;
  const zoneLabel = zone ? `${zone.type || zone.name || 'Zone'} ${zone.low != null ? `${zone.low} - ${zone.high}` : zone.price ?? ''}` : 'No active zone';

  return (
    <div className="card p-5">
      {/* HEADER: Score */}
      <div className="flex items-end justify-between">
        <div><p className="text-[11px] uppercase tracking-wider text-zinc-400 font-semibold">Setup Quality Score — Gemini</p><p className="text-[11px] text-zinc-500 mt-1">{hasGeminiScore ? 'Gemini decider score, not engine. Not a probability of winning.' : 'Engine fallback — Gemini score missing.'}</p></div>
        <div className="text-right"><span className="text-[32px] font-bold leading-none tracking-tight">{total}</span><span className="text-zinc-400"> / {max}</span><p className={`text-[12px] font-semibold ${isGood ? 'text-zinc-900' : 'text-zinc-500'}`}>{label}</p></div>
      </div>

      {/* INTEGRATED: Same Gemini object generates all header cards — Alert / Grade / 4H Bias / 1H Structure / Liquidity / Active Zone / Entry Model */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-2 mt-4">
        <Info label="Alert Status" value={d.alertStatus} sub={d.alertType} />
        <Info label="Grade" value={d.grade} sub={`${total}/${max} ${label}`} />
        <Info label="4H Bias" value={d.bias4H} sub={d.structure1HDetail?.trend || ''} />
        <Info label="1H Structure" value={d.structure1H} sub={d.finalDecision ? '' : ''} />
        <Info label="Liquidity" value={d.liquidityLabel} sub={d.liquidity?.sweepReversal?.isReversal ? 'Sweep + Reversal' : d.liquidity?.liquiditySwept ? 'Swept' : 'No sweep'} />
        <Info label="Active Zone" value={zone ? (zone.type || 'Zone') : '—'} sub={zoneLabel} />
        <Info label="Entry Model" value={d.entryModel || '—'} sub={d.alertReason} />
        <Info label="Score" value={`${total}/${max}`} sub={label} />
      </div>

      {/* BREAKDOWN BARS — unchanged */}
      {breakdown ? (
        <div className="mt-5 space-y-3">{items.map(([l, v]) => (
          <div key={l} className="flex items-center gap-3"><span className="w-[160px] text-[12px] text-zinc-500">{l}</span><div className="flex-1 h-1.5 bg-zinc-100 rounded-full overflow-hidden"><div className="h-full bg-black" style={{ width: `${(v || 0) / 2 * 100}%` }} /></div><span className="text-[12px] text-zinc-900 font-medium w-6 text-right tabular">{v || 0}/2</span></div>
        ))}</div>
      ) : (
        <div className="mt-5 space-y-3">
          <p className="text-[12px] text-zinc-500">Gemini score {total}/{max} — breakdown not returned this cycle. {hasGeminiScore ? 'Decision still from Gemini.' : 'Waiting for Gemini.'}</p>
          {items.map(([l, v]) => (
            <div key={l} className="flex items-center gap-3"><span className="w-[160px] text-[12px] text-zinc-500">{l}</span><div className="flex-1 h-1.5 bg-zinc-100 rounded-full overflow-hidden"><div className="h-full bg-black" style={{ width: `${(v || 0) / 2 * 100}%` }} /></div><span className="text-[12px] text-zinc-900 font-medium w-6 text-right tabular">{v || 0}/2</span></div>
          ))}
        </div>
      )}

      {/* SMC + Price Action evidence */}
      {(smcEvidence?.length > 0 || priceActionEvidence?.length > 0) && (
        <div className="grid md:grid-cols-2 gap-3 mt-5">
          {smcEvidence?.length > 0 && (
            <div className="bg-zinc-50 border border-zinc-200 rounded-lg p-3">
              <div className="text-[12px] font-semibold text-violet-700 mb-2">🏛 SMC Evidence — WHERE</div>
              <ul className="text-[12px] text-zinc-700 space-y-1">{smcEvidence.map((e, i) => <li key={i}>• {e}</li>)}</ul>
            </div>
          )}
          {priceActionEvidence?.length > 0 && (
            <div className="bg-zinc-50 border border-zinc-200 rounded-lg p-3">
              <div className="text-[12px] font-semibold text-emerald-700 mb-2">🕯 Price Action — WHAT</div>
              <ul className="text-[12px] text-zinc-700 space-y-1">{priceActionEvidence.map((e, i) => <li key={i}>• {e}</li>)}</ul>
            </div>
          )}
        </div>
      )}

      {d.finalDecision && <p className="text-[12px] text-zinc-600 mt-4 italic">{d.finalDecision}</p>}
    </div>
  );
}

function Info({ label, value, sub }) {
  return (
    <div className="bg-zinc-50 border border-zinc-200 rounded-lg p-2.5">
      <p className="text-[10px] uppercase tracking-wider text-zinc-400 font-semibold">{label}</p>
      <p className="text-[13px] font-semibold text-zinc-900 truncate">{value}</p>
      {sub ? <p className="text-[11px] text-zinc-500 truncate" title={sub}>{sub}</p> : null}
    </div>
  );
}

// LISTED MODE: All other instruments rendered in same component, same Gemini source
export function QualityScoreList({ items = [], selected, onSelect }) {
  if (!items?.length) return null;
  return (
    <div className="card p-5 mt-4">
      <p className="text-[11px] uppercase tracking-wider text-zinc-400 font-semibold">All Instruments — Gemini Score</p>
      <p className="text-[11px] text-zinc-500 mt-1">Same Gemini decider. Click a row to load its full breakdown above.</p>
      <div className="mt-4 space-y-2">
        {items.map((it) => {
          const d = deriveFromGemini(it);
          const total = d.score20 ?? 0;
          const isSel = it.symbol === selected;
          return (
            <button key={it.symbol} onClick={() => onSelect?.(it.symbol)} className={`w-full text-left flex items-center gap-3 p-3 rounded-lg border ${isSel ? 'border-black bg-zinc-50' : 'border-zinc-200 hover:bg-zinc-50'}`}>
              <span className="w-[80px] text-[13px] font-semibold">{it.symbol}</span>
              <span className={`w-[90px] text-[11px] font-semibold ${d.alertStatus === 'CONFIRMED' ? 'text-emerald-700' : d.alertStatus === 'TESTING' ? 'text-amber-700' : 'text-zinc-500'}`}>{d.alertStatus}</span>
              <span className="w-[50px] text-[12px] font-bold">{total}/20</span>
              <div className="flex-1 h-1.5 bg-zinc-100 rounded-full overflow-hidden"><div className="h-full bg-black" style={{ width: `${total / 20 * 100}%` }} /></div>
              <span className="w-[30px] text-[12px] font-semibold text-right">{d.grade}</span>
              <span className="hidden md:block w-[90px] text-[11px] text-zinc-500 truncate">4H: {d.bias4H}</span>
              <span className="hidden md:block w-[90px] text-[11px] text-zinc-500 truncate">1H: {d.structure1H}</span>
              <span className="hidden md:block w-[90px] text-[11px] text-zinc-500 truncate">{d.liquidityLabel}</span>
              <span className="hidden lg:block w-[110px] text-[11px] text-zinc-500 truncate">{d.activeZone ? d.activeZone.type : 'No zone'}</span>
              <span className="hidden lg:block w-[110px] text-[11px] text-zinc-500 truncate">{d.entryModel || '—'}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
