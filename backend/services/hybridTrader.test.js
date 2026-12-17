import test from 'node:test';
import assert from 'node:assert/strict';
import { buildEngineIntelligence, evaluateHybridTrade } from './hybridTrader.js';
import { scoreEngineZone, scoreGeminiConfirmation, scoreGeminiTrader, calculateHybridSetupScore } from './hybridScoring.js';

const engineMap = { zones: [
  { id:'demand-1', type:'BULLISH_REACTION', direction:'Bullish', low:99, high:101, status:'TESTING', departureATR:1.8, touches:2, pivotTouches:1, ageCandles:8, timeframe:'4H' },
  { id:'supply-1', type:'BEARISH_REACTION', direction:'Bearish', low:109, high:111, status:'TESTING', departureATR:2.1, touches:3, pivotTouches:2, ageCandles:5, timeframe:'4H' }
], supportResistance: [{ id:'support-1', type:'SUPPORT', direction:'Bullish', low:98, high:99, status:'TESTING', score:8, timeframe:'4H' }] };

// Unit-test proposals represent Gemini output that already includes a validated
// completed-candle row. Production routes must supply real Gemini candle rows.
const evaluate = ({ gemini = {}, ...options }) => {
  const side = String(gemini.side || gemini.direction || '').toUpperCase();
  const direction = ['BUY','BULLISH'].includes(side) ? 'BULLISH' : ['SELL','BEARISH'].includes(side) ? 'BEARISH' : 'NEUTRAL';
  const multiTimeframePriceAction = gemini.multiTimeframePriceAction || { timeframes:[{
    timeframe:'15M', role:'PRIMARY_CONFIRMATION', candleTime:'2026-12-17T10:00:00Z', candleClosed:true,
    direction, evidence: direction === 'NEUTRAL' ? [] : ['Unit fixture: completed directional candle'], state:direction === 'NEUTRAL' ? 'NO_TRIGGER' : 'CONFIRMED'
  }] };
  return evaluateHybridTrade({ ...options, gemini:{ ...gemini, multiTimeframePriceAction, candleVerification:gemini.candleVerification || { passed:true, reasons:[] } } });
};

test('Engine intelligence is the sole owner of zones and S/R and scores its locations', () => {
  const result = buildEngineIntelligence({ htfMap: engineMap });
  assert.equal(result.owner, 'SMC_ENGINE');
  assert.equal(result.bullishReactionZones.length, 1);
  assert.equal(result.bearishReactionZones.length, 1);
  assert.ok(result.bullishReactionZones[0].engineZoneQuality.total > 0);
  assert.equal(result.zones.length, 3);
});


test('generic support/resistance is never promoted into a reaction zone or authoritative reaction location', () => {
  const intelligence = buildEngineIntelligence({
    htfMap: { zones: [{ id:'sr-only', type:'SUPPORT', direction:'Bullish', low:99, high:101, status:'TESTING', timeframe:'4H' }], supportResistance: [] },
    livePrice: 100,
  });
  assert.equal(intelligence.bullishReactionZones.length, 0);
  assert.equal(intelligence.bearishReactionZones.length, 0);
  const result = evaluate({ gemini:{ status:'WAITING', side:'NEUTRAL' }, engineIntelligence:intelligence, livePrice:100 });
  assert.equal(result.scoring.authoritativeLocation, null);
});

test('price-only Engine S/R is converted to an ATR-scaled authoritative band before scoring', () => {
  const result = buildEngineIntelligence({
    htfMap: { atr: 2, supportResistance: [{ id:'price-only-resistance', type:'RESISTANCE', direction:'Bearish', price:110, status:'TESTING', tf:'4H', pivotTouches:2 }] },
  });
  const level = result.supportResistance[0];
  assert.equal(level.owner, 'SMC_ENGINE');
  assert.equal(level.boundaryMethod, 'ENGINE_ATR_SCALED_S_R_BAND');
  assert.equal(level.low, 109.76);
  assert.equal(level.high, 110.24);
  assert.ok(level.engineZoneQuality.total > 0);
});

