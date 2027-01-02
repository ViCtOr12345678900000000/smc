// V7 manual trade ledger: Supabase is the single source of truth.
// Full trade objects are retained in trades.details (JSONB); indexed columns support filtering/reporting.
import fs from 'node:fs';
import path from 'node:path';
import { supabase } from '../lib/supabase.js';
import { applyLevelEdit } from './historyEdit.js';

const DATA_DIR = process.env.DATA_DIR || path.resolve(process.cwd(), 'data');
const HISTORY_FILE = path.join(DATA_DIR, 'tradeHistory.json');
const TABLE = 'trades';
const CLOSED = ['WIN', 'LOSS', 'BE', 'EXPIRED', 'CANCELLED'];
const num = v => (v === null || v === undefined || v === '' ? NaN : Number(v));
// Origin from the stored field, else from the id prefix. Unknown rows are not counted as Gemini.
export function originOf(t) {
  const explicit = String(t?.signalOrigin || '').toUpperCase();
  if (explicit && explicit !== 'UNKNOWN') return explicit;
  const id = String(t?.id || '');
  if (id.startsWith('MANUAL')) return 'MANUAL';
  if (id.startsWith('ENGINE')) return 'ENGINE';
  if (id.startsWith('CONTEXTUAL')) return 'CONTEXTUAL';
  if (id.startsWith('GEMINI')) return 'GEMINI';
  if (t?.source === 'ENGINE_INDEPENDENT') return 'ENGINE';
  return 'GEMINI'; // confirmed-publication rows (OPP- ids) carry no origin label and are Gemini
}

