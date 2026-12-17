import test from 'node:test';
import assert from 'node:assert/strict';
import { buildEngineFramework, buildGeminiFramework, buildConfluence } from './analysisFramework.js';

test('Engine report always exposes all 12 analytical sections and preserves normalized 100-point score', () => {
  const r = buildEngineFramework({ direction:'Bearish', score20:14, scoreBreakdown:{structure:3}, analysis:{ marketBias:'Bearish', keyZones:[{type:'SUPPLY',low:10,high:11}], setup:'FVG_RETRACEMENT', confirmation:{observed:['closed bearish candle'],missing:['retest not yet seen']}, classification:'DEVELOPING', decision:'WAIT', entry:null, sl:null, tp1:null, tp2:null, riskReward:null, invalidation:'close above supply' } }, {symbol:'XAUUSD',tf:'4H',livePrice:10.5});
  for (const k of ['marketBias','keyZones','setup','confirmation','score','classification','decision','entry','sl','tp1','tp2','tp3','riskToReward','invalidation']) assert.ok(k in r, `missing ${k}`);
  assert.equal(r.score.total,70); assert.equal(r.score.max,100); assert.equal(r.decision,'WAIT'); assert.equal(r.entry,null);
});

test('Gemini report is built independently from Gemini-native fields', () => {
  const r = buildGeminiFramework({ direction:'Bullish', validatedStatus:'TESTING', score20:13, independentEvidence:['sweep'], missingConditions:['await close'], entry:null, sl:null, tp1:null, invalidation:'close below demand' }, {symbol:'XAUUSD',tf:'1H'});
  assert.equal(r.analyst,'GEMINI'); assert.equal(r.marketBias,'Bullish'); assert.equal(r.score.total,65); assert.equal(r.confirmation.confirmed[0],'sweep'); assert.equal(r.decision,'WAIT');
});

test('Confluence is advisory and distinguishes agreement, disagreement and individual confirmation', () => {
  const aligned = buildConfluence({status:'CONFIRMED',side:'BUY'},{status:'CONFIRMED',side:'BUY'});
  assert.equal(aligned.classification,'HIGH CONFLUENCE'); assert.equal(aligned.finalDecision,'BUY');
  const conflict = buildConfluence({status:'CONFIRMED',side:'BUY'},{status:'CONFIRMED',side:'SELL'});
  assert.equal(conflict.classification,'DIRECTIONAL CONFLICT'); assert.equal(conflict.finalDecision,'WAIT');
  assert.equal(buildConfluence({status:'CONFIRMED',side:'SELL'},{status:'WAITING'}).classification,'ENGINE-ONLY VALIDATED');
});

test('Gemini READY label is downgraded while execution is WAIT and geometry is missing', () => {
  const r = buildGeminiFramework({ direction:'Bearish', side:'SELL', validatedStatus:'TESTING', classification:'READY', score20:16,
    scoreBreakdown:{htfContext:2,srLocation:2,structure:1,liquidity:2,obFvg:1,displacement:1,candleConfirmation:2,ltfConfirmation:1,targetSpace:2,rrQuality:2},
    entry:null,sl:null,tp1:null,rr:null,finalDecision:'SELL' }, {symbol:'ETHUSD',tf:'4H'});
  assert.equal(r.marketBias,'Bearish');
  assert.equal(r.candidateDirection,'SELL');
  assert.equal(r.classification,'DEVELOPING');
  assert.equal(r.decision,'WAIT');
  assert.equal(r.score.total,70);
  assert.equal(r.score.breakdown.rrQuality,0);
  assert.equal(r.entry,null);
});

test('Gemini READY requires confirmed lifecycle and complete executable geometry', () => {
  const r = buildGeminiFramework({ side:'SELL', validatedStatus:'CONFIRMED', classification:'READY', score20:16, entry:100, sl:102, tp1:96, rr:2 }, {symbol:'ETHUSD',tf:'4H'});
  assert.equal(r.classification,'READY');
  assert.equal(r.decision,'SELL');
  assert.equal(r.entry,100);
});
