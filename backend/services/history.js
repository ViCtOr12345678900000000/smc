// V7 manual trade ledger: Supabase is the single source of truth.
// Full trade objects are retained in trades.details (JSONB); indexed columns support filtering/reporting.
import fs from 'node:fs';
import path from 'node:path';
import { supabase } from '../lib/supabase.js';

const DATA_DIR = process.env.DATA_DIR || path.resolve(process.cwd(), 'data');
const HISTORY_FILE = path.join(DATA_DIR, 'tradeHistory.json');
const TABLE = 'trades';
const CLOSED = ['WIN', 'LOSS', 'BE', 'EXPIRED', 'CANCELLED'];

function requireSupabase() {
  if (!supabase) throw new Error('Supabase is not configured. Trade history was not saved. Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY (or SUPABASE_ANON_KEY with suitable table permissions).');
  return supabase;
}
function inferOrigin(t = {}) {
  if (String(t.signalOrigin || t.system || t.origin || '').trim().toUpperCase() === 'MANUAL' || t.isManual) return 'MANUAL';
  if (t.isContextual || String(t.signalOrigin || t.system || t.origin || '').toUpperCase() === 'CONTEXTUAL' || String(t.id || '').toUpperCase().startsWith('CONTEXTUAL-')) return 'CONTEXTUAL';
  // Older rows may store their provenance under different keys in details JSONB.
  const explicit = [t.signalOrigin, t.system, t.origin, t.signalSystem, t.aiSystem, t.strategy].map(v => String(v || '').trim().toUpperCase());
  const source = [t.source, t.provider, t.aiProvider, t.model, t.geminiModel, t._usedModel].map(v => String(v || '').toUpperCase()).join(' ');
  const id = String(t.id || '').toUpperCase();
  if (explicit.some(v => ['ENGINE','SMC_ENGINE','SMC ENGINE','ENGINE_INDEPENDENT'].includes(v)) || source.includes('ENGINE_INDEPENDENT') || source.includes('SMC-ENGINE') || id.startsWith('ENGINE-')) return 'ENGINE';
  if (explicit.some(v => ['GEMINI','GOOGLE_GEMINI'].includes(v)) || source.includes('GEMINI') || id.startsWith('GEMINI-') || t.geminiModel || t._usedModel) return 'GEMINI';
  return 'UNKNOWN';
}
function normalizeDirection(v) {
  if (!v) return v;
  const s = String(v).toLowerCase();
  if (['bullish','buy','long','up','uptrend'].includes(s)) return 'BUY';
  if (['bearish','sell','short','down','downtrend'].includes(s)) return 'SELL';
  return v;
}
function normalizeRow(t) {
  const d = t.details && typeof t.details === 'object' ? t.details : {};
  const row = { ...d, id: t.id || d.id, symbol: t.symbol || d.symbol,
    direction: normalizeDirection(t.direction || t.type || d.direction),
    entry: t.entry ?? d.entry, sl: t.sl ?? d.sl, tp1: t.tp1 ?? d.tp1, tp2: t.tp2 ?? d.tp2,
    status: t.status || d.status || 'OPEN', result: t.result || d.result || 'OPEN',
    pnlR: t.pnl_r ?? d.pnlR ?? null, createdAt: t.created_at || d.createdAt };
  row.signalOrigin = inferOrigin({ ...d, ...row });
  // Canonical ledger scores are /100. Explicit legacy /20 values are migrated
  // by multiplying by five; already-normalized score100 values are preserved.
  const legacyScoreTotal = row.score?.total != null && (Number(row.score?.max) === 20 || (row.score?.max == null && Number(row.score.total) <= 20)) ? Number(row.score.total) * 5 : null;
  const raw100 = row.score100 ?? (row.score20 != null ? Number(row.score20) * 5 : null) ?? legacyScoreTotal ?? row.score?.total ?? row.scoreTotal ?? row.validatedScore ?? (typeof row.score === 'number' ? row.score : null) ?? t.score;
  const score100 = Number.isFinite(Number(raw100)) ? Math.max(0, Math.min(100, Math.round(Number(raw100)))) : 0;
  return { ...row, score100, score: { ...(typeof row.score === 'object' ? row.score : {}), total: score100, max: 100 } };
}
function toDb(t) {
  const row = normalizeRow(t);
  return {
    id: String(row.id), symbol: String(row.symbol || '').toUpperCase(), type: row.direction || null,
    direction: row.direction || null, entry: row.entry ?? null, sl: row.sl ?? null,
    tp1: row.tp1 ?? null, tp2: row.tp2 ?? null,
    zone_low: row.activeZone?.low ?? row.zone_low ?? null,
    zone_high: row.activeZone?.high ?? row.zone_high ?? null,
    score: Number.isFinite(Number(row.score100)) ? Math.round(Number(row.score100)) : null,
    status: row.status || 'OPEN', gemini_reason: row.aiExplanation || row.explanation || row.reasoningFor || null,
    created_at: row.createdAt || row.created_at || new Date().toISOString(),
    details: row, result: row.result || 'OPEN', pnl_r: row.pnlR ?? row.pnl_r ?? null,
  };
}
async function readRows() {
  const client = requireSupabase();
  // Supabase/PostgREST applies a per-request row cap. Page until the final
  // short page so older closed trades are not silently omitted from analytics.
  const pageSize = 1000;
  const all = [];
  for (let from = 0; ; from += pageSize) {
    const { data, error } = await client.from(TABLE).select('*')
      .order('created_at', { ascending: false }).range(from, from + pageSize - 1);
    if (error) throw new Error(`Supabase history read failed: ${error.message}`);
    const page = data || [];
    all.push(...page);
    if (page.length < pageSize) break;
  }
  return all.map(normalizeRow);
}
async function writeRow(trade) {
  const client = requireSupabase();
  const payload = toDb(trade);
  const { data, error } = await client.from(TABLE).upsert(payload, { onConflict: 'id' }).select('*').single();
  if (error) throw new Error(`Supabase history write failed: ${error.message}`);
  return normalizeRow(data);
}
export function getSession(date = new Date()) {
  const h = date.getUTCHours();
  if (h >= 7 && h < 12) return 'London';
  if (h >= 12 && h < 17) return 'London/NY Overlap';
  if (h >= 17 && h < 22) return 'New York';
  return 'Asia';
}
// Contextual ideas are alerts only, never trade-history records. Legacy CONTEXTUAL rows are hidden from all trading-history consumers.
export async function getHistory() { return (await readRows()).filter(t => inferOrigin(t) !== 'CONTEXTUAL'); }

