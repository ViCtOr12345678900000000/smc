function gradeFromScore20(s) {
  const n = Number(s ?? 0);
  // FIXED: was <12 = C — now matches analysis.js / gemini.js: 12+ B, 8+ C, else D
  if (n >= 18) return 'A+';
  if (n >= 15) return 'A';
  if (n >= 12) return 'B';
  if (n >= 8) return 'C';
  return 'D';
}

function getOrderType(side, entry, live) {
  if (!Number.isFinite(Number(entry)) || !Number.isFinite(Number(live))) return 'MARKET';
  const diffPct = (Number(entry) - Number(live)) / Number(live);
  if (Math.abs(diffPct) < 0.0005) return 'MARKET';
  const s = String(side || '').toLowerCase();
  const isBuy = s.includes('buy') || s.includes('bull') || s.includes('long');
  const isSell = s.includes('sell') || s.includes('bear') || s.includes('short');
  if (isBuy && Number(entry) > Number(live)) return 'BUY STOP';
  if (isBuy && Number(entry) < Number(live)) return 'BUY LIMIT';
  if (isSell && Number(entry) < Number(live)) return 'SELL STOP';
  if (isSell && Number(entry) > Number(live)) return 'SELL LIMIT';
  return 'MARKET';
}

export function deriveFromGemini(result = {}) {
  const ai = result.ai || result.gemini || result;
  const smcRaw = ai.geminiSMC || ai.smc || result.geminiSMC || {};
  const mtf = ai.geminiMTF || ai.mtf || result.geminiMTF || result.mtf || {};
  const eng = result.engineContext || {}; 
  const smcByTitle = {}; let smcObj = {};
  if (Array.isArray(smcRaw)) { smcRaw.forEach(s => { if (s?.title) smcByTitle[s.title] = s.items || []; }); }
  else if (smcRaw && typeof smcRaw === 'object') { smcObj = smcRaw; }
  const liqItems = smcByTitle['Liquidity'] || []; const liqOk = liqItems.find(i => i?.ok);
  const structItems = smcByTitle['Market Structure'] || []; const structOk = structItems.find(i => i?.ok);
  const tf4H = mtf['4H'] || mtf['4h'] || {}; const tf1H = mtf['1H'] || mtf['1h'] || {};
  const engineScore20 = result.engineScore20 ?? result.engineProposal?.score20 ?? result.engineContext?.score20 ?? result.engineContext?.score?.total ?? null;
  const engineScoreBreakdown = result.engineScoreBreakdown ?? result.engineProposal?.scoreBreakdown ?? result.engineContext?.scoreBreakdown ?? result.engineContext?.score?.breakdown ?? null;
  const engineZones = result.marketLocations?.reactionZones || eng.marketLocations?.reactionZones || []; 
  const isGeminiPending = result.isGeminiPending === true;
  const score20 = ai.score20 ?? result.score20 ?? null;
  const grade = score20 != null ? gradeFromScore20(score20) : 'C';
  const side = ai.side ?? result.side ?? ai.direction ?? result.direction ?? null;
  const entry = ai.entry ?? result.entry ?? null;
  const livePrice = ai.livePrice ?? result.livePrice ?? ai.currentPrice ?? result.currentPrice ?? ai.price ?? result.price ?? null;
  const orderType = ai.orderType ?? result.orderType ?? getOrderType(side, entry, livePrice);
  const orderHint = orderType.includes('STOP')
    ? 'Pending breakout — wait for price to hit entry'
    : orderType.includes('LIMIT')
    ? 'Pending pullback — wait for price to pull back to entry'
    : 'Price at entry — market / limit at entry OK';

  // --- NEW: PRICE ACTION (from priceAction.js via analysis.js) ---
  // analysis.js now sends: priceAction, fvg, orderBlockPA, paStructure, paDisplacement, paSweepReversal
  const pa = result.priceAction || ai.priceAction || {};
  const fvg = result.fvg || ai.fvg || pa.fvg || null;
  const orderBlockPA = result.orderBlockPA || ai.orderBlockPA || pa.orderBlock || null;
  const paStructure = result.paStructure || ai.paStructure || pa.structure || null;
  const paDisplacement = result.paDisplacement || ai.paDisplacement || pa.displacement || null;
  const paSweepReversal = result.paSweepReversal || ai.paSweepReversal || pa.sweepReversal || null;
  const paVolume = pa.volume || null;
  const paSession = pa.session || null;
  const paEngulfing = pa.engulfing || null;
  const paRejection = pa.rejection || null;
  const paLiquidity = pa.liquidity || null;
  const paPatterns = pa.candlePatterns?.patterns || [];
  const paFollowThrough = pa.followThrough || null;
  const paFailedBreakout = pa.failedBreakout || null;

  // Human labels for the new tiles — show the WHY, not just Yes/No
  const fvgLabel = fvg?.hasFVG ? (fvg.type || 'FVG') : 'None';
  const fvgSub = fvg?.hasFVG
    ? `${fvg.mitigated ? 'Mitigated — scores 0' : 'Unmitigated'} • ${fvg.bottom != null ? `${fvg.bottom} - ${fvg.top}` : ''}`
    : 'No FVG — obFvg max 1';
  const obLabel = orderBlockPA?.hasOB ? (orderBlockPA.type || 'OB') : 'None';
  const obSub = orderBlockPA?.hasOB
    ? `${orderBlockPA.mitigated ? 'Mitigated — scores 0' : 'Unmitigated'} • ${orderBlockPA.low != null ? `${orderBlockPA.low} - ${orderBlockPA.high}` : ''}`
    : 'No OB — obFvg max 1';
  const dispLabel = paDisplacement?.isDisplacement ? (paDisplacement.confirmed ? 'Yes — Confirmed' : 'Yes — Weak Vol') : 'No';
  const dispSub = paDisplacement?.reason || (paDisplacement?.isDisplacement ? '' : 'Chop — cannot CONFIRM on PA alone');
  const sweepLabel = paSweepReversal?.isReversal ? 'Sweep + Reversal' : paLiquidity?.isSweep ? 'Sweep — No Reversal' : 'No Sweep';
  const sweepSub = paSweepReversal?.reason || paLiquidity?.swept || 'No liquidity sweep';
  const sessionLabel = paSession?.name || '—';
  const sessionSub = paSession ? `${paSession.isHighQuality ? 'High quality' : 'Chop likely'} • ${paSession.reason || ''}` : '';
  const volumeLabel = paVolume?.neutral ? 'Neutral' : paVolume?.confirmed ? `${paVolume.ratio}x — Confirmed` : paVolume?.ratio ? `${paVolume.ratio}x — Weak` : '—';
  const volumeSub = paVolume?.reason || '';
  const confirmLabel = paEngulfing?.type || paRejection?.type || 'None';
  const confirmSub = paEngulfing?.type ? 'Engulfing — bigger body than prev' : paRejection?.type ? `Wick >55% of range` : 'No confirmation candle';

  return {
    score20, scoreBreakdown: ai.scoreBreakdown ?? result.scoreBreakdown ?? null, grade,
    engineScore20, engineScoreBreakdown, engineDirection: eng.direction || null, engineZones, engineEntryModel: eng.entryModel || null, isGeminiPending, geminiError: result.geminiError || ai.geminiError || null, source: result.source || ai.source || '',
    alertStatus: ai.validatedStatus ?? result.validatedStatus ?? result.status ?? 'WAITING', alertType: ai.alertType ?? result.alertType ?? 'NO ALERT',
    alertReason: ai.alertReason ?? ai.finalDecision ?? result.alertReason ?? result.aiExplanation ?? '',
    bias4H: tf4H.direction || ai.bias4H || result.bias4H || result.htfBias || result.setupDirection || eng.direction || 'Neutral',
    structure1H: tf1H.structure || structOk?.label || smcObj.structure?.type || result.structure?.type || tf1H.direction || '—', structure1HDetail: tf1H,
    liquidity: smcObj.liquidity || ai.liquidity || result.liquidity || null,
    liquidityLabel: liqOk?.label || smcObj.liquidity?.swept || smcObj.liquidity?.label || ai.liquidity?.swept || (smcObj.liquidity?.liquiditySwept ? 'Swept' : liqItems.length ? liqItems[0]?.label : 'No Sweep'),
    liquiditySub: liqItems.length ? liqItems.map(i => i.label).join(' • ') : (smcObj.liquidity?.sweepReversal?.isReversal ? 'Sweep + Reversal' : smcObj.liquidity?.liquiditySwept ? 'Swept' : 'No sweep'),
    activeZone: ai.activeZone ?? result.activeZone ?? smcObj.activeZone ?? result.marketLocations?.activeZone ?? engineZones[0] ?? null,
    entryModel: ai.entryModel ?? result.entryModel ?? smcObj.entryModel ?? null,
    smcEvidence: ai.smcEvidence ?? result.smcEvidence ?? [], priceActionEvidence: ai.priceActionEvidence ?? result.priceActionEvidence ?? [],
    finalDecision: ai.finalDecision ?? result.finalDecision ?? result.aiExplanation ?? '', smcByTitle,
    side, entry, livePrice, orderType, orderHint,
    // NEW: PA fields for card + list
    priceAction: pa, fvg, orderBlockPA, paStructure, paDisplacement, paSweepReversal, paVolume, paSession, paEngulfing, paRejection, paLiquidity, paPatterns, paFollowThrough, paFailedBreakout,
    fvgLabel, fvgSub, obLabel, obSub, dispLabel, dispSub, sweepLabel, sweepSub, sessionLabel, sessionSub, volumeLabel, volumeSub, confirmLabel, confirmSub,
  };
}
export default function QualityScore({ result, q, score20: score20Prop, scoreBreakdown: breakdownProp, smcEvidence: smcEvProp, priceActionEvidence: paEvProp }) {
  const d = deriveFromGemini(result || {});
  const breakdown = d.scoreBreakdown || breakdownProp || null; const score20 = d.score20 ?? score20Prop ?? null; const hasGeminiScore = score20 != null || !!breakdown;
  const items = breakdown ? [['HTF context', breakdown.htfContext], ['S/R location', breakdown.srLocation], ['Market structure', breakdown.structure], ['Liquidity positioning', breakdown.liquidity], ['OB / Breaker / FVG', breakdown.obFvg], ['Displacement', breakdown.displacement], ['Candle confirmation', breakdown.candleConfirmation], ['LTF confirmation', breakdown.ltfConfirmation], ['Target space', breakdown.targetSpace], ['RR quality', breakdown.rrQuality]] : [['Location quality', q?.location], ['Rejection', q?.rejection], ['Displacement', q?.displacement], ['Liquidity confirmation', q?.liquidity], ['Lower-TF control', q?.ltf], ['Higher-TF alignment', q?.htf], ['Room to target', q?.room], ['SR Confluence', q?.sr]];
  const max = hasGeminiScore ? 20 : 16; const breakdownSum = breakdown ? items.reduce((a, [, v]) => a + (Number(v) || 0), 0) : null;
  const total = d.isGeminiPending ? (d.engineScore20 ?? score20 ?? breakdownSum ?? q?.total ?? 0) : (score20 ?? breakdownSum ?? q?.total ?? items.reduce((a, [, v]) => a + (v || 0), 0));
  const displayGrade = gradeFromScore20(total);
  const label = max === 20 ? total >= 18 ? 'Exceptional' : total >= 15 ? 'Strong' : total >= 12 ? 'Moderate — needs more evidence' : total >= 8 ? 'Developing / Wait' : 'Weak / Avoid' : total >= 15 ? 'High-quality setup' : total >= 13 ? 'Valid setup' : total >= 11 ? 'Developing' : total >= 7 ? 'Not ready' : 'Avoid';
  const isGood = max === 20 ? total >= 15 : total >= 13;
  if (!result && !q && !breakdown && score20 == null && d.engineScore20 == null) return null;
  const smcEvidence = d.smcEvidence?.length ? d.smcEvidence : smcEvProp; const priceActionEvidence = d.priceActionEvidence?.length ? d.priceActionEvidence : paEvProp;
  const zone = d.activeZone; const zoneLabel = zone ? `${zone.type || zone.name || 'Zone'} ${zone.low != null ? `${zone.low} - ${zone.high}` : zone.price ?? ''}` : 'No active zone';
  // NEW: PA structure line — if PA fights Gemini side, show it red-flag style in the card
  const paStructLine = d.paStructure ? `${d.paStructure.type || ''} ${d.paStructure.direction || ''} (${d.paStructure.trend || ''})` : '—';
  return (
    <div className="bg-white border border-[#EDE6D6] rounded-[24px] p-5 shadow-[0_2px_16px_rgba(0,0,0,0.03)] overflow-hidden relative">
      <div className="absolute top-0 left-0 right-0 h-[3px] bg-gradient-to-r from-[#C9A227] via-sky-400 to-violet-400" />
      <div className="flex items-end justify-between gap-3 flex-wrap">
        <div>
          <p className="text-[11px] uppercase tracking-[0.14em] text-zinc-400 font-bold">Gemini Setup Quality</p>
          <p className="text-[11px] text-zinc-500 mt-1.5 leading-relaxed">{d.isGeminiPending ? 'Gemini unavailable — no trade generated.' : hasGeminiScore ? 'Gemini score. Model estimate, not a probability of winning.' : 'Waiting for a confirmed reaction at a mapped location.'}</p>
          <p className="text-[11px] text-zinc-500 mt-1">Location map: <span className="font-bold text-sky-700">{d.engineZones.length} reaction zones</span>{'  '} | {'  '} Gemini: <span className={`font-bold ${d.alertStatus === 'CONFIRMED' ? 'text-emerald-700' : d.alertStatus === 'TESTING' ? 'text-[#A68A2E]' : 'text-violet-700'}`}>{d.alertStatus} {hasGeminiScore ? `${total}/20` : '—/20'}</span>{'  '} | {'  '} Engine: <span className="font-bold text-sky-700">{d.engineScore20 == null ? '—/20' : `${d.engineScore20}/20`}</span>{d.source ? <span className="text-zinc-400"> • {d.source}</span> : null}</p>
        </div>
        <div className="text-right"><span className="text-[32px] font-bold leading-none tracking-tight text-[#1A1815]">{total}</span><span className="text-zinc-400"> / {max}</span><p className={`text-[12px] font-bold ${isGood ? 'text-[#1A1815]' : 'text-zinc-400'}`}>{d.isGeminiPending ? 'Unavailable' : label}</p></div>
      </div>
      <div className="grid grid-cols-2 md:grid-cols-4 gap-2 mt-4">
        <Info label="Alert Status — Gemini" value={d.alertStatus} sub={d.alertType} />
        <Info label="SMC Engine Score" value={d.engineScore20 == null ? 'Not available' : `${d.engineScore20}/20`} sub={d.engineScoreBreakdown ? Object.entries(d.engineScoreBreakdown).map(([k,v]) => `${k}: ${v}`).join(' • ') : 'Engine confluence score; supplied as supporting evidence to Gemini'} />
        <Info label="Grade — Gemini" value={displayGrade} sub={`${total}/${max} ${label}`} />
        <Info label="Order Type" value={d.orderType} sub={d.orderHint} />
        <Info label="4H Bias" value={d.bias4H} sub={d.structure1HDetail?.trend || ''} />
        <Info label="1H Structure" value={d.structure1H} sub={d.finalDecision ? '' : ''} />
        <Info label="Liquidity" value={d.liquidityLabel} sub={d.liquiditySub} />
        <Info label="Active Zone" value={zone ? (zone.type || 'Zone') : '—'} sub={zoneLabel} />
        <Info label="Entry Model" value={d.entryModel || d.engineEntryModel || '—'} sub={d.alertReason} />
        <Info label="Mapped Reaction Zones" value={String(d.engineZones.length)} sub={d.activeZone?.status || 'Monitoring locations'} />
      </div>

      {/* NEW: Price Action — the WHY behind obFvg / displacement / candleConfirmation scores */}
      <div className="mt-4">
        <p className="text-[11px] uppercase tracking-[0.14em] text-zinc-400 font-bold mb-2">Price Action — Engine PA (real swings, not Gemini text)</p>
        <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
          <Info label="PA Structure" value={paStructLine} sub={d.paStructure?.valid ? 'Swing break confirmed' : 'No swing break — RANGE'} />
          <Info label="FVG" value={d.fvgLabel} sub={d.fvgSub} />
          <Info label="Order Block" value={d.obLabel} sub={d.obSub} />
          <Info label="Displacement" value={d.dispLabel} sub={d.dispSub} />
          <Info label="Sweep Reversal" value={d.sweepLabel} sub={d.sweepSub} />
          <Info label="Confirmation Candle" value={d.confirmLabel} sub={d.confirmSub} />
          <Info label="Session" value={d.sessionLabel} sub={d.sessionSub} />
          <Info label="Volume" value={d.volumeLabel} sub={d.volumeSub} />
          <Info label="Candle patterns" value={d.paPatterns?.length ? d.paPatterns.join(' • ') : 'None detected'} sub="Context-dependent; pattern alone is not an entry" />
          <Info label="Follow-through" value={d.paFollowThrough?.confirmed ? d.paFollowThrough.direction : 'Not confirmed'} sub={d.paFollowThrough?.reason || 'Needs sustained directional closes'} />
          <Info label="Failed breakout" value={d.paFailedBreakout?.detected ? d.paFailedBreakout.direction : 'None'} sub={d.paFailedBreakout?.reason || 'No failed range break detected'} />
        </div>
      </div>

      {breakdown ? (
        <div className="mt-5 space-y-3">{items.map(([l, v]) => (<div key={l} className="flex items-center gap-3"><span className="w-[160px] max-[420px]:w-[112px] text-[12px] text-zinc-500 shrink-0">{l}</span><div className="flex-1 h-1.5 bg-[#F3EEE2] rounded-full overflow-hidden"><div className="h-full bg-gradient-to-r from-[#C9A227] to-violet-400" style={{ width: `${(v || 0) / 2 * 100}%` }} /></div><span className="text-[12px] text-[#1A1815] font-semibold w-8 text-right tabular">{v || 0}/2</span></div>))}</div>
      ) : (
        <div className="mt-5 space-y-3">
          <p className="text-[12px] text-zinc-500">{d.isGeminiPending ? `Gemini pending — engine found ${d.engineZones.length} zone(s). Breakdown will appear when Gemini confirms.` : `Gemini score ${total}/${max} — breakdown not returned this cycle. ${hasGeminiScore ? 'Decision still from Gemini.' : 'Waiting for Gemini.'}`}</p>
          {d.engineZones?.length > 0 && (<div className="space-y-1">{d.engineZones.slice(0, 4).map((z, i) => (<div key={i} className="flex items-center gap-3 text-[12px]"><span className="w-[160px] text-zinc-500 shrink-0 break-words whitespace-normal">{z.type || z.name || 'Zone'}</span><span className="text-[#1A1815] font-semibold break-words whitespace-normal">{z.low != null ? `${z.low} - ${z.high}` : z.price ?? ''}</span><span className="text-zinc-400 break-words whitespace-normal">{z.touches != null ? `${z.touches}x` : ''} {z.strength || ''}</span></div>))}</div>)}
          {items.map(([l, v]) => (<div key={l} className="flex items-center gap-3"><span className="w-[160px] max-[420px]:w-[112px] text-[12px] text-zinc-500 shrink-0">{l}</span><div className="flex-1 h-1.5 bg-[#F3EEE2] rounded-full overflow-hidden"><div className="h-full bg-gradient-to-r from-[#C9A227] to-violet-400" style={{ width: `${(v || 0) / 2 * 100}%` }} /></div><span className="text-[12px] text-[#1A1815] font-semibold w-8 text-right tabular">{v || 0}/2</span></div>))}
        </div>
      )}
      {(smcEvidence?.length > 0 || priceActionEvidence?.length > 0) && (
        <div className="grid md:grid-cols-2 gap-3 mt-5">
          {smcEvidence?.length > 0 && (<div className="bg-violet-50 border border-violet-200 rounded-2xl p-3.5"><div className="text-[12px] font-bold text-violet-700 mb-2">🏛 SMC Evidence — WHERE</div><ul className="text-[12px] text-zinc-700 space-y-1">{smcEvidence.map((e, i) => <li key={i}>• {e}</li>)}</ul></div>)}
          {priceActionEvidence?.length > 0 && (<div className="bg-sky-50 border border-sky-200 rounded-2xl p-3.5"><div className="text-[12px] font-bold text-sky-700 mb-2">🕯 Price Action — WHAT</div><ul className="text-[12px] text-zinc-700 space-y-1">{priceActionEvidence.map((e, i) => <li key={i}>• {e}</li>)}</ul></div>)}
        </div>
      )}
      {d.finalDecision && <p className="text-[12px] text-zinc-500 mt-4 italic leading-relaxed break-words whitespace-normal">{d.finalDecision}</p>}
      {d.geminiError && <p className="text-[11px] text-[#A68A2E] font-medium mt-2 break-words whitespace-normal">Gemini pending: {String(d.geminiError).slice(0, 200)}</p>}
    </div>
  );
}
function Info({ label, value, sub }) {
  return (
    <div className="bg-[#FBF9F6] border border-[#EDE6D6] rounded-2xl p-3 min-w-0">
      <p className="text-[10px] uppercase tracking-[0.14em] text-zinc-400 font-bold break-words whitespace-normal">{label}</p>
      <p className="text-[13px] font-bold text-[#1A1815] break-words whitespace-normal leading-snug mt-1">{value}</p>
      {sub ? <p className="text-[11px] text-zinc-500 break-words whitespace-normal leading-relaxed" title={sub}>{sub}</p> : null}
    </div>
  );
}
export function QualityScoreList({ items = [], selected, onSelect }) {
  if (!items?.length) return null;
  return (
    <div className="bg-white border border-[#EDE6D6] rounded-[24px] p-5 mt-4 shadow-sm">
      <p className="text-[11px] uppercase tracking-[0.14em] text-zinc-400 font-bold">All Instruments — Location-first reaction model</p>
      <p className="text-[11px] text-zinc-500 mt-1">Gemini score is the trader decision. Engine score is the proposal. Click a row to load its full breakdown above.</p>
      <div className="mt-4 space-y-2">
        {items.map((it) => {
          const d = deriveFromGemini(it);
          const total = d.isGeminiPending ? (d.engineScore20 ?? d.score20 ?? 0) : (d.score20 ?? 0);
          const listGrade = gradeFromScore20(total);
          const isSel = it.symbol === selected;
          return (
            <button key={it.symbol} onClick={() => onSelect?.(it.symbol)} className={`w-full text-left flex items-center gap-3 p-3 rounded-2xl border transition ${isSel ? 'border-[#C9A227]/50 bg-[#FEF9E7]' : 'border-[#EDE6D6] hover:bg-[#FBF9F6]'}`}>
              <span className="w-[80px] text-[13px] font-bold text-[#1A1815] shrink-0 break-words whitespace-normal">{it.symbol}</span>
              <span className={`w-[90px] text-[11px] font-bold shrink-0 break-words whitespace-normal ${d.alertStatus === 'CONFIRMED' ? 'text-emerald-700' : d.alertStatus === 'TESTING' ? 'text-[#A68A2E]' : 'text-zinc-500'}`}>{d.isGeminiPending ? 'TESTING*' : d.alertStatus}</span>
              <span className="w-[50px] text-[12px] font-bold text-[#1A1815] shrink-0 break-words whitespace-normal">{total}/20</span>
              <div className="flex-1 h-1.5 bg-[#F3EEE2] rounded-full overflow-hidden"><div className="h-full bg-gradient-to-r from-[#C9A227] to-violet-400" style={{ width: `${total / 20 * 100}%` }} /></div>
              <span className="w-[30px] text-[12px] font-bold text-right text-[#1A1815] shrink-0 break-words whitespace-normal">{listGrade}</span>
              <span className="hidden md:block w-[90px] text-[11px] font-bold text-zinc-900 break-words whitespace-normal leading-snug">{d.orderType}</span>
              <span className="hidden md:block w-[90px] text-[11px] text-zinc-500 break-words whitespace-normal leading-snug">4H: {d.bias4H}</span>
              <span className="hidden md:block w-[90px] text-[11px] text-zinc-500 break-words whitespace-normal leading-snug">1H: {d.structure1H}</span>
              <span className="hidden md:block w-[90px] text-[11px] text-zinc-500 break-words whitespace-normal leading-snug">{d.liquidityLabel}</span>
              <span className="hidden lg:block w-[110px] text-[11px] text-zinc-500 break-words whitespace-normal leading-snug">{d.activeZone ? (d.activeZone.type || d.activeZone.name) : 'No zone'}</span>
              <span className="hidden lg:block w-[110px] text-[11px] text-zinc-500 break-words whitespace-normal leading-snug">{d.entryModel || d.engineEntryModel || '—'}</span>
              {/* NEW: PA in list — FVG / OB / Displacement at a glance */}
              <span className="hidden xl:block w-[110px] text-[11px] text-zinc-500 break-words whitespace-normal leading-snug">FVG: {d.fvgLabel} • OB: {d.obLabel}</span>
              <span className="hidden xl:block w-[110px] text-[11px] text-zinc-500 break-words whitespace-normal leading-snug">Disp: {d.dispLabel}</span>
            </button>
          );
        })}
      </div>
      <p className="text-[11px] text-zinc-400 mt-3">* WAITING / TESTING = no setup until price reacts at a mapped location and confirmation is present.</p>
    </div>
  );
}
