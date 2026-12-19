import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { publishConfirmedGeminiSignal } from './confirmedPublication.js';

test('confirmed Gemini gate delegates only confirmed trades to the shared publisher', async () => {
  const calls=[];
  const publish=async signal=>{calls.push(signal);return true;};
  assert.equal(await publishConfirmedGeminiSignal({status:'TESTING'},publish),false);
  assert.equal(await publishConfirmedGeminiSignal({status:'CONFIRMED',opportunityId:'OPP-1'},publish),true);
  assert.equal(calls.length,1);
  assert.equal(calls[0].opportunityId,'OPP-1');
});

test('actual analysis route has no secondary direct confirmed-trade website broadcast', async () => {
  const source=await readFile(new URL('./analysis.js',import.meta.url),'utf8');
  assert.doesNotMatch(source,/broadcastAlert\(finalResult\s*,\s*symbol\)/);
  assert.match(source,/publishConfirmedGeminiSignal\(/);
});
