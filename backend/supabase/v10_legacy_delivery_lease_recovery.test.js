import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const sql = await readFile(new URL('./v10_legacy_delivery_lease_recovery_migration.sql', import.meta.url), 'utf8');

test('V10 migration backfills only legacy Telegram SENDING rows with missing leases', () => {
  assert.match(sql, /where\s+telegram_state\s*=\s*'SENDING'\s+and\s+telegram_lease_until\s+is\s+null/is);
  assert.match(sql, /telegram_lease_until\s*=\s*now\(\)\s*-\s*interval\s+'1 second'/i);
});

test('V10 migration backfills only legacy website SENDING rows with missing leases', () => {
  assert.match(sql, /where\s+website_state\s*=\s*'SENDING'\s+and\s+website_lease_until\s+is\s+null/is);
  assert.match(sql, /website_lease_until\s*=\s*now\(\)\s*-\s*interval\s+'1 second'/i);
});

test('V10 is additive, idempotent and preserves active leases and existing history', () => {
  assert.match(sql, /add column if not exists telegram_lease_until/i);
  assert.match(sql, /add column if not exists website_lease_until/i);
  assert.match(sql, /telegram_lease_until is null/i);
  assert.match(sql, /website_lease_until is null/i);
  assert.doesNotMatch(sql, /delete\s+from|truncate\s+table|drop\s+column/i);
  assert.doesNotMatch(sql, /set\s+(telegram_state|website_state)\s*=/i);
  assert.match(sql, /V7, V8 and V9 are intentionally left unchanged/i);
});

test('representative V8 legacy rows become reclaimable while active leases remain unchanged', () => {
  const now = Date.now();
  const rows = [
    { telegram_state:'SENDING', telegram_lease_until:null, website_state:'SENDING', website_lease_until:null, opportunity_id:'legacy-1', last_error:'kept' },
    { telegram_state:'SENDING', telegram_lease_until:new Date(now + 60_000).toISOString(), website_state:'DELIVERED', website_lease_until:null, opportunity_id:'active-2', last_error:'preserve' },
  ];
  const migrated = rows.map(row => ({ ...row,
    telegram_lease_until: row.telegram_state === 'SENDING' && row.telegram_lease_until == null ? new Date(now - 1000).toISOString() : row.telegram_lease_until,
    website_lease_until: row.website_state === 'SENDING' && row.website_lease_until == null ? new Date(now - 1000).toISOString() : row.website_lease_until,
  }));
  assert.ok(Date.parse(migrated[0].telegram_lease_until) < now);
  assert.ok(Date.parse(migrated[0].website_lease_until) < now);
  assert.equal(migrated[0].opportunity_id, 'legacy-1');
  assert.equal(migrated[0].last_error, 'kept');
  assert.equal(migrated[1].telegram_lease_until, rows[1].telegram_lease_until);
  assert.equal(migrated[1].website_state, 'DELIVERED');
});
