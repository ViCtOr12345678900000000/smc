import test from 'node:test';
import assert from 'node:assert/strict';
import { AnalysisGate } from '../src/services/analysisGate.js';

test('Gemini gate caches identical context and avoids duplicate calls', () => {
  let now = 1000; const gate = new AnalysisGate({ cooldownMs: 100, cacheTtlMs: 500, now: () => now });
  const input = { instrument: 'XAUUSD', timeframe: '15m', evidence: [{ id: 'E1' }] };
  const first = gate.check(input); assert.equal(first.allowed, true);
  gate.store(first.key, first.fingerprint, { ok: true });
  const second = gate.check(input); assert.equal(second.reason, 'IDENTICAL_CONTEXT_CACHED'); assert.deepEqual(second.cachedResult, { ok: true });
});

test('Gemini gate throttles changed context until cooldown expires, unless explicitly forced', () => {
  let now = 1000; const gate = new AnalysisGate({ cooldownMs: 100, now: () => now });
  const first = gate.check({ instrument: 'BTCUSD', timeframe: '5m', value: 1 }); assert.equal(first.allowed, true);
  assert.equal(gate.check({ instrument: 'BTCUSD', timeframe: '5m', value: 2 }).reason, 'MARKET_ANALYSIS_COOLDOWN');
  assert.equal(gate.check({ instrument: 'BTCUSD', timeframe: '5m', value: 2 }, { force: true }).allowed, true);
  now += 101; assert.equal(gate.check({ instrument: 'BTCUSD', timeframe: '5m', value: 3 }).allowed, true);
});
