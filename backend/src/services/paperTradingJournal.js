import { readFile, writeFile, mkdir, rename } from 'node:fs/promises';
import path from 'node:path';
import { evaluateBacktest } from './backtesting.js';

const finite = Number.isFinite;
export function validatePaperObservation(r) {
  if (!r || typeof r.id !== 'string' || !r.id.trim()) return { ok:false, reason:'ID_REQUIRED' };
  if (!Number.isFinite(Date.parse(r.predictionAt)) || !Number.isFinite(Date.parse(r.resolvedAt))) return { ok:false, reason:'VALID_PREDICTION_AND_RESOLUTION_TIMESTAMPS_REQUIRED' };
  if (Date.parse(r.resolvedAt) <= Date.parse(r.predictionAt)) return { ok:false, reason:'OUTCOME_MUST_OCCUR_AFTER_RECORDED_PREDICTION' };
  if (!['WIN','LOSS'].includes(r.outcome) || !finite(r.grossR) || !finite(r.riskDistance) || r.riskDistance <= 0) return { ok:false, reason:'VALID_RESOLVED_OUTCOME_GROSS_R_AND_RISK_REQUIRED' };
  if (r.predictedProbability !== undefined && (!finite(r.predictedProbability) || r.predictedProbability < 0 || r.predictedProbability > 1)) return { ok:false, reason:'PREDICTED_PROBABILITY_MUST_BE_BETWEEN_ZERO_AND_ONE' };
  for (const k of ['spreadCost','slippageCost','commissionCost']) if (r[k] !== undefined && (!finite(r[k]) || r[k] < 0)) return { ok:false, reason:`INVALID_${k.toUpperCase()}` };
  return { ok:true };
}

export class PaperTradingJournal {
  constructor(filePath = './data/paper-trades.json') { this.filePath = path.resolve(filePath); this.records = null; this.queue = Promise.resolve(); }
  async load() {
    if (this.records) return this.records;
    try { const parsed = JSON.parse(await readFile(this.filePath, 'utf8')); this.records = Array.isArray(parsed.records) ? parsed.records : []; }
    catch (e) { if (e.code !== 'ENOENT') throw e; this.records = []; }
    return this.records;
  }
  async persist() {
    await mkdir(path.dirname(this.filePath), { recursive:true });
    const temp = `${this.filePath}.${process.pid}.tmp`;
    await writeFile(temp, JSON.stringify({ version:1, records:this.records }, null, 2), 'utf8');
    await rename(temp, this.filePath);
  }
  async add(record) {
    const check = validatePaperObservation(record); if (!check.ok) return { status:'REJECTED', ...check };
    const operation = async () => {
      await this.load();
      if (this.records.some(x => x.id === record.id)) return { status:'DUPLICATE', id:record.id };
      const clean = { ...record, predictionAt:new Date(record.predictionAt).toISOString(), resolvedAt:new Date(record.resolvedAt).toISOString(), recordedAt:new Date().toISOString(), source:'PAPER_EVALUATION' };
      this.records.push(clean); await this.persist(); return { status:'RECORDED', record:clean };
    };
    const result = this.queue.then(operation); this.queue = result.catch(() => {}); return result;
  }
  async history() { await this.queue; await this.load(); return [...this.records].sort((a,b)=>Date.parse(b.resolvedAt)-Date.parse(a.resolvedAt)); }
  async summary(options = {}) {
    await this.queue; await this.load();
    const records = this.records.map(r => ({ ...r, timestamp:Date.parse(r.resolvedAt) }));
    const backtest = evaluateBacktest(records, options);
    return { status:backtest.status, totalRecords:records.length, firstPredictionAt:records.length ? records.reduce((a,b)=>a.predictionAt<b.predictionAt?a:b).predictionAt : null, lastResolvedAt:records.length ? records.reduce((a,b)=>a.resolvedAt>b.resolvedAt?a:b).resolvedAt : null, backtest, authority:{ forwardProbabilityAuthorized:false, liveTradingAuthorized:false, reason:'Paper journal results are research evidence only.' } };
  }
}
