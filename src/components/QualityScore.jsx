export default function QualityScore({ q, score20, scoreBreakdown, smcEvidence, priceActionEvidence }) {
  // INTEGRATED: Gemini-first. score20 + scoreBreakdown are the decider.
  // q = old engine breakdown, fallback only for very old cached data.
  const breakdown = scoreBreakdown || null;
  const hasGeminiScore = score20 != null || !!breakdown;

  const items = breakdown
    ? [['HTF context', breakdown.htfContext], ['S/R location', breakdown.srLocation], ['Market structure', breakdown.structure], ['Liquidity positioning', breakdown.liquidity], ['OB / Breaker / FVG', breakdown.obFvg], ['Displacement', breakdown.displacement], ['Candle confirmation', breakdown.candleConfirmation], ['LTF confirmation', breakdown.ltfConfirmation], ['Target space', breakdown.targetSpace], ['RR quality', breakdown.rrQuality]]
    : [['Location quality', q?.location], ['Rejection', q?.rejection], ['Displacement', q?.displacement], ['Liquidity confirmation', q?.liquidity], ['Lower-TF control', q?.ltf], ['Higher-TF alignment', q?.htf], ['Room to target', q?.room], ['SR Confluence', q?.sr]];

  // INTEGRATED FIX: was max = breakdown ? 20 : 16 — so score20 without breakdown showed /16.
  // Now: any Gemini score = /20.
  const max = hasGeminiScore ? 20 : 16;
  const breakdownSum = breakdown ? items.reduce((a, [, v]) => a + (Number(v) || 0), 0) : null;
  const total = score20 ?? breakdownSum ?? q?.total ?? items.reduce((a, [, v]) => a + (v || 0), 0);

  // INTEGRATED: 20-pt labels from prompt: 0-7 Weak, 8-11 Developing, 12-14 Moderate, 15-17 Strong, 18-20 Exceptional
  const label = max === 20
    ? total >= 18 ? 'Exceptional' : total >= 15 ? 'Strong' : total >= 12 ? 'Moderate — needs more evidence' : total >= 8 ? 'Developing / Wait' : 'Weak / Avoid'
    : total >= 15 ? 'High-quality setup' : total >= 13 ? 'Valid setup' : total >= 11 ? 'Developing' : total >= 7 ? 'Not ready' : 'Avoid';
  const isGood = max === 20 ? total >= 15 : total >= 13;

  // INTEGRATED FIX: was if (!q && !breakdown) return null — hid the card when engine q was missing but Gemini score existed.
  if (!q && !breakdown && score20 == null) return null;

  return (
    <div className="card p-5">
      <div className="flex items-end justify-between">
        <div><p className="text-[11px] uppercase tracking-wider text-zinc-400 font-semibold">Setup Quality Score — Gemini</p><p className="text-[11px] text-zinc-500 mt-1">{hasGeminiScore ? 'Gemini decider score, not engine. Not a probability of winning.' : 'Engine fallback — Gemini score missing.'}</p></div>
        <div className="text-right"><span className="text-[32px] font-bold leading-none tracking-tight">{total}</span><span className="text-zinc-400"> / {max}</span><p className={`text-[12px] font-semibold ${isGood ? 'text-zinc-900' : 'text-zinc-500'}`}>{label}</p></div>
      </div>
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

      {/* INTEGRATED v2 — NEW PROMPT: SMC (WHERE) + Price Action (WHAT) evidence */}
      {(smcEvidence?.length > 0 || priceActionEvidence?.length > 0) && (
        <div className="grid md:grid-cols-2 gap-3 mt-5">
          {smcEvidence?.length > 0 && (
            <div className="bg-zinc-50 border border-zinc-200 rounded-lg p-3">
              <div className="text-[12px] font-semibold text-violet-700 mb-2">🏛 SMC Evidence — WHERE</div>
              <ul className="text-[12px] text-zinc-700 space-y-1">
                {smcEvidence.map((e, i) => <li key={i}>• {e}</li>)}
              </ul>
            </div>
          )}
          {priceActionEvidence?.length > 0 && (
            <div className="bg-zinc-50 border border-zinc-200 rounded-lg p-3">
              <div className="text-[12px] font-semibold text-emerald-700 mb-2">🕯 Price Action — WHAT</div>
              <ul className="text-[12px] text-zinc-700 space-y-1">
                {priceActionEvidence.map((e, i) => <li key={i}>• {e}</li>)}
              </ul>
            </div>
          )}
        </div>
      )}
    </div>
  );
}