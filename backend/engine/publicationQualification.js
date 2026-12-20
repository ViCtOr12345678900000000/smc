import { createHmac, timingSafeEqual } from 'node:crypto';
export function hasAllowedIndependentTrigger(engine) {
 const category=String(engine?.setupCategory||'').toUpperCase();
 return !!engine?.triggerConfirmed && ['OB_REACTION','FVG_RETRACEMENT','LIQUIDITY_SWEEP_REVERSAL','BREAKER_BLOCK_RETEST'].includes(category);
}
export function deterministicRiskLevels(signal) {
 const side=normalizeSide(signal?.side||signal?.direction); const entry=Number(signal?.entry), sl=Number(signal?.sl), tp1=Number(signal?.tp1);
 if(!side||![entry,sl,tp1].every(Number.isFinite)) return null;
 const valid=side==='BUY'?sl<entry&&tp1>entry:sl>entry&&tp1<entry; if(!valid) return null;
 const risk=Math.abs(entry-sl), reward=Math.abs(tp1-entry), rr=risk>0?reward/risk:0;
 return risk>0&&rr>=2?{side,entry,sl,tp1,tp2:Number.isFinite(Number(signal?.tp2))?Number(signal.tp2):null,rr}:null;
}
const normalizeSide = value => { const s=String(value||'').toUpperCase(); return s.includes('BUY')||s.includes('BULL')?'BUY':s.includes('SELL')||s.includes('BEAR')?'SELL':null; };

// Gemini owns the trade proposal. Engine inputs are read-only evidence, never
// a direction/score vote. Location-based models require an exact Engine zone;
// price-action models can qualify from their own completed-candle evidence.
const ZONE_SETUP = new Map([
  ['REACTION_ZONE', ['REACTION']], ['REACTION', ['REACTION']], ['REACTION_ZONE_REJECTION', ['REACTION']],
  ['SR_REJECTION', ['SUPPORT_RESISTANCE']], ['SUPPORT_RESISTANCE', ['SUPPORT_RESISTANCE']], ['SUPPORT_RESISTANCE_REJECTION', ['SUPPORT_RESISTANCE']],
  ['OB_MITIGATION', ['ORDER_BLOCK']], ['ORDER_BLOCK', ['ORDER_BLOCK']], ['ORDER_BLOCK_RETEST', ['ORDER_BLOCK']],
  ['FVG_RETRACEMENT', ['FVG']], ['FVG_RETEST', ['FVG']], ['BREAKER_RETEST', ['BREAKER_BLOCK']],
  ['BREAKER_BLOCK_RETEST', ['BREAKER_BLOCK']],
]);
const PRICE_ACTION_SETUP = new Set([
  'LIQUIDITY_SWEEP_REVERSAL', 'TREND_PULLBACK_CONTINUATION',
  'FAILED_BREAKOUT_REVERSAL', 'BREAKOUT_RETEST', 'TREND_CONTINUATION', 'PULLBACK_CONTINUATION',
]);
const normalizeSetup = value => String(value || '').toUpperCase().replace(/[\s-]+/g, '_');
const authoritySecret = () => process.env.SMC_PUBLICATION_AUTHORITY_SECRET || '';
const stable = value => {
  if (Array.isArray(value)) return value.map(stable);
  if (value && typeof value === 'object') return Object.fromEntries(Object.keys(value).sort().map(k => [k, stable(value[k])]));
  if (typeof value === 'number' && !Number.isFinite(value)) return null;
  return value;
};
export function publicationApprovalPayload(signal, approval) {
  const zone = signal?.activeZone || signal?.selectedEngineZone || null;
  return JSON.stringify(stable({ version:2,
    signalOrigin:String(signal?.signalOrigin||'').toUpperCase(), system:String(signal?.system||'').toUpperCase(),
    symbol:String(signal?.symbol||'').toUpperCase(), timeframe:String(signal?.entryTf||signal?.tf||'').toUpperCase(), entryTimeframe:String(signal?.entryTf||'').toUpperCase(), signalTimeframe:String(signal?.tf||'').toUpperCase(),
    direction:normalizeSide(signal?.side||signal?.direction), sideField:String(signal?.side||''), directionField:String(signal?.direction||''), entry:Number(signal?.entry), stopLoss:Number(signal?.sl),
    takeProfit1:Number(signal?.tp1), takeProfit2:signal?.tp2==null?null:Number(signal.tp2), riskReward:Number(signal?.rr), referencePrice:Number(signal?.livePrice??signal?.price), entryDistancePct:Number(signal?.distanceFromEntryPct), orderType:String(signal?.orderType||''),
    setupFamily:normalizeSetup(signal?.setupCategory||signal?.entryModel), setupCategoryField:String(signal?.setupCategory||''), entryModelField:String(signal?.entryModel||''), selectedEngineZoneId:String(signal?.selectedEngineZoneId||''), selectedEngineZoneCategory:String(signal?.selectedEngineZoneCategory||''), selectedEngineZoneTimeframe:String(signal?.selectedEngineZoneTimeframe||''),
    engineZone:zone?{id:String(zone.id||signal?.selectedEngineZoneId||''),symbol:String(zone.symbol||'').toUpperCase(),owner:String(zone.owner||'').toUpperCase(),
      category:normalizeSetup(zone.category||zone.type||signal?.selectedEngineZoneCategory),
      low:Number(zone.low??zone.bottom??zone.price),high:Number(zone.high??zone.top??zone.price),
      timeframe:String(zone.tf||zone.timeframe||'').toUpperCase(),lifecycle:String(zone.lifecycle||zone.status||'').toUpperCase(),
      mitigation:String(zone.mitigationStatus||zone.mitigation||'').toUpperCase(), expiresAt:String(zone.expiresAt||zone.expiry||'')}:null,
    triggerEvidence:stable(signal?.triggerEvidence||null), confirmationEvidence:stable(signal?.confirmationEvidence||null), priceActionEvidence:stable(signal?.priceAction||null), geminiPriceActionEvidence:stable(signal?.geminiPriceAction||null),
    confirmationStatus:String(signal?.validatedStatus||'').toUpperCase(), signalStatus:String(signal?.status||'').toUpperCase(),
    invalidationConditions:stable(signal?.invalidationConditions||null), invalidation:stable(signal?.invalidation||null),
    opportunityIdentity:String(signal?.opportunityId||''), opportunityEvent:String(signal?.opportunityEvent||''), approvalTimestamp:String(approval?.approvedAt||''),
    approvalExpiry:String(approval?.expiresAt||''), approvalMinRR:Number(approval?.minRR), riskChecks:stable(approval?.riskChecks||[]), riskSnapshot:stable(approval?.riskSnapshot||null), riskLimits:stable(approval?.riskLimits||null) }));
}
const isCompletedTrigger = ai => ai?.triggerConfirmed === true &&
  (ai?.triggerEvidence?.completedCandle === true || ai?.triggerEvidence?.candleClosed === true ||
   ai?.completedCandleConfirmation === true || ai?.confirmationCandle?.closed === true ||
   (Array.isArray(ai?.completedCandleEvidence) && ai.completedCandleEvidence.length > 0));

