import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeDirection, isDirectionAligned } from './direction.js';

test('normalizes BUY/BULLISH and SELL/BEARISH in upper, lower and title case', () => {
  for (const value of ['BUY','buy','Buy','BULLISH','bullish','Bullish','BULL','bull','Long','UP']) assert.equal(normalizeDirection(value), 'BULLISH', value);
  for (const value of ['SELL','sell','Sell','BEARISH','bearish','Bearish','BEAR','bear','Short','DOWN']) assert.equal(normalizeDirection(value), 'BEARISH', value);
});

test('neutral is explicit and unknown/unavailable never becomes alignment', () => {
  for (const value of ['Neutral','NEUTRAL','neutral','flat','Sideways']) assert.equal(normalizeDirection(value), 'NEUTRAL');
  for (const value of [null,undefined,'','unknown','unavailable','n/a','none']) assert.equal(normalizeDirection(value), 'UNKNOWN');
  assert.equal(isDirectionAligned('BUY','BULLISH'), true);
  assert.equal(isDirectionAligned('SELL','BEARISH'), true);
  assert.equal(isDirectionAligned('BUY','BEARISH'), false);
  assert.equal(isDirectionAligned('BUY','UNKNOWN'), false);
  assert.equal(isDirectionAligned('BUY','NEUTRAL'), false);
});