// One-time safe import helper. Uses stable IDs and upsert, so retries never duplicate trades.
export async function importLegacyHistory(trades = []) {
  if (!Array.isArray(trades)) throw new Error('trades must be an array');
  const client = requireSupabase();
  const clean = trades.filter(t => t && t.id && t.symbol && t.entry != null && inferOrigin(t) !== 'CONTEXTUAL');
  if (!clean.length) return { imported: 0, skipped: trades.length };
  const payload = clean.map(t => toDb({ ...t, result: t.result || 'OPEN', status: t.status || 'OPEN' }));
  const { data, error } = await client.from(TABLE).upsert(payload, { onConflict: 'id' }).select('id');
  if (error) throw new Error(`Legacy history import failed: ${error.message}`);
  return { imported: data?.length || payload.length, skipped: trades.length - clean.length, ids: (data || []).map(x => x.id) };
}

export async function addTrade(trade, opts = {}) {
  const origin = inferOrigin(trade);
  if (origin === 'CONTEXTUAL' || trade?.isContextual) return null;
  const confirmed = ['CONFIRMED','TP1_HIT'].includes(String(trade?.validatedStatus || trade?.status || '').toUpperCase()) && trade?.entry != null;
  if (!opts.force && !confirmed && !trade?.isSample) return null;
  const list = await getHistory();
  const direction = normalizeDirection(trade.direction || trade.side);
  if (!opts.force) {
    const exists = list.find(t => t.symbol === trade.symbol && inferOrigin(t) === origin && Math.abs(Number(t.entry)-Number(trade.entry)) < 0.01 && normalizeDirection(t.direction) === direction && (t.result === 'OPEN' || t.createdAt?.slice(0,10) === new Date().toISOString().slice(0,10)));
    if (exists) return exists;
    if (trade.id && list.some(t => t.id === trade.id)) return list.find(t => t.id === trade.id);
  }
  const scoreCandidates = [trade.score100, trade.score?.total, trade.scoreTotal, trade.validatedScore, typeof trade.score === 'number' ? trade.score : null].map(Number).filter(Number.isFinite);
  const rawScore = scoreCandidates.find(v => v > 0) ?? scoreCandidates[0];
  const score100 = rawScore != null ? Math.max(0, Math.min(100, Math.round(rawScore))) : null;
  const entry = {
    ...trade, id: trade.id || `${origin}-${trade.symbol}-${trade.entry}-${Date.now()}`,
    symbol: String(trade.symbol).toUpperCase(), signalOrigin: origin, direction,
    score100, score: { ...(typeof trade.score === 'object' ? trade.score : {}), ...(score100 == null ? {} : { total: score100, max: 100 }) },
    session: trade.session || getSession(), status: 'OPEN', validatedStatus: trade.validatedStatus || 'CONFIRMED',
    result: 'OPEN', pnlR: null, rrAchieved: null, exitPrice: null,
    confirmedAt: trade.confirmedAt || new Date().toISOString(),
    createdAt: trade.createdAt || trade.timestamp || new Date().toISOString(),
    partials: Array.isArray(trade.partials) ? trade.partials : [],
  };
  return writeRow(entry);
}
async function mutate(id, updater) {
  const rows = await getHistory();
  const current = rows.find(t => String(t.id) === String(id));
  if (!current) return null;
  if (CLOSED.includes(String(current.result || '').toUpperCase())) throw new Error('Trade is already closed');
  const next = await updater({ ...current });
  next.updatedAt = new Date().toISOString();
  return writeRow(next);
}
export async function addPartialResult(id, { exitPrice, pnlR, percentClosed }) {
  const price=Number(exitPrice), r=Number(pnlR), pct=Number(percentClosed);
  if (!Number.isFinite(price)||!Number.isFinite(r)||!Number.isFinite(pct)||pct<=0||pct>100) throw new Error('Enter a valid exit price, realized R and closed percentage (1–100)');
  return mutate(id, t => {
    t.partials = Array.isArray(t.partials) ? t.partials : [];
    const already=t.partials.reduce((s,p)=>s+Number(p.percentClosed||0),0);
    if (already+pct>100.0001) throw new Error('Total closed percentage cannot exceed 100%');
    t.partials.push({ exitPrice:price, pnlR:r, percentClosed:pct, closedAt:new Date().toISOString() });
    t.realizedPartialR=t.partials.reduce((s,p)=>s+Number(p.pnlR||0)*Number(p.percentClosed||0)/100,0);
    return t;
  });
}
export async function moveTradeStopToBE(id) {
  return mutate(id, t => {
    const now = new Date().toISOString();
    // Preserve the original structural stop so realized R can still be calculated after BE.
    if (t.initialSl == null && t.sl != null) t.initialSl = t.sl;
    t.sl = t.entry;
    t.beAt = now;
    t.stopMovedToBEAt = now;
    t.beStatus = 'BE_ACTIVE';
    // Keep result OPEN: moving the stop to entry does not close the position.
    t.result = 'OPEN';
    t.status = 'BE_ACTIVE';
    return t;
  });
}
export async function updateTradeMilestones(id, patch = {}) {
  return mutate(id, trade => {
    trade.contextualMilestones = { ...(trade.contextualMilestones || {}), ...patch, updatedAt: new Date().toISOString() };
    return trade;
  });
}
export async function updateTradeResult(id, result, exitPrice, pnlR, opts = {}) {
  if (result === 'CANCELLED') {
    const rows=await getHistory(), t=rows.find(x=>String(x.id)===String(id)); if(!t)return null;
    t.result='CANCELLED'; t.status='CANCELLED'; t.pnlR=0; t.rrAchieved=0; t.cancelledAt=new Date().toISOString(); t.closedAt=t.cancelledAt; t.updatedAt=t.cancelledAt; return writeRow(t);
  }
  return mutate(id, t => {
    const price=Number(exitPrice);
    if(!Number.isFinite(price)||price<=0) throw new Error('A valid final exit price is required');
    const partialR=(t.partials||[]).reduce((s,p)=>s+Number(p.pnlR||0)*Number(p.percentClosed||0)/100,0);
    const closedPct=(t.partials||[]).reduce((s,p)=>s+Number(p.percentClosed||0),0);
    const remaining=Math.max(0,100-closedPct); if(remaining<=0)throw new Error('All position size has already been closed in partial exits');
    t.exitPrice=price; t.remainingPercentClosed=remaining;
    if (pnlR == null && ['WIN','LOSS','BE'].includes(String(result || '').toUpperCase())) {
      // Outcome-only close for records whose initial SL is missing or equals
      // entry. Preserve R as unavailable instead of fabricating a zero-risk R.
      t.finalLegR=null; t.pnlR=null; t.rrAchieved=null;
      t.result=String(result).toUpperCase(); t.realizedRUnavailable=true;
    } else {
      const finalR=Number(pnlR);
      if(!Number.isFinite(finalR)) throw new Error('A valid realized R value is required');
      t.finalLegR=finalR;
      t.pnlR=Math.round((partialR+finalR*remaining/100)*10000)/10000; t.rrAchieved=t.pnlR;
      t.result=t.pnlR>0?'WIN':t.pnlR<0?'LOSS':'BE';
      t.realizedRUnavailable=false;
    }
    t.status=t.result;
    if (t.result === 'BE') t.beStatus = 'BE_CLOSED';
    t.closedAt=new Date().toISOString(); return t;
  });
}
export async function updateTradeOutcome(id, result, pnlR) {
  const outcome = String(result || '').toUpperCase();
  if (!['WIN', 'LOSS', 'BE'].includes(outcome)) throw new Error('Outcome must be WIN, LOSS or BE');
  const r = Number(pnlR);
  if (!Number.isFinite(r) || (outcome === 'WIN' && r <= 0) || (outcome === 'LOSS' && r >= 0) || (outcome === 'BE' && r !== 0)) {
    throw new Error('Enter a positive R for profit, a negative R for loss, or 0 for break-even.');
  }
  return mutate(id, trade => {
    trade.result = outcome;
    trade.status = outcome;
    trade.pnlR = Math.round(r * 10000) / 10000;
    trade.rrAchieved = trade.pnlR;
    trade.finalLegR = trade.pnlR;
    trade.realizedRUnavailable = false;
    trade.closedAt = new Date().toISOString();
    if (outcome === 'BE') trade.beStatus = 'BE_CLOSED';
    return trade;
  });
}