test('Engine zone score penalizes invalidated locations', () => {
  const active = scoreEngineZone({ departureATR:2, touches:3, timeframe:'4H', low:100, high:101, status:'ACTIVE' });
  const broken = scoreEngineZone({ departureATR:2, touches:3, timeframe:'4H', low:100, high:101, status:'BROKEN' });
  assert.ok(active.total > broken.total);
  assert.equal(broken.total, 0);
});


test('Engine location score does not mistake simple visits for confirmed reactions', () => {
  const visited = scoreEngineZone({ low:99, high:101, atr:2, departureATR:1, pivotTouches:2, touches:4, reactionTouches:0, mitigationCount:4, ageCandles:10, timeframe:'4H', status:'TESTING' });
  assert.equal(visited.components.observedReactions, 0);
});

test('non-engulfing directional rejection formations qualify only with completed-candle evidence', () => {
  for (const pattern of ['Hammer', 'Shooting Star', 'Pin Bar', 'Tweezer Top', 'Evening Star']) {
    const side = pattern === 'Hammer' ? 'BUY' : 'SELL';
    const score = scoreGeminiConfirmation({ side, priceAction: { rejection: { type: side === 'BUY' ? 'Bullish Rejection' : 'Bearish Rejection', confirmed: true, pattern } }, multiTimeframePriceAction:{timeframes:[{timeframe:'15M',candleClosed:true,direction:side === 'BUY' ? 'BULLISH' : 'BEARISH',evidence:['completed rejection candle']}] } });
    assert.equal(score.flags.rejection, true, `${pattern} should satisfy directional rejection`);
    assert.equal(score.flags.engulfing, false, `${pattern} must not be mislabelled as engulfing`);
    assert.equal(score.total, 25, `${pattern} should qualify through rejection evidence alone`);
  }
});

test('Gemini trader score combines its selected location, completed PA, MTF alignment and trade geometry', () => {
  const score = scoreGeminiTrader({
    side:'BUY', entry:100, sl:95, tp1:112,
    geminiReactionZones:[{id:'GZ1',type:'BULLISH_REACTION',direction:'Bullish',low:99,high:101,timeframe:'4H',owner:'GEMINI',verified4HOrigin:true}],
    priceAction:{rejection:{type:'Bullish Rejection',confirmed:true},displacement:{isDisplacement:true,confirmed:true,direction:'Bullish'}},
    multiTimeframePriceAction:{timeframes:[{timeframe:'1H',candleClosed:true,direction:'BULLISH',evidence:['bullish rejection']},{timeframe:'30M',candleClosed:true,direction:'BULLISH',evidence:['bullish displacement']}]},
  }, 1);
  assert.ok(score.total > 25);
  assert.equal(score.owner,'GEMINI');
  assert.equal(score.selectedLocationId,'GZ1');
  assert.equal(score.components.locationQuality,25);
  assert.equal(score.components.tradeGeometry,15);
  assert.match(score.meaning,/not a win probability/i);
});

test('Gemini confirmation and deterministic 60/40 hybrid score are separate', () => {
  const pa = scoreGeminiConfirmation({ side:'BUY', priceAction:{ rejection:true, engulfing:true }, multiTimeframePriceAction:{timeframes:[{timeframe:'15M',candleClosed:true,direction:'BULLISH',evidence:['completed candle']}] } });
  assert.equal(pa.total, 40);
  const final = calculateHybridSetupScore({ engineZoneScore:80, geminiConfirmationScore:70 });
  assert.equal(final.total, 76);
  assert.equal(final.engineWeight, 0.6);
});

test('Gemini cannot publish a trade using an invented or unmatched zone', () => {
  const result = evaluate({ gemini:{ status:'CONFIRMED', side:'BUY', entry:100, sl:95, tp1:112 }, engineIntelligence:{}, minRR:2 });
  assert.equal(result.technicalValidation.passed, false);
  assert.match(result.technicalValidation.issues.join(' '), /No active direction-aligned Gemini 4H reaction zone or eligible Engine structural location/);
  assert.equal(result.authority.finalTradeDecision, 'GEMINI_SUBJECT_TO_SYSTEM_RISK_VETO');
  assert.equal(result.signalOrigin, 'HYBRID');
  assert.equal(result.execution.orderSubmitted, false);
});

