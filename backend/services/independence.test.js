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