function timeframeMs(timeframe) {
  const t=String(timeframe||'4H').toUpperCase();
  return ({'15M':15,'30M':30,'1H':60,'4H':240,'1D':1440,'1W':10080,'1M':43200}[t]||240)*60*1000;
}
function trustedCandleRows(candles, timeframe, now=Date.now()) {
  if(!Array.isArray(candles)||candles.length<12||candles.some(c=>!c||c._stale===true||c.complete===false)) return null;
  const rows=candles.map(c=>({open:Number(c.open??c.o),high:Number(c.high??c.h),low:Number(c.low??c.l),close:Number(c.close??c.c),time:Number(c.time??c.timestamp??c.t)}))
    .filter(c=>[c.open,c.high,c.low,c.close,c.time].every(Number.isFinite)).sort((a,b)=>a.time-b.time);
  if(rows.length<12) return null;
  const recent=rows.slice(-36), interval=timeframeMs(timeframe), toMs=t=>t<1e12?t*1000:t;
  for(let i=1;i<recent.length;i++){const gap=toMs(recent[i].time)-toMs(recent[i-1].time);if(gap<=0||gap>interval*1.75)return null;}
  if(now-(toMs(recent.at(-1).time)+interval)>interval*2.5) return null;
  return recent;
}
function verifiedHtfTrend(candles, side, timeframe, now = Date.now()) {
  const recent=trustedCandleRows(candles,timeframe,now);
  if(!recent||recent.length<24) return false;
  const swingHighs=[], swingLows=[];
  for(let i=2;i<recent.length-2;i++){
    const left=recent.slice(i-2,i), right=recent.slice(i+1,i+3), c=recent[i];
    if(left.every(x=>c.high>x.high)&&right.every(x=>c.high>x.high)) swingHighs.push(c.high);
    if(left.every(x=>c.low<x.low)&&right.every(x=>c.low<x.low)) swingLows.push(c.low);
  }
  if(swingHighs.length<2||swingLows.length<2) return false;
  const h=swingHighs.slice(-2), l=swingLows.slice(-2);
  return side==='BUY' ? h[1]>h[0]&&l[1]>l[0] : h[1]<h[0]&&l[1]<l[0];
}
function verifiedCorrectiveRetracement(candles, side, timeframe, now=Date.now()) {
  const rows=trustedCandleRows(candles,timeframe,now);
  if(!rows||rows.length<12) return false;
  const prior=rows.slice(-12,-6), correction=rows.slice(-6);
  if(prior.length!==6||correction.length!==6) return false;
  if(side==='BUY') {
    const bearish=correction.filter(c=>c.close<c.open).length;
    const netDown=correction.at(-1).close<correction[0].close;
    const priorSwingLow=Math.min(...prior.map(c=>c.low));
    const correctiveLow=Math.min(...correction.map(c=>c.low));
    const noStructureBreak=correction.filter(c=>c.close<priorSwingLow).length<2 && correctiveLow>priorSwingLow;
    return bearish>=3&&netDown&&noStructureBreak;
  }
  const bullish=correction.filter(c=>c.close>c.open).length;
  const netUp=correction.at(-1).close>correction[0].close;
  const priorSwingHigh=Math.max(...prior.map(c=>c.high));
  const correctiveHigh=Math.max(...correction.map(c=>c.high));
  const noStructureBreak=correction.filter(c=>c.close>priorSwingHigh).length<2 && correctiveHigh<priorSwingHigh;
  return bullish>=3&&netUp&&noStructureBreak;
}

