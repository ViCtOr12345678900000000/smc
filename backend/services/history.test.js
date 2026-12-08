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
