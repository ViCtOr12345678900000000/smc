import test from 'node:test';
import assert from 'node:assert/strict';
import { hasAllowedIndependentTrigger, qualifyGeminiPublication } from './publicationQualification.js';

test('Engine structural trigger classifications remain available as advisory context', () => {
  assert.equal(hasAllowedIndependentTrigger({ setupCategory:'BREAKER_BLOCK_RETEST', triggerConfirmed:true }), true);
  assert.equal(hasAllowedIndependentTrigger({ setupCategory:'UNKNOWN', triggerConfirmed:true }), false);
});

test('Gemini levels and score alone qualify a Gemini trade; Engine signal is not required', () => {
  const ai = { side:'BUY', entry:100, sl:98, tp1:104, tp2:106, score20:17 };
  const result = qualifyGeminiPublication({ ai, minRR:2, minScore:15 });
  assert.equal(result.pass, true);
  assert.deepEqual(result.levels, { side:'BUY', entry:100, sl:98, tp1:104, tp2:106, rr:2 });
});

test('Engine side, status, score and levels cannot veto or overwrite Gemini decision', () => {
  const ai = { side:'SELL', entry:205, sl:207, tp1:201, score20:18 };
  const result = qualifyGeminiPublication({ ai, engineSignal:{side:'BUY',status:'WAITING',score20:0,entry:100,sl:99,tp1:102}, engineContext:{marketRegime:{regime:'RANGING'}}, minRR:2, minScore:15 });
  assert.equal(result.pass, true);
  assert.deepEqual(result.levels, {side:'SELL',entry:205,sl:207,tp1:201,tp2:null,rr:2});
});

test('Gemini trade fails qualification for missing levels, wrong geometry, low RR or low Gemini score', () => {
  assert.equal(qualifyGeminiPublication({ai:{side:'BUY',score20:18},minRR:1.5,minScore:15}).pass,false);
  assert.equal(qualifyGeminiPublication({ai:{side:'BUY',entry:100,sl:101,tp1:104,score20:18}}).pass,false);
  assert.equal(qualifyGeminiPublication({ai:{side:'BUY',entry:100,sl:98,tp1:103,score20:18},minRR:2}).pass,false);
  assert.equal(qualifyGeminiPublication({ai:{side:'BUY',entry:100,sl:98,tp1:104,score20:14},minScore:15}).pass,false);
});

test('SELL geometry is independently validated using Gemini-proposed prices', () => {
  const result = qualifyGeminiPublication({ai:{side:'SELL',entry:100,sl:102,tp1:96,tp2:94,score20:18},minRR:2});
  assert.equal(result.pass,true);
  assert.equal(result.levels.entry,100);
  assert.equal(result.levels.sl,102);
  assert.equal(result.levels.tp1,96);
});