test('valid aligned Engine-zone trade passes technical geometry but still requires risk approval', () => {
  const intelligence = buildEngineIntelligence({ htfMap: engineMap });
  const result = evaluate({ gemini:{ status:'CONFIRMED', side:'BUY', entry:100, sl:95, tp1:112, priceAction:{ rejection:true, engulfing:true, displacement:{isDisplacement:true,direction:'Bullish'} } }, engineIntelligence:intelligence, minRR:2 });
  assert.equal(result.technicalValidation.passed, true);
  assert.equal(result.scoring.selectedZoneId, 'demand-1');
  assert.equal(result.scoring.finalHybrid.total, result.scoring.hybridValidation.total);
  assert.equal(result.scoring.legacyWeightedScore.total, Math.round(result.scoring.engineZoneQuality.total * 0.6 + result.scoring.geminiConfirmation.total * 0.4));
  assert.equal(result.riskApproval.approved, true);
  assert.equal(result.finalDecision.approved, true);
  assert.equal(result.finalDecision.status, 'CONFIRMED');
  assert.equal(result.execution.orderSubmitted, false);
});

test('malformed geometry is vetoed even with an Engine zone', () => {
  const intelligence = buildEngineIntelligence({ htfMap: engineMap });
  const result = evaluate({ gemini:{ status:'CONFIRMED', side:'BUY', entry:100, sl:102, tp1:110 }, engineIntelligence:intelligence });
  assert.equal(result.technicalValidation.passed, false);
});

test('Gemini must select the exact Engine location ID when it supplies one', () => {
  const intelligence = buildEngineIntelligence({ htfMap: engineMap });
  const result = evaluate({
    gemini: { status:'CONFIRMED', side:'BUY', entry:100, sl:95, tp1:112, selectedEngineZoneId:'supply-1', priceAction:{ rejection:{type:'Bullish Rejection'}, displacement:{isDisplacement:true} } },
    engineIntelligence: intelligence,
  });
  assert.equal(result.technicalValidation.passed, false);
  assert.match(result.technicalValidation.issues.join(' '), /selected a location\/opportunity ID/);
});


test('Hybrid never treats a WATCHING opportunity as an authoritative trade location', () => {
  const opportunity = {
    id: 'FVG_RETRACEMENT:FVG-WATCH', family: 'FVG_RETRACEMENT', side: 'Bullish', state: 'WATCHING',
    triggerConfirmed: false, owner: 'SMC_ENGINE',
    location: { id: 'FVG-WATCH', low: 99, high: 101, type: 'BULLISH_FVG', timeframe: '1H', status: 'ACTIVE' },
  };
  const intelligence = buildEngineIntelligence({ engineContext: { opportunityMap: { candidates: [opportunity], confirmed: [] } }, htfMap: {} });
  const result = evaluate({
    gemini: { status: 'CONFIRMED', side: 'BUY', entry: 100, sl: 95, tp1: 112, selectedEngineOpportunityId: opportunity.id, priceAction: { rejection: { type: 'Bullish Rejection', confirmed: true }, displacement: { isDisplacement: true, direction: 'Bullish' } } },
    engineIntelligence: intelligence,
  });
  assert.equal(result.technicalValidation.passed, false);
  assert.equal(result.scoring.selectedOpportunityId, null);
  assert.match(result.technicalValidation.issues.join(' '), /missing, direction-misaligned, invalid/);
});

test('a numeric Gemini confidence claim without observed price-action evidence scores zero', () => {
  const score = scoreGeminiConfirmation({ priceActionConfirmationScore:99, confirmationScore:100 });
  assert.equal(score.total, 0);
  const intelligence = buildEngineIntelligence({ htfMap: engineMap });
  const result = evaluate({
    gemini:{status:'CONFIRMED',side:'BUY',entry:100,sl:95,tp1:112,priceActionConfirmationScore:99},
    engineIntelligence:intelligence,
  });
  assert.equal(result.technicalValidation.passed, false);
  assert.match(result.technicalValidation.issues.join(' '), /completed-candle price-action/);
});

