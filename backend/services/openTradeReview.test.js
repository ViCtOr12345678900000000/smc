import test from 'node:test';
import assert from 'node:assert/strict';
import { decideAction, reviewTrackedSetup, formatReviewMessage, REVIEW_INTERVAL_MS, HEARTBEAT_MS } from './openTradeReview.js';

const buy = { id: 'T-BUY', symbol: 'BTCUSD', direction: 'BUY', entry: 100, sl: 98, tp1: 104, createdAt: new Date().toISOString() };
const ok = { thesis: 'STILL_VALID', holding: ['price respects the zone'], failing: [], summary: 'Holding.' };

test('decision: a BUY with a 4H flip to bearish suggests close or re-analysis', () => {
  assert.equal(decideAction({ trade: buy, livePrice: 101, htfBias: 'Bearish', thesis: 'STILL_VALID' }), 'CLOSE_OR_REANALYSE');
});
test('decision: a SELL with a 4H flip to bullish suggests close or re-analysis', () => {
  assert.equal(decideAction({ trade: { ...buy, direction: 'SELL', entry: 100, sl: 102, tp1: 96 }, livePrice: 99, htfBias: 'BULLISH', thesis: 'STILL_VALID' }), 'CLOSE_OR_REANALYSE');
});
test('decision: Gemini FAILED thesis suggests close or re-analysis even with 4H aligned', () => {
  assert.equal(decideAction({ trade: buy, livePrice: 101, htfBias: 'BULLISH', thesis: 'FAILED' }), 'CLOSE_OR_REANALYSE');
});
test('decision: weakening thesis or neutral 4H gives WARN', () => {
  assert.equal(decideAction({ trade: buy, livePrice: 101, htfBias: 'BULLISH', thesis: 'WEAKENED' }), 'WARN');
  assert.equal(decideAction({ trade: buy, livePrice: 101, htfBias: 'Neutral', thesis: 'STILL_VALID' }), 'WARN');
});
test('decision: price close to the stop gives WARN even if Gemini is positive', () => {
  assert.equal(decideAction({ trade: buy, livePrice: 98.3, htfBias: 'BULLISH', thesis: 'STILL_VALID' }), 'WARN');
});
test('decision: aligned 4H, valid thesis, price away from stop gives HOLD', () => {
  assert.equal(decideAction({ trade: buy, livePrice: 101, htfBias: 'BULLISH', thesis: 'STILL_VALID' }), 'HOLD');
});

test('review: first review sends a Telegram message immediately', async () => {
  const sent = []; const deps = { review: async () => ok, send: async m => sent.push(m), now: 1_000_000 };
  const r = await reviewTrackedSetup({ ...buy, id: 'A1' }, { livePrice: 101, htfBias: 'BULLISH' }, deps);
  assert.equal(r.sent, true); assert.equal(sent.length, 1); assert.match(sent[0], /OPEN TRADE CHECK/);
});
test('review: Gemini is not called again inside the 30-minute window', async () => {
  let calls = 0; const deps = { review: async () => { calls++; return ok; }, send: async () => {}, now: 1_000_000 };
  await reviewTrackedSetup({ ...buy, id: 'A2' }, { livePrice: 101, htfBias: 'BULLISH' }, deps);
  await reviewTrackedSetup({ ...buy, id: 'A2' }, { livePrice: 101, htfBias: 'BULLISH' }, { ...deps, now: 1_000_000 + REVIEW_INTERVAL_MS - 1 });
  assert.equal(calls, 1);
});
test('review: an unchanged action is not re-sent before the 3-hour heartbeat', async () => {
  const sent = []; const base = { review: async () => ok, send: async m => sent.push(m) };
  await reviewTrackedSetup({ ...buy, id: 'A3' }, { livePrice: 101, htfBias: 'BULLISH' }, { ...base, now: 1_000_000 });
  await reviewTrackedSetup({ ...buy, id: 'A3' }, { livePrice: 101, htfBias: 'BULLISH' }, { ...base, now: 1_000_000 + REVIEW_INTERVAL_MS + 1 });
  assert.equal(sent.length, 1);
  await reviewTrackedSetup({ ...buy, id: 'A3' }, { livePrice: 101, htfBias: 'BULLISH' }, { ...base, now: 1_000_000 + HEARTBEAT_MS + 1 });
  assert.equal(sent.length, 2);
});
test('review: a change of action is sent straight away', async () => {
  const sent = []; const base = { review: async () => ok, send: async m => sent.push(m) };
  await reviewTrackedSetup({ ...buy, id: 'A4' }, { livePrice: 101, htfBias: 'BULLISH' }, { ...base, now: 1_000_000 });
  const r = await reviewTrackedSetup({ ...buy, id: 'A4' }, { livePrice: 101, htfBias: 'BEARISH' }, { ...base, now: 1_000_000 + REVIEW_INTERVAL_MS + 1 });
  assert.equal(r.action, 'CLOSE_OR_REANALYSE'); assert.equal(sent.length, 2); assert.match(sent[1], /CLOSE OR RE-ANALYSE/);
});
test('review: if Gemini is unavailable the code checks still decide and the message says so', async () => {
  const sent = [];
  const r = await reviewTrackedSetup({ ...buy, id: 'A5' }, { livePrice: 101, htfBias: 'BEARISH' },
    { review: async () => { throw new Error('quota'); }, send: async m => sent.push(m), now: 1_000_000 });
  assert.equal(r.action, 'CLOSE_OR_REANALYSE');
  assert.match(sent[0], /Gemini review unavailable/);
});
test('message: holding and failing reasons are both shown, and the 4H flip is listed as a failing fact', () => {
  const msg = formatReviewMessage({ trade: buy, action: 'CLOSE_OR_REANALYSE', review: { thesis: 'FAILED', holding: ['zone still respected earlier'], failing: [], summary: 'x' }, facts: ['4H trend is BEARISH against this BUY'], livePrice: 99, openedAt: buy.createdAt });
  assert.match(msg, /Still holding because/); assert.match(msg, /4H trend is BEARISH against this BUY/);
});