function hasVerifiedConfirmationCandle(ai) {
  const rows=ai?._trustedConfirmationCandles;
  const tf=String(ai?.confirmTf||'30M').toUpperCase();
  const trusted=trustedCandleRows(rows,tf);
  if(!trusted) return false;
  const evidenceTime=ai?.triggerEvidence?.candleTime ?? ai?.triggerEvidence?.timestamp ?? ai?.confirmationCandle?.time ?? ai?.confirmationCandle?.timestamp;
  const numericTarget=Number(evidenceTime);
  const target=Number.isFinite(numericTarget) ? numericTarget : (typeof evidenceTime==='string' ? Date.parse(evidenceTime) : NaN);
  if(!Number.isFinite(target)) return false;
  const targetMs=target<1e12?target*1000:target;
  const toMs=t=>Number(t)<1e12?Number(t)*1000:Number(t);
  const duration=timeframeMs(tf)*1.05;
  return trusted.some(c=>Math.abs(toMs(c.time)-targetMs)<=duration);
}

export function qualifyGeminiPublication({ ai, engineZones = {}, minRR = 2 } = {}) {
  const side=normalizeSide(ai?.side||ai?.direction);
  const entry=Number(ai?.entry), sl=Number(ai?.sl), tp1=Number(ai?.tp1);
  if (!side || ![entry,sl,tp1].every(Number.isFinite) || entry <= 0 || sl <= 0 || tp1 <= 0)
    return {pass:false,side,levels:null,rr:0,reason:'AI_TRADE_LEVELS_MISSING_OR_INVALID'};
  const oriented=side==='BUY' ? sl<entry && tp1>entry : sl>entry && tp1<entry;
  if (!oriented) return {pass:false,side,levels:null,rr:0,reason:'AI_TRADE_LEVELS_WRONG_SIDE'};
  const risk=Math.abs(entry-sl), reward=Math.abs(tp1-entry), rr=risk>0?reward/risk:0;
  if (!(risk>0 && reward>0 && Number.isFinite(rr) && rr>=Number(minRR))) return {pass:false,side,levels:null,rr,reason:'AI_RISK_REWARD_BELOW_MINIMUM'};

  if (!isCompletedTrigger(ai) || !hasVerifiedConfirmationCandle(ai)) return {pass:false,side,levels:null,rr,reason:'VERIFIED_COMPLETED_CONFIRMATION_CANDLE_REQUIRED'};

  const setup=normalizeSetup(ai?.setupCategory || ai?.entryModel);
  const allowedCategories=ZONE_SETUP.get(setup);
  let selectedZone=null;
  if (allowedCategories) {
    const zoneId=ai?.selectedEngineZoneId || ai?.activeZone?.id || ai?.activeZoneId;
    if (!zoneId) return {pass:false,side,levels:null,rr,reason:'ENGINE_ZONE_REFERENCE_REQUIRED'};
    const matches=allowedCategories.flatMap(category => (Array.isArray(engineZones?.[category]) ? engineZones[category] : [])
      .filter(z=>z && String(z.id)===String(zoneId) && String(z.owner||'').toUpperCase()==='ENGINE')
      .map(z=>({...z,_registryCategory:category})));
    if (matches.length!==1) return {pass:false,side,levels:null,rr,reason:'ENGINE_ZONE_NOT_FOUND_OR_WRONG_CATEGORY'};
    selectedZone=matches[0];
    const returnedCategory=normalizeSetup(ai?.selectedEngineZoneCategory || ai?.activeZone?.category || ai?.activeZone?.type || '');
    const actualCategory=normalizeSetup(selectedZone.category || selectedZone.type || selectedZone.currentType || selectedZone._registryCategory || '');
    if (!returnedCategory || !allowedCategories.includes(returnedCategory) || !allowedCategories.includes(actualCategory) || returnedCategory !== actualCategory) return {pass:false,side,levels:null,rr,reason:'ENGINE_ZONE_CATEGORY_MISMATCH'};
    const returnedLow=Number(ai?.activeZone?.low ?? ai?.activeZone?.bottom), returnedHigh=Number(ai?.activeZone?.high ?? ai?.activeZone?.top);
    const authoritativeLow=Number(selectedZone.low ?? selectedZone.bottom ?? selectedZone.price), authoritativeHigh=Number(selectedZone.high ?? selectedZone.top ?? selectedZone.price);
    if (![returnedLow,returnedHigh,authoritativeLow,authoritativeHigh].every(Number.isFinite) || returnedLow !== authoritativeLow || returnedHigh !== authoritativeHigh) return {pass:false,side,levels:null,rr,reason:'ENGINE_ZONE_BOUNDARIES_MISMATCH'};
    if (!selectedZone.symbol || String(ai?.symbol||'').toUpperCase() !== String(selectedZone.symbol).toUpperCase()) return {pass:false,side,levels:null,rr,reason:'ENGINE_ZONE_INSTRUMENT_MISMATCH'};
    const requestedTf=String(ai?.activeZone?.tf||ai?.activeZone?.timeframe||ai?.selectedEngineZoneTimeframe||'').toUpperCase();
    const actualTf=String(selectedZone.tf||selectedZone.timeframe||'').toUpperCase();
    if (!requestedTf || !actualTf || requestedTf !== actualTf) return {pass:false,side,levels:null,rr,reason:'ENGINE_ZONE_TIMEFRAME_MISMATCH'};
    const lifecycle=String(selectedZone.lifecycle || selectedZone.status || '').toUpperCase();
    const mitigation=String(selectedZone.mitigationStatus || selectedZone.mitigation || '').toUpperCase();
    const expiry=selectedZone.expiresAt||selectedZone.expiry||null;
    if (!['ACTIVE','VALID','FRESH','APPROACHING','TOUCHED','TESTING','REJECTED','REACTION_CONFIRMED','BREAKOUT_RETEST_CONFIRMED'].includes(lifecycle) || (expiry && (!Number.isFinite(Date.parse(expiry)) || Date.parse(expiry)<=Date.now())) || ['BROKEN','INVALIDATED','EXPIRED'].includes(lifecycle) || ['FULLY_MITIGATED','MITIGATED','INVALIDATED','MITIGATED_FULL','FULL_MITIGATION','CONSUMED'].includes(mitigation))
      return {pass:false,side,levels:null,rr,reason:'ENGINE_ZONE_NOT_ACTIVE'};
  } else if (PRICE_ACTION_SETUP.has(setup)) {
    if (['TREND_PULLBACK_CONTINUATION','TREND_CONTINUATION','PULLBACK_CONTINUATION'].includes(setup)) {
      const reversalDirection=String(ai?.structureShift?.direction||ai?.priceAction?.structureShift?.direction||'').toUpperCase();
      if (ai?.reversalEvidence?.confirmed===true || ai?.reversalConfirmed===true || (side==='BUY' && /BEAR|DOWN/.test(reversalDirection)) || (side==='SELL' && /BULL|UP/.test(reversalDirection))) return {pass:false,side,levels:null,rr,reason:'HTF_CONTINUATION_CONTRADICTED_BY_REVERSAL_EVIDENCE'};
      if (!verifiedHtfTrend(ai?._trustedHtfCandles, side, ai?._trustedHtfTimeframe) || !verifiedCorrectiveRetracement(ai?._trustedEntryCandles, side, ai?._trustedEntryTimeframe)) return {pass:false,side,levels:null,rr,reason:'VERIFIED_HTF_TREND_AND_CORRECTIVE_RETRACEMENT_REQUIRED'};
    }
    if (setup === 'LIQUIDITY_SWEEP_REVERSAL' && !(ai?.liquidity?.sweepReversal?.isReversal || ai?.sweepReversal?.confirmed || ai?.triggerEvidence?.sweepReversal === true))
      return {pass:false,side,levels:null,rr,reason:'LIQUIDITY_REVERSAL_EVIDENCE_REQUIRED'};
  } else {
    return {pass:false,side,levels:null,rr,reason:'UNSUPPORTED_SETUP_FAMILY'};
  }
  return {pass:true,side,setup,selectedZoneId:selectedZone?.id || null,
    levels:{side,entry,sl,tp1,tp2:Number.isFinite(Number(ai?.tp2)) && Number(ai.tp2)>0?Number(ai.tp2):null,rr},rr,reason:'AI_TRADE_QUALIFIED'};
}

