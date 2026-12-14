import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const here = path.dirname(fileURLToPath(import.meta.url));
const read = (relative) => readFile(path.join(here, relative), 'utf8');

test('Gemini receives an independent raw feed, not the Engine verdict', async () => {
  const source = await read('../routes/analysis.js');
  assert.match(source, /interpretWithGemini\(geminiIndependentFeed,\s*geminiOpts\)/);
  assert.match(source, /systemResults:\{ENGINE:engineSystem,GEMINI:geminiSystem\}/);
  assert.doesNotMatch(source, /interpretWithGemini\(\s*\{[^}]*engineSignal/s);
});

test('Engine has its own publication path independent of Gemini availability', async () => {
  const source = await read('../routes/analysis.js');
  assert.match(source, /const engineSignal = engineCandidate\(/);
  assert.match(source, /if\(!settings\.geminiEnabled\)[\s\S]*?engineSignal/);
  assert.match(source, /Gemini is unavailable\. The independent SMC engine remains active\./);
});


test('Gemini prompt explicitly requires a separate bearish SELL opportunity scan', async () => {
  const source = await read('../services/gemini.js');
  assert.match(source, /MANDATORY TWO-SIDED OPPORTUNITY SCAN/);
  assert.match(source, /SELL-side opportunities/);
  assert.match(source, /Do not treat a bullish higher-timeframe bias as a reason to skip the SELL pass/);
  assert.match(source, /sellAssessment/);
});

test('background SMC Engine scanner runs every ten minutes without invoking Gemini', async () => {
  const server = await read('../server.js');
  const route = await read('../routes/analysis.js');
  assert.match(server, /BACKGROUND_SCANNER_INTERVAL_MS\s*=\s*10\s*\*\s*60\s*\*\s*1000/);
  assert.match(route, /buildIndependentScannerResults\(\{\s*cryptoOnly,\s*includeGemini:\s*false\s*\}\)/);
});

test('interactive scanner keeps Gemini analysis enabled while background Engine scan opts out explicitly', async () => {
  const route = await read('../routes/analysis.js');
  assert.match(route, /buildIndependentScannerResults\(\{\s*cryptoOnly\s*=\s*false,\s*includeGemini\s*=\s*true\s*\}\s*=\s*\{\}\)/);
  assert.match(route, /const job = buildIndependentScannerResults\(\);/);
  assert.match(route, /buildIndependentScannerResults\(\{\s*cryptoOnly,\s*includeGemini:\s*false\s*\}\)/);
});

test('scanner lifecycle Telegram publication uses the current symbol and releases failed reservations', async () => {
  const route = await read('../routes/analysis.js');
  assert.match(route, /reserveGeminiPublication\(s,\s*'1H',\s*lifecycleAlert,\s*'trade-telegram'\)/);
  assert.match(route, /releaseGeminiPublication\(s,\s*'1H',\s*lifecycleAlert,\s*'trade-telegram'\)/);
});
