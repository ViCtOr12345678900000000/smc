import { RefreshCw, CheckCircle2, Circle, Clock3 } from 'lucide-react';

const fmt = value => value == null || !Number.isFinite(Number(value)) ? '—' : Number(value).toFixed(2);
const list = value => Array.isArray(value) ? value.filter(Boolean) : [];
const label = value => String(value || '').replaceAll('_', ' ').replace(/([a-z])([A-Z])/g, '$1 $2');
const asText = value => typeof value === 'string' ? value : value?.reason || value?.description || value?.label || (value ? JSON.stringify(value) : '');

const EVIDENCE = [
  ['rejection', 'Directional rejection', 25],
  ['engulfing', 'Optional engulfing pattern', 15],
  ['displacement', 'Confirmed displacement', 25],
  ['retest', 'Confirmed retest', 15],
  ['structureShift', 'BOS / CHoCH structure shift', 20],
];

function EvidenceRow({ name, weight, active }) {
  return <div className="flex items-center justify-between gap-2 py-1.5 text-[11px]">
    <span className="flex items-center gap-2">{active ? <CheckCircle2 size={14} className="text-emerald-600"/> : <Circle size={14} className="text-zinc-300"/>}{name}</span>
    <span className={`font-mono font-bold ${active ? 'text-emerald-700' : 'text-zinc-400'}`}>{active ? `+${weight}` : '0'} / {weight}</span>
  </div>;
}