test('Engine developing fallback candidates cannot authorize a trade', () => {
  const intelligence = buildEngineIntelligence({ htfMap: { zones:[
    {id:'fallback',type:'BULLISH_REACTION',direction:'Bullish',low:99,high:101,status:'DEVELOPING_CANDIDATE',candidateOnly:true,timeframe:'4H'}
  ] } });
  const result = evaluate({
    gemini:{status:'CONFIRMED',side:'BUY',entry:100,sl:95,tp1:112,priceAction:{rejection:{type:'Bullish Rejection'}}},
    engineIntelligence:intelligence,
  });
  assert.equal(result.technicalValidation.passed,false);
  assert.equal(result.scoring.engineZoneQuality.total,0);
});

test('missing hybrid score inputs remain UNRATED instead of coercing null to zero', () => {
  for (const input of [
    { engineZoneScore: null, geminiConfirmationScore: 40 },
    { engineZoneScore: 40, geminiConfirmationScore: null },
    { engineZoneScore: undefined, geminiConfirmationScore: 40 },
    { engineZoneScore: '', geminiConfirmationScore: 40 },
  ]) {
    const score = calculateHybridSetupScore(input);
    assert.equal(score.total, null);
    assert.equal(score.grade, 'UNRATED');
  }
});

test('market analysis score is numeric while waiting and does not authorize a trade', () => {
  const intelligence = buildEngineIntelligence({ htfMap: engineMap, livePrice: 104 });
  const result = evaluate({ gemini: { status:'WAITING', side:'NEUTRAL' }, engineIntelligence: intelligence, livePrice:104 });
  assert.equal(Number.isFinite(result.scoring.legacyWeightedScore.total), true);
  assert.equal(result.scoring.hybridValidation.total, null);
  assert.equal(result.scoring.scoreType, 'GEMINI_TRADER_PRICE_ACTION_SETUP_QUALITY_NOT_WIN_PROBABILITY');
  assert.equal(result.technicalValidation.passed, false);
  assert.equal(result.scoring.geminiConfirmation.total, 0);
});

test('Engine intelligence includes deterministic live price-to-zone state for Gemini and Hybrid', () => {
  const intelligence = buildEngineIntelligence({
    htfMap: { zones: [{ id: 'DEMAND-1', type: 'BULLISH_REACTION', low: 100, high: 105 }] },
    livePrice: 102,
  });
  assert.equal(intelligence.priceZoneIntelligence.overallState, 'INSIDE_ENGINE_ZONE');
  assert.equal(intelligence.priceZoneIntelligence.zones[0].zoneId, 'DEMAND-1');
});

test('Hybrid authoritative location mirrors the exact Engine reaction-zone geometry shown on the chart', () => {
  const intelligence = buildEngineIntelligence({ htfMap: engineMap, livePrice: 100 });
  const result = evaluate({ gemini: { status: 'WAITING', side: 'NEUTRAL' }, engineIntelligence: intelligence, livePrice: 100 });
  const location = result.scoring.authoritativeLocation;
  assert.ok(location);
  assert.equal(location.id, 'demand-1');
  assert.equal(location.low, 99);
  assert.equal(location.high, 101);
  assert.equal(location.direction, 'Bullish');
  assert.equal(location.owner, 'SMC_ENGINE');
});

test('Hybrid can validate Gemini confirmation at an exact Engine-owned non-reaction opportunity location', () => {
  const opportunity = {
    id: 'FVG_RETRACEMENT:FVG-42', family: 'FVG_RETRACEMENT', side: 'Bullish', state: 'CONFIRMED',
    triggerConfirmed: true, owner: 'SMC_ENGINE',
    location: { id: 'FVG-42', low: 99, high: 101, type: 'BULLISH_FVG', timeframe: '4H', status: 'ACTIVE', departureATR: 2, pivotTouches: 2, ageCandles: 2, atr: 1 },
  };
  const intelligence = buildEngineIntelligence({ engineContext: { opportunityMap: { candidates: [opportunity], confirmed: [] } }, htfMap: {} });
  const result = evaluate({
    gemini: { status: 'CONFIRMED', side: 'BUY', entry: 100, sl: 95, tp1: 112, selectedEngineOpportunityId: opportunity.id, priceAction: { rejection: { type: 'Bullish Rejection', confirmed: true }, displacement: { isDisplacement: true, direction: 'Bullish' }, structureShift: { type: 'BOS', direction: 'Bullish' } } },
    engineIntelligence: intelligence, minRR: 2, minHybridScore: 60,
  });
  assert.equal(result.technicalValidation.passed, true, result.technicalValidation.issues.join('; '));
  assert.equal(result.scoring.selectedOpportunityId, opportunity.id);
  assert.equal(result.scoring.selectedOpportunityFamily, 'FVG_RETRACEMENT');
});