// Reusable last-line validation for publisher and recovery. The approval is
// issued only by the Gemini service after provenance and independent checks.
export function isGeminiPublicationEligible(signal, { now = Date.now() } = {}) {
  if (!signal || String(signal.signalOrigin||'').toUpperCase()!=='GEMINI' || String(signal.system||'').toUpperCase()!=='GEMINI') return false;
  if (String(signal.validatedStatus||signal.status||'').toUpperCase()!=='CONFIRMED') return false;
  const approval=signal.publicationApproval, secret=authoritySecret();
  if(!secret||Buffer.byteLength(secret,'utf8')<32||approval?.version!==2||approval?.authority!=='GEMINI'||typeof approval.signature!=='string') return false;
  if(!approval.approvedAt||!approval.expiresAt||!approval.opportunityId||approval.opportunityId!==String(signal.opportunityId||'')) return false;
  const requiredChecks=['TRADE_GEOMETRY','MINIMUM_RR','ENTRY_DISTANCE','DAILY_TRADE_LIMIT','OPEN_POSITION_LIMIT','DAILY_LOSS_LIMIT'];
  if(!Array.isArray(approval.riskChecks)||!requiredChecks.every(x=>approval.riskChecks.includes(x))) return false;
  const rs=approval.riskSnapshot, rl=approval.riskLimits;
  if(!rs||!rl||![rs.tradesToday,rs.openPositions,rs.realizedLossR,rl.maxTradesPerDay,rl.maxOpenPositions,rl.maxDailyLossR].every(v=>Number.isFinite(Number(v)))) return false;
  if(Number(rs.tradesToday)>=Number(rl.maxTradesPerDay)||Number(rs.openPositions)>=Number(rl.maxOpenPositions)||Number(rs.realizedLossR)>=Number(rl.maxDailyLossR)) return false;
  const at=Date.parse(approval.approvedAt), expiry=Date.parse(approval.expiresAt);
  if(!Number.isFinite(at)||!Number.isFinite(expiry)||at>now||expiry<=now||expiry<=at||expiry-at>900000) return false;
  const expected=createHmac('sha256',secret).update(publicationApprovalPayload(signal,approval)).digest();
  if(!/^[a-f0-9]{64}$/i.test(approval.signature)) return false;
  const supplied=Buffer.from(approval.signature,'hex');
  if(supplied.length!==expected.length||!timingSafeEqual(supplied,expected)) return false;
  const side=normalizeSide(signal.side||signal.direction), entry=Number(signal.entry), sl=Number(signal.sl), tp1=Number(signal.tp1);
  if(!side||![entry,sl,tp1].every(Number.isFinite)||entry<=0||sl<=0||tp1<=0) return false;
  if(!(side==='BUY'?sl<entry&&tp1>entry:sl>entry&&tp1<entry)) return false;
  const rr=Math.abs(tp1-entry)/Math.abs(entry-sl), minimum=Number(approval.minRR||2);
  const referencePrice=Number(signal.livePrice??signal.price), distance=Number(signal.distanceFromEntryPct);
  const actualDistance=referencePrice>0?Math.abs(entry-referencePrice)/referencePrice*100:NaN;
  const maxDistance=['BTCUSD','ETHUSD'].includes(String(signal.symbol||'').toUpperCase())?5:2;
  return Number.isFinite(rr)&&rr>=minimum&&Number.isFinite(Number(signal.rr))&&Math.abs(Number(signal.rr)-rr)<0.000001&&Number.isFinite(actualDistance)&&actualDistance<=maxDistance&&Number.isFinite(distance)&&Math.abs(distance-actualDistance)<0.00001&&!!signal.orderType;
}
