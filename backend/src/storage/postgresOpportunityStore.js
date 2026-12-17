import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const migrationPath = new URL('../../migrations/001_initial_persistence.sql', import.meta.url);
const terminalStates = new Set(['TP_HIT', 'SL_HIT', 'INVALIDATED', 'EXPIRED', 'CLOSED']);

/** PostgreSQL-backed implementation of the OpportunityStore contract. Uses a transaction for every state/event mutation. */
export class PostgresOpportunityStore {
  constructor(pool) { if (!pool) throw new Error('POSTGRES_POOL_REQUIRED'); this.pool = pool; this.ready = false; }
  async initialize() {
    if (this.ready) return;
    const sql = await readFile(fileURLToPath(migrationPath), 'utf8');
    await this.pool.query(sql);
    await this.pool.query("INSERT INTO pti_schema_migrations(version) VALUES ('001_initial_persistence') ON CONFLICT (version) DO NOTHING");
    this.ready = true;
  }
  async close() { await this.pool.end?.(); }
  async upsert(candidate, metadata = {}) {
    await this.initialize();
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const now = new Date().toISOString();
      const inserted = await client.query(
        `INSERT INTO pti_opportunities(id,state,candidate,lifecycle,first_seen_at,last_seen_at,observations,metadata)
         VALUES($1,'DISCOVERED',$2::jsonb,$3::jsonb,$4,$4,1,$5::jsonb)
         ON CONFLICT(id) DO UPDATE SET last_seen_at=EXCLUDED.last_seen_at,last_metadata=EXCLUDED.metadata,observations=pti_opportunities.observations+1
         RETURNING *, (xmax = 0) AS created`,
        [candidate.id, JSON.stringify(candidate), JSON.stringify({ state: 'DISCOVERED', tradeLevels: candidate.tradeLevels ?? null, entryTriggeredAt: null }), now, JSON.stringify(metadata)]
      );
      const row = inserted.rows[0];
      if (row.created) await client.query(`INSERT INTO pti_opportunity_events(opportunity_id,event_type,occurred_at,payload) VALUES($1,'OPPORTUNITY_DISCOVERED',$2,$3::jsonb)`, [candidate.id, now, JSON.stringify({ metadata })]);
      await client.query('COMMIT');
      return { created: row.created, record: this.#map(row) };
    } catch (error) { await client.query('ROLLBACK'); throw error; } finally { client.release(); }
  }
  async get(id) { await this.initialize(); const r = await this.pool.query('SELECT * FROM pti_opportunities WHERE id=$1', [id]); return r.rows[0] ? this.#map(r.rows[0]) : null; }
  async list({ state, limit = 100 } = {}) {
    await this.initialize(); const cap = Math.min(500, Math.max(1, Number(limit) || 100));
    const r = state
      ? await this.pool.query('SELECT * FROM pti_opportunities WHERE state=$1 ORDER BY last_seen_at DESC LIMIT $2', [state, cap])
      : await this.pool.query('SELECT * FROM pti_opportunities ORDER BY last_seen_at DESC LIMIT $1', [cap]);
    return r.rows.map(row => this.#map(row));
  }
  async events({ limit = 100 } = {}) {
    await this.initialize(); const cap = Math.min(1000, Math.max(1, Number(limit) || 100));
    const r = await this.pool.query('SELECT opportunity_id,event_type,occurred_at,payload FROM pti_opportunity_events ORDER BY event_id DESC LIMIT $1', [cap]);
    return r.rows.map(x => ({ ...x.payload, type: x.event_type, opportunityId: x.opportunity_id, at: x.occurred_at.toISOString() }));
  }
  async transition(id, state, reason) {
    await this.initialize(); const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const r = await client.query('UPDATE pti_opportunities SET state=$2,lifecycle=lifecycle || jsonb_build_object(\'state\',$2),last_seen_at=now() WHERE id=$1 RETURNING *', [id, state]);
      if (!r.rowCount) { await client.query('COMMIT'); return null; }
      await client.query('INSERT INTO pti_opportunity_events(opportunity_id,event_type,payload) VALUES($1,$2,$3::jsonb)', [id, `OPPORTUNITY_${state}`, JSON.stringify({ reason: reason ?? null })]);
      await client.query('COMMIT'); return this.#map(r.rows[0]);
    } catch (e) { await client.query('ROLLBACK'); throw e; } finally { client.release(); }
  }
  async applyLifecycleEvaluation(id, evaluation, details = {}) {
    await this.initialize(); const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const current = await client.query('SELECT * FROM pti_opportunities WHERE id=$1 FOR UPDATE', [id]);
      if (!current.rowCount) { await client.query('COMMIT'); return null; }
      const row = current.rows[0], previous = row.lifecycle?.state ?? row.state, next = evaluation?.state;
      if (!next || (terminalStates.has(previous) && next !== previous)) throw new Error('ILLEGAL_LIFECYCLE_TRANSITION');
      const lifecycle = { ...(row.lifecycle ?? {}), ...details, state: next, lastEvaluation: evaluation, updatedAt: new Date().toISOString() };
      const updated = await client.query('UPDATE pti_opportunities SET state=$2,lifecycle=$3::jsonb,last_seen_at=now() WHERE id=$1 RETURNING *', [id, next, JSON.stringify(lifecycle)]);
      if (previous !== next) await client.query('INSERT INTO pti_opportunity_events(opportunity_id,event_type,payload) VALUES($1,$2,$3::jsonb)', [id, `OPPORTUNITY_${next}`, JSON.stringify({ previousState: previous, reason: evaluation.reason ?? null })]);
      await client.query('COMMIT'); return this.#map(updated.rows[0]);
    } catch (e) { await client.query('ROLLBACK'); throw e; } finally { client.release(); }
  }
  #map(row) { return { id: row.id, state: row.state, candidate: row.candidate, lifecycle: row.lifecycle, firstSeenAt: row.first_seen_at instanceof Date ? row.first_seen_at.toISOString() : row.first_seen_at, lastSeenAt: row.last_seen_at instanceof Date ? row.last_seen_at.toISOString() : row.last_seen_at, observations: row.observations, metadata: row.metadata, ...(row.last_metadata ? { lastMetadata: row.last_metadata } : {}) }; }
}
