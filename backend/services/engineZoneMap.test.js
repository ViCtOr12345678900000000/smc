import test from 'node:test';
import assert from 'node:assert/strict';
import { compactEngineZoneMap } from './gemini.js';

test('Gemini receives only active Engine-owned zones with exact IDs and boundaries', () => {
  const map = compactEngineZoneMap({
    REACTION: [
      { id: 'bull-1', low: 100, high: 105, currentType: 'BULLISH_REACTION', lifecycle: 'ACTIVE' },
      { id: 'old-1', low: 90, high: 95, currentType: 'BULLISH_REACTION', lifecycle: 'BROKEN' },
    ],
    SUPPORT_RESISTANCE: [{ id: 'sr-1', price: 110, type: 'RESISTANCE', tf: '1D' }],
    ORDER_BLOCK: [{ id: 'ob-1', low: 98, high: 99, type: 'BEARISH_OB' }],
    FVG: [{ id: 'fvg-1', low: 106, high: 108, type: 'BULLISH_FVG' }],
  });
  assert.deepEqual(map.REACTION.map(z => z.id), ['bull-1']);
  assert.equal(map.REACTION[0].low, 100);
  assert.equal(map.REACTION[0].high, 105);
  assert.equal(map.SUPPORT_RESISTANCE[0].id, 'sr-1');
  assert.equal(map.ORDER_BLOCK[0].id, 'ob-1');
  assert.equal(map.FVG[0].id, 'fvg-1');
  assert.equal(map.REACTION[0].owner, 'ENGINE');
});

test('flipped Engine zones retain current direction for retest interpretation', () => {
  const map = compactEngineZoneMap({ REACTION: [{ id: 'flip-1', low: 10, high: 12, direction: 'Bullish', currentType: 'BEARISH_REACTION', lifecycle: 'FLIPPED' }] });
  assert.equal(map.REACTION[0].direction, 'Bearish');
  assert.equal(map.REACTION[0].lifecycle, 'FLIPPED');
});

test('Gemini zone map excludes fully mitigated zones even when lifecycle says ACTIVE', () => {
  const map = compactEngineZoneMap({
    ORDER_BLOCK: [
      { id:'fresh-ob', low:100, high:102, lifecycle:'ACTIVE', mitigationStatus:'UNMITIGATED' },
      { id:'used-ob', low:98, high:99, lifecycle:'ACTIVE', mitigationStatus:'FULLY_MITIGATED' },
    ],
    FVG: [{ id:'mitigated-fvg', low:103, high:105, status:'ACTIVE', mitigation:'MITIGATED' }],
  });
  assert.deepEqual(map.ORDER_BLOCK.map(z=>z.id), ['fresh-ob']);
  assert.deepEqual(map.FVG, []);
});