test('Hybrid final decision remains WAITING when market risk/reward gates fail', () => {
  const intelligence = buildEngineIntelligence({ htfMap: engineMap });
  const result = evaluate({
    gemini: { status:'CONFIRMED', side:'BUY', entry:100, sl:95, tp1:108, selectedEngineZoneId:'demand-1', priceAction:{ rejection:{type:'Bullish Rejection',confirmed:true}, displacement:{isDisplacement:true,direction:'Bullish'} } },
    engineIntelligence: intelligence, minRR:2,
  });
  assert.equal(result.technicalValidation.passed, false);
  assert.equal(result.riskApproval.approved, false);
  assert.equal(result.finalDecision.approved, false);
  assert.equal(result.finalDecision.status, 'WAITING');
  assert.ok(result.riskApproval.issues.length > 0);
});

test('Hybrid final decision cannot be CONFIRMED when Gemini has not confirmed', () => {
  const intelligence = buildEngineIntelligence({ htfMap: engineMap });
  const result = evaluate({
    gemini: { status:'TESTING', side:'BUY', entry:100, sl:95, tp1:112, selectedEngineZoneId:'demand-1', priceAction:{ rejection:{type:'Bullish Rejection',confirmed:true}, displacement:{isDisplacement:true,direction:'Bullish'} } },
    engineIntelligence: intelligence, minRR:2,
  });
  assert.equal(result.finalDecision.approved, false);
  assert.equal(result.finalDecision.status, 'WAITING');
  assert.equal(result.finalDecision.gates.geminiConfirmed, false);
});

test('scanner publication predicate fails closed unless every Hybrid and risk gate explicitly passes', async () => {
  const { isHybridPublicationApproved } = await import('./hybridTrader.js');
  const approved = { finalDecision: { status: 'CONFIRMED', approved: true }, technicalValidation: { passed: true }, riskApproval: { approved: true } };
  assert.equal(isHybridPublicationApproved(approved), true);
  assert.equal(isHybridPublicationApproved({ ...approved, riskApproval: { approved: false } }), false);
  assert.equal(isHybridPublicationApproved({ ...approved, technicalValidation: { passed: false } }), false);
  assert.equal(isHybridPublicationApproved({ ...approved, finalDecision: { status: 'WAITING', approved: true } }), false);
  assert.equal(isHybridPublicationApproved({ finalDecision: { approved: true } }), false);
});

test('optional account risk checks calculate size and veto excessive portfolio exposure', () => {
  const intelligence = buildEngineIntelligence({ htfMap: engineMap });
  const base = { gemini: { symbol:'EURUSD', status:'CONFIRMED', side:'BUY', entry:100, sl:95, tp1:112, priceAction:{ rejection:true, engulfing:true, displacement:{isDisplacement:true,direction:'Bullish'} } }, engineIntelligence:intelligence, minRR:2 };
  const passing = evaluate({ ...base, accountRisk: { equity:10000, riskPercent:1, tickSize:0.01, tickValuePerLot:1, lotStep:0.01, openPositions:[], maxOpenRiskPercent:3 } });
  assert.equal(passing.riskApproval.accountRisk.status, 'PASSED');
  assert.equal(passing.riskApproval.accountRisk.positionSize.allowed, true);
  assert.equal(passing.finalDecision.approved, true);
  const blocked = evaluate({ ...base, accountRisk: { equity:10000, riskPercent:2, tickSize:0.01, tickValuePerLot:1, lotStep:0.01, openPositions:[{symbol:'GBPUSD',riskPercent:2}], maxOpenRiskPercent:3 } });
  assert.equal(blocked.riskApproval.accountRisk.status, 'BLOCKED');
  assert.equal(blocked.finalDecision.approved, false);
  assert.equal(blocked.finalDecision.status, 'WAITING');
});

