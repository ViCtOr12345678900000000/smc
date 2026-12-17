import { mkdir, readFile, writeFile, rename } from 'node:fs/promises';
import { dirname } from 'node:path';

/** Atomic JSON persistence for scanner state. Suitable for a single backend instance; migrate to PostgreSQL before multi-instance deployment. */
export class OpportunityStore {
  constructor(path) { this.path = path; this.state = { opportunities: {}, events: [] }; this.loaded = false; }
  async load() {
    if (this.loaded) return;
    try { this.state = JSON.parse(await readFile(this.path, 'utf8')); }
    catch (e) { if (e.code !== 'ENOENT') throw e; }
    if (!this.state.opportunities || !Array.isArray(this.state.events)) this.state = { opportunities: {}, events: [] };
    this.loaded = true;
  }
  async save() {
    await mkdir(dirname(this.path), { recursive: true });
    const tmp = `${this.path}.tmp`;
    await writeFile(tmp, JSON.stringify(this.state, null, 2));
    await rename(tmp, this.path);
  }
  async upsert(candidate, metadata = {}) {
    await this.load();
    const id = candidate.id;
    const existing = this.state.opportunities[id];
    const now = new Date().toISOString();
    if (existing) {
      existing.lastSeenAt = now; existing.lastMetadata = metadata;
      existing.observations += 1;
      await this.save();
      return { created: false, record: existing };
    }
    const record = { id, candidate, state: 'DISCOVERED', lifecycle: { state: 'DISCOVERED', tradeLevels: candidate.tradeLevels ?? null, entryTriggeredAt: null }, firstSeenAt: now, lastSeenAt: now, observations: 1, metadata };
    this.state.opportunities[id] = record;
    this.state.events.push({ type: 'OPPORTUNITY_DISCOVERED', opportunityId: id, at: now, metadata });
    await this.save();
    return { created: true, record };
  }
  async list({ state, limit = 100 } = {}) {
    await this.load();
    return Object.values(this.state.opportunities).filter(x => !state || x.state === state).sort((a,b) => b.lastSeenAt.localeCompare(a.lastSeenAt)).slice(0, Math.min(500, Math.max(1, limit)));
  }
  async events({ limit = 100 } = {}) { await this.load(); return this.state.events.slice(-Math.min(1000, Math.max(1, limit))).reverse(); }
  async applyLifecycleEvaluation(id, evaluation, details = {}) {
    await this.load(); const item = this.state.opportunities[id];
    if (!item) return null;
    const next = evaluation?.state;
    const terminal = new Set(['TP_HIT','SL_HIT','INVALIDATED','EXPIRED','CLOSED']);
    if (!next || (terminal.has(item.lifecycle?.state ?? item.state) && next !== (item.lifecycle?.state ?? item.state))) throw new Error('ILLEGAL_LIFECYCLE_TRANSITION');
    const previous = item.lifecycle?.state ?? item.state;
    item.lifecycle = { ...(item.lifecycle ?? {}), ...details, state: next, lastEvaluation: evaluation, updatedAt: new Date().toISOString() };
    item.state = next;
    if (previous !== next) this.state.events.push({ type: `OPPORTUNITY_${next}`, opportunityId: id, at: item.lifecycle.updatedAt, previousState: previous, reason: evaluation.reason ?? null });
    await this.save(); return item;
  }
  async transition(id, state, reason) {
    await this.load(); const item = this.state.opportunities[id];
    if (!item) return null;
    if (item.state !== state) {
      item.state = state; item.lifecycle = { ...(item.lifecycle ?? {}), state }; item.updatedAt = new Date().toISOString(); item.stateReason = reason ?? null;
      this.state.events.push({ type: `OPPORTUNITY_${state}`, opportunityId: id, at: item.updatedAt, reason: reason ?? null });
      await this.save();
    }
    return item;
  }
}