export default function QualityScore({ result, onRefresh, refreshing = false, refreshError = '' }) {
  const hybrid = result?.hybridDecision || {};
  const scoring = hybrid.scoring || result?.hybridScoring || {};
  const geminiScore = scoring.geminiConfirmation?.total ?? result?.geminiConfirmationScore;
  const hybridValidationScore = scoring.hybridValidation?.total ?? result?.hybridValidationScore ?? null;
  const isFallback = result?.authorityMode === 'ENGINE_FALLBACK' || result?.geminiAvailable === false;
  const authorityScore = result?.authorityScore ?? (isFallback ? result?.score100 : result?.score100) ?? null;
  const status = String(result?.validatedStatus || result?.status || 'WAITING').toUpperCase();
  const geminiStatus = String(result?.geminiConfirmationStatus || result?.geminiStatus || result?.gemini?.validatedStatus || 'NOT REPORTED').toUpperCase();
  const side = String(result?.side || result?.direction || 'NEUTRAL').toUpperCase();
  const zone = scoring.selectedLocation || result?.entryZone || result?.activeZone || scoring.authoritativeLocation || scoring.referenceZone || null;
  const technicalIssues = list(hybrid.technicalValidation?.issues);
  const geminiMissing = list(result?.geminiConfirmationReport?.missing || result?.geminiConfirmationReport?.missingConditions || result?.gemini?.missingConditions || result?.missingConditions);
  const structuralFailures = list(result?.geminiStructuralFailures || result?.structuralFailures);
  const paScore = scoring.geminiConfirmation || {};
  const flags = paScore.flags || {};
  const independentEvidence = list(result?.geminiIndependentEvidence || result?.independentEvidence);
  const priceActionEvidence = list(result?.geminiPriceActionEvidence || result?.priceActionEvidence);
  const smcEvidence = list(result?.geminiSMCEvidence || result?.smcEvidence);
  const mtf = result?.geminiMultiTimeframePriceAction || result?.multiTimeframePriceAction || {};
  const mtfRows = list(mtf.timeframes);
  const directional = result?.geminiDirectionalAudit || result?.directionalAudit || {};
  const buyAudit = directional.buyAssessment || {};
  const sellAudit = directional.sellAssessment || {};
  const evidenceCount = paScore.evidenceCount ?? EVIDENCE.filter(([key]) => flags[key]).length;
  const evidencePct = geminiScore == null ? null : Number(geminiScore);
  const confirmTf = result?.confirmationTf || result?.geminiConfirmationReport?.timeframe || mtfRows.find(x => x.role === 'PRIMARY_CONFIRMATION')?.timeframe || '—';
  const candleRows = mtfRows.filter(x => x.candleTime || x.evidence?.length || x.patterns?.length);
  const selectedEngineOpportunityId = scoring.selectedOpportunityId || result?.selectedEngineOpportunityId || result?.gemini?.selectedEngineOpportunityId;
  const opportunityCandidates = list(result?.engineIntelligence?.opportunityMap?.candidates);
  const decisionChecks = [
    { name: 'Gemini returned CONFIRMED', passed: !isFallback && geminiStatus === 'CONFIRMED' },
    { name: 'At least two distinct evidence points', passed: evidenceCount >= 2 },
    { name: 'A Gemini 4H reaction zone or Engine structural location was selected', passed: !!(scoring.selectedLocation || result?.selectedLocationId || result?.selectedEngineZoneId || result?.selectedGeminiZoneId || selectedEngineOpportunityId || result?.entryZone) },
    { name: 'System risk safeguards passed', passed: hybrid.riskApproval?.approved === true },
  ];
  const fmtCandleTime = value => {
    if (!value) return 'Timestamp not supplied';
    const n = Number(value);
    const date = new Date(Number.isFinite(n) ? (n > 1e11 ? n : n * 1000) : value);
    return Number.isNaN(date.getTime()) ? String(value) : date.toLocaleString();
  };

  return (
    <section className="rounded-2xl border border-emerald-200 bg-white p-4 shadow-sm space-y-4">
      <div className="flex items-center justify-between gap-3">
        <div><p className="text-[10px] font-extrabold uppercase tracking-[0.18em] text-emerald-700">{isFallback ? 'Engine Intelligence Fallback' : 'Gemini Autonomous Trader'}</p><h3 className="font-serif font-semibold text-[16px] mt-1">Engine intelligence · Gemini trade authority</h3></div>
        <button type="button" onClick={onRefresh} disabled={!onRefresh || refreshing} aria-live="polite" className="inline-flex shrink-0 items-center gap-2 rounded-lg border border-amber-300 bg-white px-3 py-2 text-[11px] font-bold text-amber-800 disabled:cursor-not-allowed disabled:opacity-60"><RefreshCw size={13} className={refreshing ? 'animate-spin' : ''}/>{refreshing ? 'Refreshing…' : 'Refresh analysis'}</button>
      </div>
      {isFallback && <p role="status" className="rounded-lg border border-rose-300 bg-rose-50 px-3 py-2 text-[10px] font-bold text-rose-800">{result?.authorityNotification || 'GEMINI UNAVAILABLE — ENGINE FALLBACK ACTIVE'}{result?.geminiError ? ` · ${result.geminiError}` : ''}</p>}
      {result?.diagnosticMode && <p className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-[10px] font-bold text-amber-900">DIAGNOSTIC MODE · 50% softer discretionary filters · TESTING ONLY · no executable trade authorization</p>}
      {refreshError && !refreshing && <p role="status" className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-[11px] text-rose-700">{refreshError}</p>}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[#FBF9F6] border border-[#EDE6D6] p-3"><div><p className="text-[10px] uppercase font-bold text-zinc-400">{isFallback ? 'Engine fallback decision' : 'Gemini final trading decision'}</p><p className="text-xl font-extrabold mt-1">{side} · {status}</p></div><div className="text-right"><p className="text-[10px] uppercase font-bold text-zinc-400">{isFallback ? 'Engine intelligence score' : 'Gemini setup-quality score'}</p><p className="text-2xl font-extrabold tabular">{authorityScore == null ? '—/100' : `${authorityScore}/100`}</p></div></div>
      {!isFallback && <div className="grid grid-cols-2 gap-2">
        <div className="rounded-xl border border-amber-200 bg-amber-50/60 p-3"><p className="text-[9px] uppercase tracking-wide font-extrabold text-amber-800">Gemini completed-candle PA</p><p className="text-xl font-extrabold mt-1">{geminiScore ?? '—'}<span className="text-[10px]">/100</span></p><p className="text-[9px] text-zinc-500 mt-1">Evidence score · not win probability</p></div>
        <div className="rounded-xl border border-violet-200 bg-violet-50/60 p-3"><p className="text-[9px] uppercase tracking-wide font-extrabold text-violet-800">Gemini 4H reaction zones</p><p className="text-xl font-extrabold mt-1">{list(result?.geminiReactionZones).length}<span className="text-[10px]"> mapped</span></p><p className="text-[9px] text-zinc-500 mt-1">Engine OB/BB/FVG/S/R remain supporting inputs</p></div>
      </div>}
      {!isFallback && <div className="rounded-xl border border-violet-200 bg-violet-50/50 p-3"><p className="text-[10px] uppercase font-extrabold text-violet-800">Hybrid validation</p><p className="text-xl font-extrabold mt-1">{hybridValidationScore == null ? '—/100' : `${hybridValidationScore}/100`}</p><p className="text-[9px] text-zinc-600 mt-1">{scoring.hybridValidation?.grade || 'Awaiting a directional proposal'} · Validation checks, not a weighted trade score.</p></div>}
      <div className="rounded-xl border border-[#EDE6D6] p-3">
        <div className="flex items-center justify-between gap-2"><p className="text-[10px] uppercase font-extrabold tracking-wide text-zinc-500">Selected trading location</p><span className="text-[9px] font-bold text-emerald-700">{zone?.owner || zone?.source || result?.locationOwner || (isFallback ? 'ENGINE' : 'GEMINI / ENGINE')}</span></div>
        {zone ? <div className="mt-2 text-[12px]"><b>{label(zone.type || zone.name || 'Mapped location')}</b> · {fmt(zone.low)} – {fmt(zone.high)} · {zone.timeframe || zone.tf || '4H'}<p className="text-[10px] text-zinc-500 mt-1">ID: {zone.id || result?.selectedLocationId || scoring.selectedZoneId || '—'} · {label(zone.status || zone.lifecycle || 'MAPPED')}</p><p className="text-[10px] text-zinc-500 mt-1">Origin: {zone.originCandleTime ? fmtCandleTime(zone.originCandleTime) : (zone.originIndex != null ? `4H candle #${zone.originIndex}` : '—')} · Freshness: {zone.freshness || '—'}</p></div> : <p className="text-[11px] text-zinc-500 mt-2">No trade-authorizing location selected yet. Gemini can use its own validated 4H reaction zones or Engine-mapped S/R, OB, breaker and FVG locations.</p>}
      </div>

      <div className="rounded-xl border border-violet-200 bg-violet-50/40 p-3 space-y-2">
        <div className="flex items-center justify-between gap-2"><h4 className="text-[11px] font-extrabold uppercase tracking-wide text-violet-900">Engine opportunity scanner</h4><span className="text-[9px] font-bold text-violet-700">SIX SETUP FAMILIES</span></div>
        {opportunityCandidates.length ? <div className="grid sm:grid-cols-2 gap-2">{opportunityCandidates.map((candidate,i) => {
          const state = String(candidate.state || 'NOT_PRESENT').toUpperCase();
          const active = ['CONFIRMED','WATCHING'].includes(state);
          const band = candidate.location;
          return <div key={candidate.id || `${candidate.family}-${i}`} className="rounded-lg border border-violet-100 bg-white/80 p-2 text-[10px]">
            <div className="flex items-center justify-between gap-2"><b>{label(candidate.family || candidate.model)}</b><span className={`rounded-full px-2 py-0.5 text-[9px] font-bold ${state === 'CONFIRMED' ? 'bg-emerald-100 text-emerald-800' : state === 'WATCHING' ? 'bg-amber-100 text-amber-800' : 'bg-zinc-100 text-zinc-500'}`}>{label(state)}</span></div>
            <p className="mt-1 text-zinc-600">{label(candidate.side || 'No directional side')}{band && Number.isFinite(Number(band.low)) && Number.isFinite(Number(band.high)) ? ` · ${fmt(band.low)}–${fmt(band.high)}` : ''}</p>
            {list(candidate.evidence).slice(0,2).map((item,j)=><p key={j} className="mt-1 text-zinc-500">· {asText(item)}</p>)}
            {!active && <p className="mt-1 text-zinc-400">No qualifying evidence currently detected.</p>}
          </div>;
        })}</div> : <p className="text-[10px] text-zinc-500">Opportunity map is not available in this response. Refresh analysis to request the six-family Engine scan.</p>}
        <p className="text-[10px] text-violet-900">A WATCHING or CONFIRMED detector result is an opportunity assessment, not trade permission. Gemini must verify completed-candle price action at its own validated 4H reaction zone or an exact Engine structural location; system risk safeguards still apply.</p>
      </div>

      <div className="rounded-xl border border-amber-200 bg-amber-50/40 p-3 space-y-2">
        <div className="flex items-center justify-between gap-2"><h4 className="text-[11px] font-extrabold uppercase tracking-wide text-amber-900">Gemini confirmation audit</h4><span className={`rounded-full px-2 py-1 text-[9px] font-extrabold ${geminiStatus === 'CONFIRMED' ? 'bg-emerald-100 text-emerald-800' : geminiStatus === 'INVALIDATED' ? 'bg-rose-100 text-rose-800' : 'bg-amber-100 text-amber-800'}`}>{label(geminiStatus)}</span></div>
        <p className="text-[10px] text-zinc-600">Confirmation timeframe: <b>{confirmTf}</b> · {evidenceCount} of 5 evidence categories observed · {evidencePct}/100 PA evidence</p>
        <div className="divide-y divide-amber-100">{EVIDENCE.map(([key, name, weight]) => <EvidenceRow key={key} name={name} weight={weight} active={flags[key] === true}/>)}</div>
        {evidenceCount === 0 && <p className="text-[10px] text-zinc-600">No scored completed-candle evidence is currently recorded.</p>}
        {(independentEvidence.length || priceActionEvidence.length || smcEvidence.length) ? <div className="space-y-2 pt-1">
          {[['Observed independent evidence', independentEvidence], ['Price-action evidence', priceActionEvidence], ['SMC / structure evidence', smcEvidence]].filter(([,items])=>items.length).map(([title,items])=><div key={title}><p className="text-[10px] font-bold text-zinc-700">{title}</p><ul className="mt-1 list-disc pl-4 space-y-1 text-[10px] text-zinc-700">{items.slice(0,6).map((item,i)=><li key={i}>{asText(item)}</li>)}</ul></div>)}
        </div> : null}
        <div className="border-t border-amber-100 pt-2"><p className="text-[10px] font-bold text-zinc-700 mb-1">Candle-by-candle confirmation</p>{candleRows.length > 0 ? <div className="space-y-2">{candleRows.map((row,i)=><div key={`${row.timeframe||'tf'}-${i}`} className="rounded-lg bg-white/80 p-2 text-[10px]"><div className="flex flex-wrap justify-between gap-1"><b>{row.timeframe || 'Timeframe'} · {label(row.state || 'NOT REPORTED')}</b><span className="text-zinc-500">{fmtCandleTime(row.candleTime)}</span></div><p className="text-zinc-500">{row.candleClosed === true ? 'Completed candle' : row.candleClosed === false ? 'Candle still open' : 'Close status not supplied'} · {label(row.direction || 'Direction unavailable')}</p>{list(row.patterns).length>0 && <p>Patterns: {row.patterns.join(', ')}</p>}{list(row.evidence).length>0 && <ul className="list-disc pl-4">{row.evidence.map((e,j)=><li key={j}>{asText(e)}</li>)}</ul>}</div>)}</div> : <p className="text-[10px] text-zinc-500">Gemini did not return a timestamped confirmation-candle record for this analysis. The evidence summary above is shown without inventing a candle reference.</p>}</div>
        {(buyAudit.state || sellAudit.state) && <div className="grid grid-cols-2 gap-2 border-t border-amber-100 pt-2">{[['BUY assessment',buyAudit],['SELL assessment',sellAudit]].map(([title,a])=><div key={title} className="rounded-lg bg-white/80 p-2 text-[10px]"><b>{title}: {label(a.state || 'NOT REPORTED')}</b>{list(a.evidence).slice(0,3).map((v,i)=><p key={i} className="mt-1 text-emerald-700">+ {asText(v)}</p>)}{list(a.missingConditions).slice(0,3).map((v,i)=><p key={i} className="mt-1 text-amber-800">− {asText(v)}</p>)}</div>)}</div>}
        {geminiMissing.length>0 && <div><p className="text-[10px] font-bold text-amber-900">What Gemini says is missing</p><ul className="mt-1 list-disc pl-4 space-y-1 text-[10px] text-amber-900">{geminiMissing.slice(0,8).map((v,i)=><li key={i}>{asText(v)}</li>)}</ul></div>}
        {structuralFailures.length>0 && <div><p className="text-[10px] font-bold text-rose-800">Gemini validation failures</p><ul className="mt-1 list-disc pl-4 space-y-1 text-[10px] text-rose-800">{structuralFailures.slice(0,8).map((v,i)=><li key={i}>{asText(v)}</li>)}</ul></div>}
        {result?.reasoningFor && <p className="text-[10px] text-emerald-800"><b>Best evidence for:</b> {result.reasoningFor}</p>}
        {(result?.geminiReasoningAgainst || result?.reasoningAgainst) && <p className="text-[10px] text-rose-800"><b>Strongest evidence against:</b> {result.geminiReasoningAgainst || result.reasoningAgainst}</p>}
      </div>

      <div className="rounded-xl border border-sky-200 bg-sky-50 p-3 space-y-2">
        <p className="text-[10px] font-extrabold uppercase tracking-wide text-sky-900">Why Hybrid validation is waiting / approving</p>
        {decisionChecks.map((check,i)=><div key={i} className="flex items-center gap-2 text-[10px]">{check.passed ? <CheckCircle2 size={13} className="text-emerald-600"/> : <Clock3 size={13} className="text-amber-600"/>}<span>{check.name}: <b>{check.passed ? 'PASS' : 'NOT YET PASSED'}</b></span></div>)}
        {technicalIssues.length>0 && <ul className="list-disc pl-4 text-[10px] text-sky-900">{technicalIssues.slice(0,8).map((v,i)=><li key={i}>{asText(v)}</li>)}</ul>}
      </div>
      <div role="status" className="rounded-lg border border-sky-200 bg-sky-50 p-3 text-[11px] text-sky-900"><b>Live evidence score.</b> The score measures observed market-analysis evidence, not win probability and not trade permission. Gemini confirmation, Engine-location eligibility and mandatory risk checks remain separate gates.</div>
      <div className="text-[11px] leading-relaxed text-zinc-600">The Engine supplies deterministic structure, OB, BB, FVG and S/R. Gemini owns its 4H reaction zones, price-action interpretation and final trade decision. System risk controls can veto a proposal. A high evidence score alone never authorizes a trade.</div>
    </section>
  );
}