test('malformed supplied account-risk data blocks confirmation rather than being ignored', () => {
  const intelligence = buildEngineIntelligence({ htfMap: engineMap });
  const result = evaluate({ gemini:{ symbol:'EURUSD', status:'CONFIRMED', side:'BUY', entry:100, sl:95, tp1:112, priceAction:{ rejection:true, engulfing:true } }, engineIntelligence:intelligence, accountRisk:{ equity:10000, riskPercent:1 } });
  assert.equal(result.riskApproval.accountRisk.status, 'BLOCKED');
  assert.equal(result.finalDecision.approved, false);
});

test('confirmed completed-candle rejection may anchor a bounded entry just beyond its Engine zone', () => {
  const intelligence = buildEngineIntelligence({ htfMap: engineMap });
  const result = evaluate({
    gemini: { status:'CONFIRMED', side:'BUY', entry:101.5, sl:96, tp1:112.5,
      priceAction:{ rejection:{type:'Bullish Rejection',confirmed:true}, engulfing:{type:'Bullish Engulfing',confirmed:true} } },
    engineIntelligence:intelligence, minRR:2, minHybridScore:40,
  });
  assert.equal(result.technicalValidation.passed, true);
  assert.equal(result.scoring.selectedZoneId, 'demand-1');
  assert.equal(result.locationValidation.method, 'COMPLETED_CANDLE_REACTION_EXTENSION');
  assert.equal(result.evaluationDiagnostics.stages.find(x => x.stage === 'ENGINE_LOCATION').status, 'PASSED');
});

test('Gemini can trade from an Engine-mapped support/resistance, OB, breaker or FVG location without requiring an Engine reaction-zone candidate', () => {
  const intelligence = buildEngineIntelligence({ engineContext:{
    orderBlocks:[{id:'ENGINE-BULL-OB-1',type:'BULLISH_OB',direction:'Bullish',low:99,high:101,timeframe:'1H',status:'ACTIVE'}],
    breakers:[{id:'ENGINE-BULL-BB-1',type:'BULLISH_BREAKER',direction:'Bullish',low:98,high:100,timeframe:'1H',status:'ACTIVE'}],
    fvgs:[{id:'ENGINE-BULL-FVG-1',type:'BULLISH_FVG',direction:'Bullish',low:100,high:102,timeframe:'1H',status:'ACTIVE'}],
    marketLocations:{supportResistance:[{id:'ENGINE-SUPPORT-1',type:'SUPPORT',direction:'Bullish',low:99,high:100,status:'ACTIVE'}]},
  }});
  const result = evaluate({
    gemini:{status:'CONFIRMED',side:'BUY',selectedLocationId:'ENGINE-BULL-OB-1',locationOwner:'SMC_ENGINE',entry:100,sl:95,tp1:112,priceAction:{rejection:{type:'Bullish Rejection',confirmed:true},displacement:{isDisplacement:true,confirmed:true,direction:'Bullish'}}},
    engineIntelligence:intelligence,livePrice:100,minRR:2,minHybridScore:40,
  });
  assert.equal(result.technicalValidation.passed,true);
  assert.equal(result.locationValidation.owner,'SMC_ENGINE');
  assert.equal(result.locationValidation.selectedLocationId,'ENGINE-BULL-OB-1');
});

