import test from 'node:test';
import assert from 'node:assert/strict';
import { coalesceAnalysisRequest, activeAnalysisCount } from './analysisCoordinator.js';

function response() {
  const listeners = {};
  return {
    statusCode: 200, headersSent: false, writableEnded: false, body: null,
    on(name, fn) { listeners[name] = fn; return this; },
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; this.headersSent = true; this.writableEnded = true; return this; },
    end() { this.headersSent = true; this.writableEnded = true; return this; },
    listeners,
  };
}

test('concurrent manual and event analysis requests for one symbol share one result', async () => {
  const req = { method: 'GET', params: { symbol: 'XAUUSD' } };
  const first = response(), second = response();
  let nextCalls = 0;
  coalesceAnalysisRequest(req, first, () => { nextCalls++; });
  coalesceAnalysisRequest(req, second, () => { nextCalls++; });
  assert.equal(nextCalls, 1);
  assert.equal(activeAnalysisCount(), 1);
  first.status(201).json({ status: 'CONFIRMED', entry: 2000 });
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(second.body, { status: 'CONFIRMED', entry: 2000 });
  assert.equal(second.statusCode, 201);
  assert.equal(activeAnalysisCount(), 0);
});

test('different instruments do not block each other', () => {
  const first = response(), second = response();
  let calls = 0;
  coalesceAnalysisRequest({ method: 'GET', params: { symbol: 'XAUUSD' } }, first, () => calls++);
  coalesceAnalysisRequest({ method: 'GET', params: { symbol: 'BTCUSD' } }, second, () => calls++);
  assert.equal(calls, 2);
  first.json({ ok: true }); second.json({ ok: true });
});


test('mounted middleware resolves symbol from the analysis route path', async () => {
  const first = response(), second = response();
  let calls = 0;
  coalesceAnalysisRequest({ method: 'GET', path: '/XAUUSD', params: {} }, first, () => calls++);
  coalesceAnalysisRequest({ method: 'GET', path: '/XAUUSD', params: {} }, second, () => calls++);
  assert.equal(calls, 1);
  first.json({ status: 'WAITING' });
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(second.body, { status: 'WAITING' });
});

test('forced event refresh waits for an in-flight manual request then runs fresh analysis', async () => {
  const first = response(), second = response();
  let firstRuns = 0, secondRuns = 0;
  coalesceAnalysisRequest({ method: 'GET', params: { symbol: 'EURUSD' }, query: {} }, first, () => firstRuns++);
  coalesceAnalysisRequest({ method: 'GET', params: { symbol: 'EURUSD' }, query: { refresh: '1' } }, second, () => secondRuns++);
  assert.equal(firstRuns, 1);
  assert.equal(secondRuns, 0);
  first.json({ status: 'WAITING', cached: true });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(secondRuns, 1);
  assert.equal(second.body, null);
  second.json({ status: 'CONFIRMED', cached: false });
  assert.equal(activeAnalysisCount(), 0);
});
