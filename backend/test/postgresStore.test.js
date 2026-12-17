import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { PostgresOpportunityStore } from '../src/storage/postgresOpportunityStore.js';

test('Postgres store requires a pool', () => assert.throws(() => new PostgresOpportunityStore(), /POSTGRES_POOL_REQUIRED/));

test('initial migration defines durable opportunity, event and migration tables', async () => {
  const path = new URL('../migrations/001_initial_persistence.sql', import.meta.url);
  const sql = await readFile(fileURLToPath(path), 'utf8');
  for (const table of ['pti_schema_migrations', 'pti_opportunities', 'pti_opportunity_events']) assert.match(sql, new RegExp(`CREATE TABLE IF NOT EXISTS ${table}`));
  assert.match(sql, /REFERENCES pti_opportunities\(id\)/);
  assert.match(sql, /pti_opportunities_state_last_seen_idx/);
});

test('postgres lifecycle state validation rejects transitions out of terminal states', async () => {
  const queries = [];
  const client = {
    async query(sql, params=[]) {
      queries.push(sql);
      if (sql.includes('SELECT * FROM pti_opportunities')) return { rowCount: 1, rows: [{ id: 'x', state: 'TP_HIT', lifecycle: { state: 'TP_HIT' } }] };
      return { rowCount: 1, rows: [] };
    }, release() {}
  };
  const pool = { async query() { return { rows: [] }; }, async connect() { return client; } };
  const store = new PostgresOpportunityStore(pool);
  store.ready = true;
  await assert.rejects(() => store.applyLifecycleEvaluation('x', { state: 'SL_HIT' }), /ILLEGAL_LIFECYCLE_TRANSITION/);
  assert.ok(queries.includes('ROLLBACK'));
});
