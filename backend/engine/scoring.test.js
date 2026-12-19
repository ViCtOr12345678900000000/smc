import test from 'node:test';
import assert from 'node:assert/strict';
import { scoreInstitutionalSetup, gradeFromScore } from './scoring.js';

test('institutional score is weighted to exactly twenty points for a complete aligned setup', () => {
  const result = scoreInstitutionalSetup({
    htfAligned:true, htfKnown:true, regime:{regime:'TRENDING_BEARISH',directionalBias:'BEARISH'}, direction:'Bearish',
    structureAligned:true, structurePresent:true, sweep:true, sweepReversal:true,
    breaker:true, orderBlock:true, fvg:true, displacement:true, entryConfirmed:true, targetSpace:true, rr:2.5,
  });
  assert.equal(result.total,20);
  assert.equal(result.grade,'A+');
  assert.equal(result.isValid,true);
});

test('conflicting higher-timeframe bias and weak evidence cannot reach qualification threshold', () => {
  const result = scoreInstitutionalSetup({
    htfAligned:false, htfKnown:true, regime:{regime:'RANGING',directionalBias:'BULLISH'}, direction:'Bearish',
    structurePresent:false, sweep:false, breaker:false, orderBlock:false, fvg:false,
    displacement:false, entryConfirmed:true, targetSpace:false, rr:1.2,
  });
  assert.ok(result.total < 15);
  assert.equal(result.isValid,false);
});


test('unknown higher-timeframe alignment receives zero points and grades below 8 remain C', () => {
  const unknown = scoreInstitutionalSetup({
    htfAligned:false, htfKnown:false, regime:{regime:'RANGING'}, direction:'BULLISH',
  });
  assert.equal(unknown.breakdown.htfAlignment, 0);
  assert.equal(gradeFromScore(7), 'C');
});
