import test from 'node:test';
import assert from 'node:assert/strict';

// The live ledger now requires Supabase. These pure validation expectations are
// covered by integration tests against a configured Supabase project.
test('history service no longer advertises local JSON as a durable ledger', async () => {
  const source = await import('node:fs/promises');
  const text = await source.readFile(new URL('./history.js', import.meta.url), 'utf8');
  assert.match(text, /from '..\/lib\/supabase\.js'/);
  assert.match(text, /upsert\(payload, \{ onConflict: 'id' \}\)/);
  assert.match(text, /export async function importLegacyHistory/);
  assert.doesNotMatch(text, /persistTrades\(/);
});

test('closed trade lifecycle preserves negative realized R', async () => {
  const source = await import('node:fs/promises');
  const text = await source.readFile(new URL('./history.js', import.meta.url), 'utf8');
  assert.match(text, /const finalR=Number\(pnlR\)/);
  assert.match(text, /t\.pnlR=Math\.round\(\(partialR\+finalR\*remaining\/100\)\*10000\)\/10000/);
  assert.match(text, /t\.result=t\.pnlR>0\?'WIN':t\.pnlR<0\?'LOSS':'BE'/);
  assert.doesNotMatch(text, /Math\.max\(0,\s*finalR\)/);
});

test('calendar derives day colour and W/L from signed realized R', async () => {
  const source = await import('node:fs/promises');
  const text = await source.readFile(new URL('../../src/pages/HistoryPage.jsx', import.meta.url), 'utf8');
  assert.match(text, /if \(realizedR > 0\)/);
  assert.match(text, /else if \(realizedR < 0\)/);
  assert.match(text, /Today's net/);
});
