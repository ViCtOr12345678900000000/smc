import test from 'node:test';
import assert from 'node:assert/strict';
import { recordGeminiAttempt, getGeminiRuntimeStatus } from './geminiRuntimeStatus.js';

test('Gemini runtime status tracks scanner and analysis independently', () => {
  recordGeminiAttempt({ purpose: 'scanner', model: 'gemini-test', ok: false, error: '503 unavailable' });
  recordGeminiAttempt({ purpose: 'analysis', model: 'gemini-test', ok: true, durationMs: 120 });
  const status = getGeminiRuntimeStatus();
  assert.equal(status.status, 'PARTIAL');
  assert.equal(status.scanner.status, 'OFFLINE');
  assert.equal(status.analysis.status, 'ONLINE');
  assert.equal(status.scanner.lastError, '503 unavailable');
});
