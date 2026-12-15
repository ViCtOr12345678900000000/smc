import test from 'node:test';
import assert from 'node:assert/strict';
import { geminiModelsFor, geminiKeysFor, geminiRoutingConfig, isQuotaExhaustion, describeGeminiFailure } from './geminiModelManager.js';

const envNames = ['GEMINI_MODELS_SCANNER','GEMINI_MODELS_ANALYSIS','GEMINI_MODELS','GEMINI_MODEL_SCANNER','GEMINI_MODEL_ANALYSIS','GEMINI_MODEL','GEMINI_API_KEYS_SCANNER','GEMINI_API_KEYS_ANALYSIS','GEMINI_API_KEY_SCANNER','GEMINI_API_KEY_ANALYSIS','GEMINI_API_KEY_SIGNALS','GEMINI_API_KEY'];
const saved = Object.fromEntries(envNames.map(k => [k, process.env[k]]));
function restore() { for (const k of envNames) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; } }

test('scanner and analysis have separate purpose-aware model defaults', () => {
  try {
    for (const k of envNames) delete process.env[k];
    assert.deepEqual(geminiModelsFor('scanner'), ['gemini-3.5-flash-lite','gemini-3.8-flash']);
    assert.deepEqual(geminiModelsFor('analysis'), ['gemini-3.8-flash','gemini-3.5-flash-lite']);
  } finally { restore(); }
});

test('configured model lists and preferred model are deduplicated in priority order', () => {
  try {
    process.env.GEMINI_MODELS_SCANNER = 'gemini-3.8-flash, gemini-3.5-flash-lite';
    assert.deepEqual(geminiModelsFor('scanner','gemini-3.8-flash'), ['gemini-3.8-flash','gemini-3.5-flash-lite']);
  } finally { restore(); }
});

test('separate API key pools support rotation across independently provisioned projects', () => {
  try {
    process.env.GEMINI_API_KEYS_SCANNER = 'scan-a,scan-b';
    process.env.GEMINI_API_KEY_SCANNER = 'scan-a';
    process.env.GEMINI_API_KEYS_ANALYSIS = 'analysis-a,analysis-b';
    process.env.GEMINI_API_KEY_ANALYSIS = 'analysis-a';
    process.env.GEMINI_API_KEY = 'legacy';
    assert.deepEqual(geminiKeysFor('scanner'), ['scan-a','scan-b','legacy']);
    assert.deepEqual(geminiKeysFor('analysis'), ['analysis-a','analysis-b','legacy']);
    assert.deepEqual(geminiRoutingConfig('scanner').keys, ['scan-a','scan-b','legacy']);
  } finally { restore(); }
});

test('quota exhaustion classifier distinguishes quota responses', () => {
  assert.equal(isQuotaExhaustion('Gemini 429 RESOURCE_EXHAUSTED quota exceeded'), true);
  assert.equal(isQuotaExhaustion('Invalid JSON response'), false);
});


test('quota errors identify whether scanner or analysis credentials need replacing', () => {
  const scanner = describeGeminiFailure('Gemini 429 RESOURCE_EXHAUSTED quota exceeded', 'scanner', ['scan-secret']);
  const analysis = describeGeminiFailure('Gemini 429 RESOURCE_EXHAUSTED quota exceeded', 'signals', ['analysis-secret']);
  assert.match(scanner, /GEMINI SCANNER QUOTA EXHAUSTED/);
  assert.match(scanner, /GEMINI_API_KEY_SCANNER/);
  assert.match(scanner, /ANALYSIS/);
  assert.doesNotMatch(scanner, /scan-secret/);
  assert.match(analysis, /GEMINI ANALYSIS QUOTA EXHAUSTED/);
  assert.match(analysis, /GEMINI_API_KEY_ANALYSIS/);
  assert.match(analysis, /SCANNER/);
});
