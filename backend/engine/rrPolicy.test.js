import test from 'node:test';
import assert from 'node:assert/strict';
import { scoreSetup } from './scoring.js';
import { determineStatus } from './confirmation.js';

test('Engine score is normalized to 100 with the same relative 75-point release bar', () => {
  const result = scoreSetup({ htfContext:2, srLocation:2, structure:2, liquidity:2, obFvg:2, displacement:2, candleConfirmation:2, ltfConfirmation:2, targetSpace:2, rrQuality:2 });
  assert.equal(result.total, 100);
  assert.equal(result.max, 100);
  assert.equal(result.isValid, true);
  assert.equal(result.breakdown.htfContext, 10);
});

test('RR strictly above 1R is eligible; 1R and below are not', () => {
  const base = { inZone:true, rejection:true, entryModel:'Reaction rejection', score:{total:80,grade:'A'}, invalidationPrice:90, currentPrice:100, direction:'Bullish' };
  assert.equal(determineStatus({...base, rr:1.01}).status, 'CONFIRMED');
  assert.equal(determineStatus({...base, rr:1.5}).status, 'CONFIRMED');
  assert.equal(determineStatus({...base, rr:1.7}).status, 'CONFIRMED');
  assert.equal(determineStatus({...base, rr:1}).status, 'TESTING');
  assert.equal(determineStatus({...base, rr:0.9}).status, 'TESTING');
});