test('Gemini can select and trade from its own validated 4H reaction zone without an Engine reaction zone', () => {
  const intelligence = buildEngineIntelligence({ htfMap: { zones: [], supportResistance: [] } });
  const geminiZone = { id:'GEMINI-DEMAND-4H-1', type:'BULLISH_REACTION', direction:'Bullish', low:99, high:101, timeframe:'4H', status:'ACTIVE', owner:'GEMINI', source:'GEMINI' };
  const result = evaluate({
    gemini: { status:'CONFIRMED', side:'BUY', selectedLocationId:geminiZone.id, selectedGeminiZoneId:geminiZone.id, locationOwner:'GEMINI', geminiReactionZones:[geminiZone], entry:100, sl:95, tp1:112, priceAction:{ rejection:{type:'Bullish Rejection',confirmed:true}, displacement:{isDisplacement:true,confirmed:true,direction:'Bullish'} } },
    engineIntelligence:intelligence, livePrice:100, minRR:2, minHybridScore:40,
  });
  assert.equal(result.technicalValidation.passed, true);
  assert.equal(result.locationValidation.matched, true);
  assert.equal(result.locationValidation.owner, 'GEMINI');
  assert.equal(result.scoring.selectedGeminiZoneId, geminiZone.id);
  assert.equal(result.finalDecision.owner, 'GEMINI');
});

test('bounded location extension still rejects entries too far beyond the Engine zone', () => {
  const intelligence = buildEngineIntelligence({ htfMap: engineMap });
  const result = evaluate({
    gemini: { status:'CONFIRMED', side:'BUY', entry:102.1, sl:96, tp1:114.3,
      priceAction:{ rejection:{type:'Bullish Rejection',confirmed:true}, engulfing:{type:'Bullish Engulfing',confirmed:true} } },
    engineIntelligence:intelligence, minRR:2,
  });
  assert.equal(result.technicalValidation.passed, false);
  assert.equal(result.locationValidation.matched, false);
});

test('one price-action evidence item cannot authorize an outside-zone entry', () => {
  const intelligence = buildEngineIntelligence({ htfMap: engineMap });
  const result = evaluate({
    gemini: { status:'CONFIRMED', side:'BUY', entry:101.5, sl:96, tp1:112.5,
      priceAction:{ rejection:{type:'Bullish Rejection',confirmed:true} } },
    engineIntelligence:intelligence, minRR:2,
  });
  assert.equal(result.technicalValidation.passed, false);
  assert.equal(result.locationValidation.matched, false);
});

test('Hybrid evaluation exposes stage-by-stage reasons without weakening risk gates', () => {
  const intelligence = buildEngineIntelligence({ htfMap: engineMap });
  const result = evaluate({ gemini:{status:'WAITING',side:'NEUTRAL'}, engineIntelligence:intelligence });
  const stages = result.evaluationDiagnostics.stages.map(x => x.stage);
  assert.deepEqual(stages, ['ENGINE_OPPORTUNITY','GEMINI','ENGINE_LOCATION','TECHNICAL_HYBRID','MARKET_RISK','ACCOUNT_RISK','HYBRID_VALIDATION','PUBLICATION']);
  assert.equal(result.finalDecision.approved, false);
  assert.equal(result.riskApproval.approved, false);
});

test('default Hybrid RR policy accepts 1.5R and 1.7R without requiring 2R', () => {
  const intelligence = buildEngineIntelligence({ htfMap: engineMap });
  for (const rr of [1.5, 1.7]) {
    const result = evaluate({
      gemini: { status:'CONFIRMED', side:'BUY', entry:100, sl:95, tp1:100 + 5 * rr,
        priceAction:{ rejection:{type:'Bullish Rejection',confirmed:true}, displacement:{isDisplacement:true,direction:'Bullish',confirmed:true}, retest:{type:'Bullish Retest',confirmed:true} } },
      engineIntelligence: intelligence,
    });
    assert.equal(result.technicalValidation.passed, true, `${rr}R should pass technical RR validation`);
    assert.equal(result.riskApproval.approved, true, `${rr}R should pass market risk validation`);
    assert.equal(result.finalDecision.approved, true, `${rr}R should be eligible for publication`);
  }
});

test('default Hybrid RR policy rejects exactly 1R and below', () => {
  const intelligence = buildEngineIntelligence({ htfMap: engineMap });
  for (const rr of [1, 0.9]) {
    const result = evaluate({
      gemini: { status:'CONFIRMED', side:'BUY', entry:100, sl:95, tp1:100 + 5 * rr,
        priceAction:{ rejection:{type:'Bullish Rejection',confirmed:true}, displacement:{isDisplacement:true,direction:'Bullish',confirmed:true} } },
      engineIntelligence: intelligence,
    });
    assert.equal(result.finalDecision.approved, false, `${rr}R must be rejected`);
    assert.ok(result.riskApproval.issues.some(x => /reward\/risk/.test(x)));
  }
});

