import test from 'node:test';
import assert from 'node:assert/strict';
import { keyFor } from './gemini.js';

const names = ['GEMINI_API_KEY_ANALYSIS','GEMINI_API_KEY_SIGNALS','GEMINI_API_KEY_SCANNER','GEMINI_API_KEY'];
const original = Object.fromEntries(names.map(k => [k, process.env[k]]));
function restore() { for (const k of names) { if (original[k] === undefined) delete process.env[k]; else process.env[k] = original[k]; } }

test('scanner and non-scanner Gemini operations use separate dedicated keys', () => {
  try {
    process.env.GEMINI_API_KEY_ANALYSIS = 'analysis-key';
    process.env.GEMINI_API_KEY_SIGNALS = 'legacy-analysis-key';
    process.env.GEMINI_API_KEY_SCANNER = 'scanner-key';
    process.env.GEMINI_API_KEY = 'legacy-key';
    assert.equal(keyFor('scanner'), 'scanner-key');
    assert.equal(keyFor('analysis'), 'analysis-key');
    assert.equal(keyFor('signals'), 'analysis-key');
    assert.equal(keyFor(undefined), 'analysis-key');
  } finally { restore(); }
});

test('legacy deployments retain fallback behaviour when dedicated keys are absent', () => {
  try {
    delete process.env.GEMINI_API_KEY_ANALYSIS;
    delete process.env.GEMINI_API_KEY_SIGNALS;
    process.env.GEMINI_API_KEY_SCANNER = 'scanner-key';
    process.env.GEMINI_API_KEY = 'legacy-key';
    assert.equal(keyFor('scanner'), 'scanner-key');
    assert.equal(keyFor('analysis'), 'legacy-key');
  } finally { restore(); }
});
