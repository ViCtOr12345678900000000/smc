import test from 'node:test';
import assert from 'node:assert/strict';
import { confirmedSetupBlockReason, publishConfirmedGeminiSignal } from './confirmedPublication.js';

const ok = { symbol: 'XAGUSD', side: 'BUY', validatedStatus: 'CONFIRMED', probability: 62, structuralFailures: [] };
const pub = async s => ({ published: s.symbol });

test('block: a 45% CONFIRMED setup is blocked', () => {
  assert.match(confirmedSetupBlockReason({ ...ok, probability: 45 }), /under 50%/);
});
test('block: any structural failure blocks, even at a high probability', () => {
  assert.match(confirmedSetupBlockReason({ ...ok, probability: 62, structuralFailures: ['NO CONFIRMATION CANDLE'] }), /structural failure/);
});
test('allow: a clean setup at 62% is not blocked', () => {
  assert.equal(confirmedSetupBlockReason(ok), null);
});
test('allow: a missing probability does not block on its own', () => {
  assert.equal(confirmedSetupBlockReason({ ...ok, probability: undefined }), null);
});
test('publish: a blocked setup never reaches the publisher', async () => {
  assert.equal(await publishConfirmedGeminiSignal({ ...ok, probability: 45 }, pub), false);
});
test('publish: a clean confirmed setup reaches the publisher', async () => {
  assert.deepEqual(await publishConfirmedGeminiSignal(ok, pub), { published: 'XAGUSD' });
});