test('Hybrid accepts every executable TP1 RR above 1R when no higher minimum is configured', () => {
  const intelligence = buildEngineIntelligence({ htfMap: engineMap });
  for (const rr of [1.0001, 1.01, 1.1, 1.5, 1.7, 1.99]) {
    const result = evaluate({
      gemini: { status:'CONFIRMED', side:'BUY', entry:100, sl:95, tp1:100 + 5 * rr,
        priceAction:{ rejection:{ type:'Bullish Rejection', confirmed:true }, engulfing:true,
          displacement:{ isDisplacement:true, direction:'Bullish' } } },
      engineIntelligence: intelligence,
    });
    assert.equal(result.riskApproval.approved, true, `${rr}R should pass Hybrid risk gate: ${result.riskApproval.issues.join('; ')}`);
    assert.equal(result.finalDecision.approved, true, `${rr}R should be publishable when all other gates pass`);
  }
});

test('Hybrid rejects exactly 1R and sub-1R even when all other evidence is present', () => {
  const intelligence = buildEngineIntelligence({ htfMap: engineMap });
  for (const rr of [1, 0.99]) {
    const result = evaluate({
      gemini: { status:'CONFIRMED', side:'BUY', entry:100, sl:95, tp1:100 + 5 * rr,
        priceAction:{ rejection:{ type:'Bullish Rejection', confirmed:true }, engulfing:true,
          displacement:{ isDisplacement:true, direction:'Bullish' } } },
      engineIntelligence: intelligence,
    });
    assert.equal(result.riskApproval.approved, false, `${rr}R must fail`);
    assert.ok(result.evaluationDiagnostics.stages.find(x => x.stage === 'MARKET_RISK').status === 'BLOCKED');
  }
});


test('Gemini PA score is zero when price-action flags have no aligned completed-candle evidence', () => {
  const score = scoreGeminiConfirmation({ side:'SELL', priceAction:{ rejection:{type:'Bearish Rejection',confirmed:true}, displacement:{isDisplacement:true} } });
  assert.equal(score.total, 0);
  assert.equal(score.evidenceStatus, 'NO_ALIGNED_COMPLETED_CANDLE');
});

test('Gemini trader score credits an Engine structural location selected by Gemini without importing Engine quality points', () => {
  const selectedLocation = { id:'ENGINE-RES-1', type:'RESISTANCE', direction:'Bearish', low:109, high:111, owner:'SMC_ENGINE', timeframe:'4H' };
  const score = scoreGeminiTrader({ side:'SELL', entry:110, sl:112, tp1:106, priceAction:{rejection:{type:'Bearish Rejection',confirmed:true}}, multiTimeframePriceAction:{timeframes:[{timeframe:'15M',candleClosed:true,direction:'BEARISH',evidence:['completed rejection']}] } }, 1, {selectedLocation});
  assert.equal(score.selectedLocationId, 'ENGINE-RES-1');
  assert.equal(score.selectedLocationOwner, 'SMC_ENGINE');
  assert.equal(score.components.locationQuality, 25);
});

test('Hybrid vetoes a Gemini proposal when independent candle verification fails', () => {
  const intelligence = buildEngineIntelligence({ htfMap:engineMap });
  const result = evaluate({ gemini:{status:'CONFIRMED',side:'BUY',entry:100,sl:95,tp1:112,selectedEngineZoneId:'demand-1',candleVerification:{passed:false,reasons:['No completed trigger candle']},priceAction:{rejection:{type:'Bullish Rejection',confirmed:true},displacement:{isDisplacement:true,direction:'Bullish'}}}, engineIntelligence:intelligence });
  assert.equal(result.technicalValidation.passed,false);
  assert.match(result.technicalValidation.issues.join(' '),/Independent completed-candle verification did not pass/);
});