export async function deleteTrade(id) {
  const client=requireSupabase(); const {error}=await client.from(TABLE).delete().eq('id',String(id));
  if(error)throw new Error(`Supabase delete failed: ${error.message}`);
  return getHistory();
}
// Reset only automatically generated Engine/Gemini setup rows used by the
// dual-system test metrics. Manually recorded/unknown-origin journal entries remain.
export async function clearSystemSetupHistory() {
  const rows = await getHistory();
  const ids = rows.filter(t => ['ENGINE','GEMINI'].includes(inferOrigin(t))).map(t => String(t.id));
  if (!ids.length) return { removed: 0 };
  const { error } = await requireSupabase().from(TABLE).delete().in('id', ids);
  if (error) throw new Error(`System setup history reset failed: ${error.message}`);
  return { removed: ids.length };
}

export async function deleteDuplicates() {
  const list=await getHistory(), seen=new Set(), remove=[];
  for(const t of list){const key=`${inferOrigin(t)}-${t.symbol}-${t.entry}-${normalizeDirection(t.direction)}-${t.createdAt?.slice(0,10)}`;if(seen.has(key))remove.push(t.id);else seen.add(key);}
  if(remove.length){const {error}=await requireSupabase().from(TABLE).delete().in('id',remove);if(error)throw new Error(`Supabase duplicate cleanup failed: ${error.message}`);}
  return { removed:remove.length, trades:await getHistory() };
}
export async function getTradesToday(symbol) { const today=new Date().toISOString().slice(0,10); return (await getHistory()).filter(t=>t.symbol===symbol&&t.createdAt?.startsWith(today)&&t.result!=='CANCELLED'); }
export async function getTradesForZone(symbol,zoneKey) { if(!zoneKey)return[]; return (await getHistory()).filter(t=>t.symbol===symbol&&t.zoneKey===zoneKey&&t.result!=='CANCELLED'); }
export async function getStats() {
  const list=await getHistory();
  const resultOf=t=>String(t.result||t.status||'OPEN').toUpperCase();
  const closed=list.filter(t=>['WIN','LOSS','BE'].includes(resultOf(t)));
  const open=list.filter(t=>!['WIN','LOSS','BE','EXPIRED','CANCELLED'].includes(resultOf(t)));
  const wins=closed.filter(t=>resultOf(t)==='WIN'), losses=closed.filter(t=>resultOf(t)==='LOSS');
  const totalR=closed.reduce((s,t)=>s+(Number(t.pnlR)||0),0), decisive=wins.length+losses.length;
  const avgWin=wins.length?wins.reduce((s,t)=>s+Math.max(0,Number(t.pnlR)||0),0)/wins.length:0;
  const avgLoss=losses.length?Math.abs(losses.reduce((s,t)=>s+Math.min(0,Number(t.pnlR)||0),0)/losses.length):0;
  const bySystem=Object.fromEntries(['ENGINE','GEMINI','MANUAL'].map(system=>{
    const rows=list.filter(t=>inferOrigin(t)===system), done=rows.filter(t=>['WIN','LOSS','BE'].includes(resultOf(t)));
    const w=done.filter(t=>resultOf(t)==='WIN'), l=done.filter(t=>resultOf(t)==='LOSS');
    const gp=w.reduce((s,t)=>s+Math.max(0,Number(t.pnlR)||0),0), gl=Math.abs(l.reduce((s,t)=>s+Math.min(0,Number(t.pnlR)||0),0));
    const net=done.reduce((s,t)=>s+(Number(t.pnlR)||0),0), decisiveCount=w.length+l.length;
    const ordered=[...done].sort((a,b)=>new Date(a.closedAt||a.updatedAt||a.createdAt||0)-new Date(b.closedAt||b.updatedAt||b.createdAt||0));
    let equity=0,peak=0,maxDD=0; for(const t of ordered){equity+=Number(t.pnlR)||0;peak=Math.max(peak,equity);maxDD=Math.max(maxDD,peak-equity);}
    return [system,{signals:rows.length,closed:done.length,open:rows.filter(t=>!['WIN','LOSS','BE','EXPIRED','CANCELLED'].includes(resultOf(t))).length,wins:w.length,losses:l.length,be:done.filter(t=>resultOf(t)==='BE').length,winRate:decisiveCount?+(w.length/decisiveCount*100).toFixed(1):null,profitFactor:gl?+(gp/gl).toFixed(2):null,expectancy:done.length?+(net/done.length).toFixed(3):null,totalR:+net.toFixed(3),maxDrawdownR:+maxDD.toFixed(3)}];
  }));
  const winRate=decisive?wins.length/decisive:null;
  return {bySystem,total:list.length,closed:closed.length,open:open.length,wins:wins.length,losses:losses.length,breakevens:closed.filter(t=>resultOf(t)==='BE').length,winRate:winRate==null?null:+(winRate*100).toFixed(1),winRateLabel:winRate==null?'—':`${(winRate*100).toFixed(1)}%`,avgWin:+avgWin.toFixed(3),avgLoss:+avgLoss.toFixed(3),expectancy:closed.length?+(totalR/closed.length).toFixed(3):null,totalR:+totalR.toFixed(3),openPotentialR:+open.reduce((s,t)=>s+(Number(t.rr)||0),0).toFixed(2)};
}

// Reads the legacy JSON only for an explicit one-time migration; it never becomes a write fallback.
export async function migrateLocalHistoryFile() {
  if (!fs.existsSync(HISTORY_FILE)) return { imported:0, skipped:0, message:'No legacy local history file found.' };
  const parsed=JSON.parse(fs.readFileSync(HISTORY_FILE,'utf8'));
  const trades=Array.isArray(parsed?.trades)?parsed.trades:[];
  return importLegacyHistory(trades);
}
