import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { qualifyGeminiPublication } from '../engine/publicationQualification.js';

const root = new URL('../', import.meta.url);
const source = async path => readFile(new URL(path, root), 'utf8');

test('analysis publication gate does not reference the undefined engineGate variable', async () => {
  const text = await source('routes/analysis.js');
  assert.equal(/\bengineGate\b/.test(text), false);
  assert.match(text, /geminiGate\.pass/);
});

test('Gemini publication uses deterministic Engine levels and score', async () => {
  const text = await source('routes/analysis.js');
  assert.match(text, /const deterministicLevels = geminiGate\.levels/);
  assert.match(text, /entry:deterministicLevels\?\.entry/);
  assert.match(text, /score20:Number\(engineSignal\?\.score20/);
});

test('scanner Gemini publication also uses deterministic Engine levels', async () => {
  const text = await source('routes/analysis.js');
  assert.match(text, /const scannerLevels = scannerGate\.levels/);
  assert.match(text, /entry:scannerLevels\?\.entry/);
});

test('Gemini cannot qualify without an exact Engine zone reference', () => {
  const result = qualifyGeminiPublication({
    ai: { side:'BUY', entry:100, sl:98, tp1:104 },
  });
  assert.equal(result.pass, false);
});

test('Supabase migration defines atomic publication identity and service-role-only access', async () => {
  const sql = await source('supabase/v7_persistence_migration.sql');
  const v8 = await source('supabase/v8_opportunity_publication_migration.sql');
  assert.match(sql, /primary key \(signal_origin, signal_id\)/i);
  assert.match(v8, /unique index if not exists smc_signal_publications_opportunity_uidx/i);
  for (const column of ['opportunity_id','payload','publication_state','telegram_state','website_state','updated_at']) assert.match(v8, new RegExp(`add column if not exists ${column}`, 'i'));
  assert.match(v8, /grant select, insert, update on table public\.smc_signal_publications to service_role/i);
  assert.match(sql, /revoke all on table public\.smc_signal_publications from anon, authenticated/i);
  assert.match(sql, /grant select, insert on table public\.smc_signal_publications to service_role/i);
});


test('Only Gemini is the final publication authority using the shared deduplicated alert publisher', async () => {
  const text = await source('routes/analysis.js');
  assert.match(text, /publishQualifiedSignal\(signal, \{/);
  assert.doesNotMatch(text, /publishEngineSignal/);
  assert.match(text, /sendTelegram: sendTradeAlert/);
  assert.match(text, /broadcast: broadcastWebsiteAlert/);
  assert.match(text, /Website alert broadcaster is unavailable/);
});