function requireSupabase() {
  if (!supabase) throw new Error('Supabase is not configured. Trade history was not saved. Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY (or SUPABASE_ANON_KEY with suitable table permissions).');
  return supabase;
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
    pnlR: t.pnl_r ?? d.pnlR ?? null, note: t.note ?? d.note ?? null, createdAt: t.created_at || d.createdAt, zoneKey: t.zone_key ?? d.zoneKey ?? d.activeZone?.id ?? null };
  // Scores in V7 are already normalized to /20. Never rescale a valid 0–20 score.
  const scoreCandidates = [row.score20, row.score?.total, row.scoreTotal, row.validatedScore, typeof row.score === 'number' ? row.score : null, t.score].map(num).filter(Number.isFinite);
  const raw = scoreCandidates.find(v => v > 0) ?? scoreCandidates[0] ?? null;
  const score20 = raw == null ? null : Math.max(0, Math.min(20, Math.round(raw)));
  // Older trades were saved before RR was stored: derive it from entry, stop and TP1 so cards and the average include them.
  const rr = Number(row.rr) > 0 ? Number(row.rr) : plannedRR(row);
  return { ...row, rr, score20, score: { ...(typeof row.score === 'object' ? row.score : {}), total: score20 } };
}
function toDb(t) {
  // Trade objects are already camelCase. Only raw database rows (created_at, no createdAt) need normalising;
  // normalising a camelCase object drops pnlR and createdAt.
  const isRawDbRow = t && t.created_at !== undefined && t.createdAt === undefined;
  const row = isRawDbRow ? normalizeRow(t) : t;
  return {
    id: String(row.id), symbol: String(row.symbol || '').toUpperCase(), type: row.direction || null,
    direction: row.direction || null, entry: row.entry ?? null, sl: row.sl ?? null,
    tp1: row.tp1 ?? null, tp2: row.tp2 ?? null,
    zone_low: row.activeZone?.low ?? row.zone_low ?? null,
    zone_high: row.activeZone?.high ?? row.zone_high ?? null,
    score: Number.isFinite(num(row.score20)) ? Math.round(num(row.score20)) : null,
    status: row.status || 'OPEN',
    gemini_reason: row.aiExplanation || row.explanation || row.reasoningFor || null,
    created_at: row.createdAt || row.created_at || new Date().toISOString(),
    details: row, result: row.result || 'OPEN', pnl_r: row.pnlR ?? row.pnl_r ?? null,
  };
}
async function readRows() {
  const client = requireSupabase();
  const { data, error } = await client.from(TABLE).select('*').order('created_at', { ascending: false }).limit(2000);
  if (error) throw new Error(`Supabase history read failed: ${error.message}`);
  return (data || []).map(normalizeRow);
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
import { syncCounterTrendState } from './counterTrendState.js';
export async function getHistory() { const rows = await readRows(); syncCounterTrendState(rows); return rows; }

// One-time safe import helper. Uses stable IDs and upsert, so retries never duplicate trades.
export async function importLegacyHistory(trades = []) {
  if (!Array.isArray(trades)) throw new Error('trades must be an array');
  const client = requireSupabase();
  const clean = trades.filter(t => t && t.id && t.symbol && t.entry != null);
  if (!clean.length) return { imported: 0, skipped: trades.length };
  const payload = clean.map(t => toDb({ ...t, result: t.result || 'OPEN', status: t.status || 'OPEN' }));
  const { data, error } = await client.from(TABLE).upsert(payload, { onConflict: 'id' }).select('id');
  if (error) throw new Error(`Legacy history import failed: ${error.message}`);
  return { imported: data?.length || payload.length, skipped: trades.length - clean.length, ids: (data || []).map(x => x.id) };
}

import { buildThesis } from './thesisRules.js';

// Planned reward-to-risk from entry, stop and TP1. Used when a trade is saved without an RR.
export function plannedRR(t = {}) {
  const e = Number(t.entry), sl = Number(t.sl), tp = Number(t.tp1);
  if (![e, sl, tp].every(Number.isFinite) || e === sl) return null;
  return Math.round((Math.abs(tp - e) / Math.abs(e - sl)) * 100) / 100;
}

export async function addTrade(trade, opts = {}) {
  const origin = String(trade?.signalOrigin || (trade?.source === 'ENGINE_INDEPENDENT' ? 'ENGINE' : 'GEMINI')).toUpperCase();
  const confirmed = ['CONFIRMED','TP1_HIT'].includes(String(trade?.validatedStatus || trade?.status || '').toUpperCase()) && trade?.entry != null;
  if (!opts.force && !confirmed && !trade?.isSample) return null;
  const direction = normalizeDirection(trade.direction || trade.side);
  // Forced confirmed-publication writes use an idempotent Supabase upsert by stable id.
  // Do not make that write contingent on a preceding history SELECT succeeding.
  if (!opts.force) {
    const list = await getHistory();
    const exists = list.find(t => t.symbol === trade.symbol && String(t.signalOrigin || 'GEMINI').toUpperCase() === origin && Math.abs(Number(t.entry)-Number(trade.entry)) < 0.01 && normalizeDirection(t.direction) === direction && (t.result === 'OPEN' || t.createdAt?.slice(0,10) === new Date().toISOString().slice(0,10)));
    if (exists) return exists;
    if (trade.id && list.some(t => t.id === trade.id)) return list.find(t => t.id === trade.id);
  }
  const scoreCandidates = [trade.score20, trade.score?.total, trade.scoreTotal, trade.validatedScore, typeof trade.score === 'number' ? trade.score : null].map(num).filter(Number.isFinite);
  const rawScore = scoreCandidates.find(v => v > 0) ?? scoreCandidates[0];
  const score20 = rawScore != null ? Math.max(0, Math.min(20, Math.round(rawScore))) : null;
  const entry = {
    ...trade, id: trade.id || `${origin}-${trade.symbol}-${trade.entry}-${Date.now()}`,
    symbol: String(trade.symbol).toUpperCase(), signalOrigin: origin, direction,
    score20, score: { ...(typeof trade.score === 'object' ? trade.score : {}), ...(score20 == null ? {} : { total: score20 }) },
    session: trade.session || getSession(), status: 'OPEN', validatedStatus: trade.validatedStatus || 'CONFIRMED',
    result: 'OPEN', pnlR: null, rrAchieved: null, exitPrice: null,
    rr: Number(trade.rr) > 0 ? Number(trade.rr) : plannedRR(trade),
    confirmedAt: trade.confirmedAt || new Date().toISOString(),
    createdAt: trade.createdAt || trade.timestamp || new Date().toISOString(),
    partials: Array.isArray(trade.partials) ? trade.partials : [],
    thesis: trade.thesis || buildThesis(trade),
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
  return mutate(id, t => { const stamp=new Date().toISOString(); t.sl=t.entry; t.beAt=stamp; t.stopMovedToBEAt=stamp; return t; });
}
export async function updateTradeResult(id, result, exitPrice, pnlR, opts = {}) {
  if (result === 'EXPIRED') {
    const rows=await getHistory(), t=rows.find(x=>String(x.id)===String(id)); if(!t)return null;
    const stamp=new Date().toISOString();
    t.result='EXPIRED'; t.status='EXPIRED'; t.exitPrice=Number.isFinite(Number(exitPrice))?Number(exitPrice):null;
    t.pnlR=0; t.rrAchieved=0; t.closedAt=stamp; t.updatedAt=stamp; return writeRow(t);
  }
  if (result === 'CANCELLED') {
    const rows=await getHistory(), t=rows.find(x=>String(x.id)===String(id)); if(!t)return null;
    t.result='CANCELLED'; t.status='CANCELLED'; t.pnlR=0; t.rrAchieved=0; t.cancelledAt=new Date().toISOString(); t.closedAt=t.cancelledAt; t.updatedAt=t.cancelledAt; return writeRow(t);
  }
  return mutate(id, t => {
    const finalR=Number(pnlR), price=Number(exitPrice);
    if(!Number.isFinite(finalR)||!Number.isFinite(price)) throw new Error('A valid final exit price and realized R are required');
    const partialR=(t.partials||[]).reduce((s,p)=>s+Number(p.pnlR||0)*Number(p.percentClosed||0)/100,0);
    const closedPct=(t.partials||[]).reduce((s,p)=>s+Number(p.percentClosed||0),0);
    const remaining=Math.max(0,100-closedPct); if(remaining<=0)throw new Error('All position size has already been closed in partial exits');
    t.exitPrice=price; t.finalLegR=finalR; t.remainingPercentClosed=remaining;
    t.pnlR=Math.round((partialR+finalR*remaining/100)*10000)/10000; t.rrAchieved=t.pnlR;
    // An explicit BE close always lands in the BE section, even if a partial banked profit.
    t.result=result==='BE'?'BE':t.pnlR>0?'WIN':t.pnlR<0?'LOSS':'BE'; t.status=t.result; t.closedAt=new Date().toISOString(); return t;
  });
}
// Manual correction of entry, stop, targets, exit price and note. Works on open and closed trades.
export async function updateTradeLevels(id, body = {}) {
  const rows = await getHistory();
  const current = rows.find(t => String(t.id) === String(id));
  if (!current) return null;
  const { trade, warnings } = applyLevelEdit(current, body);
  trade.updatedAt = new Date().toISOString();
  const saved = await writeRow(trade);
  return { trade: saved, warnings };
}
export async function deleteTrade(id) {
  const client=requireSupabase(); const {error}=await client.from(TABLE).delete().eq('id',String(id));
  if(error)throw new Error(`Supabase delete failed: ${error.message}`);
  return getHistory();
}
export async function deleteDuplicates() {
  const list=await getHistory(), seen=new Set(), remove=[];
  for(const t of list){const key=`${String(t.signalOrigin||'GEMINI').toUpperCase()}-${t.symbol}-${t.entry}-${normalizeDirection(t.direction)}-${t.createdAt?.slice(0,10)}`;if(seen.has(key))remove.push(t.id);else seen.add(key);}
  if(remove.length){const {error}=await requireSupabase().from(TABLE).delete().in('id',remove);if(error)throw new Error(`Supabase duplicate cleanup failed: ${error.message}`);}
  return { removed:remove.length, trades:await getHistory() };
}
export async function getTradesToday(symbol) { const today=new Date().toISOString().slice(0,10); return (await getHistory()).filter(t=>t.symbol===symbol&&t.createdAt?.startsWith(today)&&t.result!=='CANCELLED'); }
export async function getTradesForZone(symbol,zoneKey) { if(!zoneKey)return[]; return (await getHistory()).filter(t=>t.symbol===symbol&&t.zoneKey===zoneKey&&t.result!=='CANCELLED'); }
export async function getStats() {
  const list=await getHistory(), closed=list.filter(t=>['WIN','LOSS','BE'].includes(t.result)), open=list.filter(t=>!t.result||t.result==='OPEN');
  const wins=closed.filter(t=>t.result==='WIN'), losses=closed.filter(t=>t.result==='LOSS'), totalR=closed.reduce((s,t)=>s+Number(t.pnlR||0),0);
  const winRate=closed.length?wins.length/closed.length:null, avgWin=wins.length?wins.reduce((s,t)=>s+Number(t.pnlR||0),0)/wins.length:0, avgLoss=losses.length?Math.abs(losses.reduce((s,t)=>s+Number(t.pnlR||0),0)/losses.length):0;
  const bySystem=Object.fromEntries(['ENGINE','GEMINI'].map(system=>{const rows=list.filter(t=>originOf(t)===system),done=rows.filter(t=>['WIN','LOSS','BE'].includes(t.result)),w=done.filter(t=>t.result==='WIN').length,gp=done.filter(t=>Number(t.pnlR)>0).reduce((s,t)=>s+Number(t.pnlR),0),gl=Math.abs(done.filter(t=>Number(t.pnlR)<0).reduce((s,t)=>s+Number(t.pnlR),0)),net=done.reduce((s,t)=>s+Number(t.pnlR||0),0);return[system,{signals:rows.length,closed:done.length,open:rows.filter(t=>!t.result||t.result==='OPEN').length,wins:w,losses:done.filter(t=>t.result==='LOSS').length,winRate:done.length?+(w/done.length*100).toFixed(1):null,profitFactor:gl?+(gp/gl).toFixed(2):(gp?null:0),expectancy:done.length?+(net/done.length).toFixed(3):null,totalR:+net.toFixed(3)}];}));
  return {bySystem,total:list.length,closed:closed.length,open:open.length,wins:wins.length,losses:losses.length,breakevens:closed.filter(t=>t.result==='BE').length,winRate:winRate==null?null:+(winRate*100).toFixed(1),winRateLabel:winRate==null?'—':`${(winRate*100).toFixed(1)}%`,avgWin:+avgWin.toFixed(2),avgLoss:+avgLoss.toFixed(2),expectancy:closed.length?+((winRate*avgWin-(1-winRate)*avgLoss)).toFixed(2):0,totalR:+totalR.toFixed(2),openPotentialR:+open.reduce((s,t)=>s+Number(t.rr||0),0).toFixed(2)};
}

// Reads the legacy JSON only for an explicit one-time migration; it never becomes a write fallback.
export async function migrateLocalHistoryFile() {
  if (!fs.existsSync(HISTORY_FILE)) return { imported:0, skipped:0, message:'No legacy local history file found.' };
  const parsed=JSON.parse(fs.readFileSync(HISTORY_FILE,'utf8'));
  const trades=Array.isArray(parsed?.trades)?parsed.trades:[];
  return importLegacyHistory(trades);
}

// ---- Per-instrument setup tracking ----
// One published Gemini setup per instrument at a time. While it is OPEN, later confirmations on the
// same symbol are not published as new setups.
export const SETUP_MAX_AGE_HOURS = 24;

export async function getOpenGeminiSetup(symbol) {
  const want = String(symbol || '').toUpperCase();
  const rows = await getHistory();
  return rows.find(t => String(t.symbol || '').toUpperCase() === want && originOf(t) === 'GEMINI' && String(t.result || t.status || '').toUpperCase() === 'OPEN') || null;
}

// Closes open Gemini setups on this symbol when live price reaches the stop, the first target, or the age limit.
// Uses the live price seen at analysis time, so a wick between two runs can be missed.
export async function resolveOpenGeminiSetups(symbol, livePrice, { now = Date.now(), maxAgeHours = SETUP_MAX_AGE_HOURS } = {}) {
  const price = Number(livePrice);
  const want = String(symbol || '').toUpperCase();
  const rows = await getHistory();
  const open = rows.filter(t => String(t.symbol || '').toUpperCase() === want && ['GEMINI', 'MANUAL'].includes(originOf(t)) && String(t.result || t.status || '').toUpperCase() === 'OPEN');
  const resolved = [];
  for (const t of open) {
    const entry = Number(t.entry), sl = Number(t.sl), tp1 = Number(t.tp1);
    const isSell = String(t.direction || t.side || '').toUpperCase().startsWith('S');
    const risk = Math.abs(entry - sl);
    const rr = risk > 0 && Number.isFinite(tp1) ? Math.abs(tp1 - entry) / risk : null;
    const stopHit = Number.isFinite(price) && Number.isFinite(sl) && (isSell ? price >= sl : price <= sl);
    const targetHit = Number.isFinite(price) && Number.isFinite(tp1) && (isSell ? price <= tp1 : price >= tp1);
    const ageHours = (now - new Date(t.createdAt || 0).getTime()) / 3600000;
    if (stopHit) { await updateTradeResult(t.id, null, sl, -1); resolved.push({ id: t.id, outcome: 'LOSS' }); }
    else if (targetHit && rr) { await updateTradeResult(t.id, null, tp1, Number(rr.toFixed(4))); resolved.push({ id: t.id, outcome: 'WIN' }); }
    else if (Number.isFinite(ageHours) && ageHours >= maxAgeHours) { await updateTradeResult(t.id, 'EXPIRED', Number.isFinite(price) ? price : null, 0); resolved.push({ id: t.id, outcome: 'EXPIRED' }); }
  }
  return resolved;
}

// Open manual trades on an instrument, for the price tracker and the code-only review. They do not block Gemini.
export async function getOpenManualSetups(symbol) {
  const want = String(symbol || '').toUpperCase();
  const rows = await getHistory();
  return rows.filter(t => String(t.symbol || '').toUpperCase() === want && originOf(t) === 'MANUAL' && String(t.result || t.status || '').toUpperCase() === 'OPEN');
}
