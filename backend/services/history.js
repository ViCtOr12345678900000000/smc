// V7 independent trade ledger. ENGINE and GEMINI confirmations are stored as distinct records.
// ENGINE and GEMINI outcomes are stored in separate, origin-tagged trade records.
import fs from 'node:fs';
import path from 'node:path';

const DATA_DIR = process.env.DATA_DIR || path.resolve(process.cwd(), 'data');
const HISTORY_FILE = path.join(DATA_DIR, 'tradeHistory.json');

function loadTrades() {
  try {
    const parsed = JSON.parse(fs.readFileSync(HISTORY_FILE, 'utf8'));
    return Array.isArray(parsed?.trades) ? parsed.trades : [];
  } catch { return []; }
}
let _trades = loadTrades();
function persistTrades() {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    const tmp = `${HISTORY_FILE}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify({ version: 1, savedAt: new Date().toISOString(), trades: _trades }, null, 2));
    fs.renameSync(tmp, HISTORY_FILE);
  } catch (error) {
    console.error('[HISTORY PERSISTENCE] Could not save trade history:', error.message);
  }
}


function normalizeDirection(v) {
  if (!v) return v;
  const s = String(v).toLowerCase();
  if (['bullish', 'buy', 'long', 'up', 'uptrend'].includes(s)) return 'BUY';
  if (['bearish', 'sell', 'short', 'down', 'downtrend'].includes(s)) return 'SELL';
  return v;
}
function isGeminiConfirmed(t) {
  if (!t || typeof t !== 'object') return false;
  if (t.isGeminiPending || t.geminiError) return false;
  const st = t.validatedStatus || t.status;
  return st === 'CONFIRMED' && t.entry != null;
}

function normalizeRow(t) {
  const d = t.details || t;
  const row = { ...d, id: t.id || d.id };
  // V7: preserve system identity and lifecycle fields through every read
  if (row.score20 != null) return { ...row, direction: normalizeDirection(row.direction), score: { ...(typeof row.score === 'object' ? row.score : {}), total: row.score20 } };
  const raw = typeof row.score === 'number' ? row.score : row.score?.total ?? row.validatedScore ?? 0;
  const score20 = raw > 16 ? Math.round(raw) : Math.round((raw / 16) * 20);
  return { ...row, direction: normalizeDirection(row.direction), score20, score: { ...(typeof row.score === 'object' ? row.score : {}), total: score20 } };
}

export function getSession(date = new Date()) {
  const h = date.getUTCHours();
  if (h >= 7 && h < 12) return 'London';
  if (h >= 12 && h < 17) return 'London/NY Overlap';
  if (h >= 17 && h < 22) return 'New York';
  return 'Asia';
}
export async function getHistory() {
  return _trades.map(normalizeRow);
}

export async function addTrade(trade, opts = {}) {
  // V7: each independent system may record its own confirmed signal. Pending/testing signals are not trades.
  const origin = String(trade?.signalOrigin || (trade?.source === 'ENGINE_INDEPENDENT' ? 'ENGINE' : 'GEMINI')).toUpperCase();
  const confirmed = ['CONFIRMED', 'TP1_HIT'].includes(String(trade?.validatedStatus || trade?.status || '').toUpperCase()) && trade?.entry != null;
  if (!opts.force && !confirmed && !trade?.isSample) {
    console.log(`[HISTORY BLOCKED] ${trade?.symbol} ${origin} is not confirmed; not saved as a trade`);
    return null;
  }
  const list = await getHistory();
  const direction = normalizeDirection(trade.direction);
  const today = new Date().toISOString().slice(0, 10);

  if (!opts.force) {
    const exists = list.find(t =>
      t.symbol === trade.symbol &&
      String(t.signalOrigin || 'GEMINI') === String(trade.signalOrigin || (trade.source === 'ENGINE_INDEPENDENT' ? 'ENGINE' : 'GEMINI')) &&
      Math.abs(Number(t.entry) - Number(trade.entry)) < 0.01 &&
      normalizeDirection(t.direction) === direction &&
      (t.createdAt?.startsWith(today) || (!t.result || t.result === 'OPEN'))
    );
    if (exists) return exists;
    if (trade.id && list.find(t => t.id === trade.id)) return list.find(t => t.id === trade.id);
  }

  const resolvedScore20 = trade.score20 ?? (typeof trade.score === 'number' ? trade.score : trade.score?.total) ?? 0;
  // Independent origins are retained as separate records; never merge their scores or outcomes.
  const entry = {
    id: trade.id || `${trade.symbol}-${Date.now()}`,
    symbol: trade.symbol,
    signalOrigin: origin,
    setupType: trade.structure?.type || (typeof trade.structure === 'string' ? trade.structure : null) || trade.entryModel || 'Unknown',
    zoneType: trade.orderBlocks?.[0]?.type || trade.breakers?.[0]?.type || trade.activeZone?.type || 'Unknown',
    timeframe: trade.tf || trade.entryTf || '1H',
    setupTf: trade.setupTf || null,
    entryTf: trade.entryTf || trade.tf || '1H',
    setupLabel: trade.setupLabel || null,
    zoneKey: trade.htfZone ? `${trade.htfZone.low.toFixed(2)}-${trade.htfZone.high.toFixed(2)}` : (trade.activeZone ? `${trade.activeZone.id || trade.activeZone.name || ''}` : null),
    session: getSession(),
    marketConditions: {
      trend: trade.trend,
      htfBias: trade.htfBias || trade.bias || 'Unknown',
      liquiditySwept: trade.liquidity?.liquiditySwept || false,
      sweepType: trade.liquidity?.swept || trade.liquidityLabel || 'None',
      displacement: trade.displacement?.isDisplacement || false,
      displacementRatio: trade.displacement?.bodyRatio || 0,
      hasFVG: (trade.fvgs?.length || 0) > 0,
      hasBreaker: (trade.breakers?.length || 0) > 0,
      engulfing: trade.engulfing?.type || 'None',
      rejection: trade.rejection?.bullish || trade.rejection?.bearish || false,
    },
    direction, entry: trade.entry, sl: trade.sl, tp1: trade.tp1, tp2: trade.tp2, rr: trade.rr,
    score20: resolvedScore20,
    validatedScore: trade.validatedScore ?? Math.round((resolvedScore20 / 20) * 16),
    score: { total: resolvedScore20, grade: trade.grade || 'C', label: trade.finalDecision || '' },
    grade: trade.grade || 'C',
    scoreBreakdown: trade.scoreBreakdown || trade.score?.breakdown || {},
    entryModel: trade.entryModel || null,
    finalDecision: trade.finalDecision || null,
    reasoningFor: trade.reasoningFor || null,
    reasoningAgainst: trade.reasoningAgainst || null,
    invalidation: trade.invalidation || null,
    activeZone: trade.activeZone || null,
    reactionZones: trade.reactionZones || [],
    zoneSource: trade.zoneSource || (origin === 'ENGINE' ? 'SMC-ENGINE' : 'GEMINI'),
    signalType: trade.signalType || null,
    alertType: trade.alertType || 'NO ALERT',
    alertReason: trade.alertReason || '',
    source: trade.source || '',
    status: trade.status,
    validatedStatus: trade.validatedStatus || trade.status,
    explanation: trade.aiExplanation || trade.explanation,
    aiExplanation: trade.aiExplanation || trade.explanation || '',
    isSample: trade.isSample || false,
    confirmedAt: trade.confirmedAt || new Date().toISOString(),
    createdAt: new Date().toISOString(),
    result: 'OPEN', exitPrice: null, pnlR: null, rrAchieved: null, beAt: null
  };

  _trades.unshift(entry);
  _trades = _trades.slice(0, 2000);
  persistTrades();
  return entry;
}

export async function addPartialResult(id, { exitPrice, pnlR, percentClosed }) {
  const t = _trades.find(x => x.id === id);
  if (!t) return null;
  if (['WIN', 'LOSS', 'BE', 'EXPIRED', 'CANCELLED'].includes(String(t.result || '').toUpperCase())) throw new Error('Trade is already closed');
  const price = Number(exitPrice), r = Number(pnlR), pct = Number(percentClosed);
  if (!Number.isFinite(price) || !Number.isFinite(r) || !Number.isFinite(pct) || pct <= 0 || pct > 100) throw new Error('Enter a valid exit price, realized R and closed percentage (1–100)');
  t.partials = Array.isArray(t.partials) ? t.partials : [];
  const alreadyClosed = t.partials.reduce((sum, p) => sum + Number(p.percentClosed || 0), 0);
  if (alreadyClosed + pct > 100.0001) throw new Error('Total closed percentage cannot exceed 100%');
  t.partials.push({ exitPrice: price, pnlR: r, percentClosed: pct, closedAt: new Date().toISOString() });
  t.realizedPartialR = t.partials.reduce((sum, p) => sum + (Number(p.pnlR || 0) * Number(p.percentClosed || 0) / 100), 0);
  t.updatedAt = new Date().toISOString();
  persistTrades();
  return t;
}

export async function moveTradeStopToBE(id) {
  const t = _trades.find(x => x.id === id);
  if (!t) return null;
  if (['WIN', 'LOSS', 'BE', 'EXPIRED', 'CANCELLED'].includes(String(t.result || '').toUpperCase())) throw new Error('Trade is already closed');
  t.sl = t.entry;
  t.stopMovedToBEAt = new Date().toISOString();
  t.updatedAt = new Date().toISOString();
  persistTrades();
  return t;
}

export async function updateTradeResult(id, result, exitPrice, pnlR, opts = {}) {
  const t = _trades.find(x => x.id === id);
  if (!t) return null;
  if (result === 'CANCELLED') {
    t.result = 'CANCELLED'; t.status = 'CANCELLED'; t.pnlR = 0; t.rrAchieved = 0;
    t.cancelledAt = new Date().toISOString(); t.closedAt = new Date().toISOString();
  } else {
    const finalR = Number(pnlR);
    if (!Number.isFinite(finalR) || !Number.isFinite(Number(exitPrice))) throw new Error('A valid final exit price and realized R are required');
    const partialR = (t.partials || []).reduce((sum, p) => sum + (Number(p.pnlR || 0) * Number(p.percentClosed || 0) / 100), 0);
    const closedPct = (t.partials || []).reduce((sum, p) => sum + Number(p.percentClosed || 0), 0);
    const remainingPct = Math.max(0, 100 - closedPct);
    if (remainingPct <= 0) throw new Error('All position size has already been closed in partial exits');
    const totalR = partialR + (finalR * remainingPct / 100);
    t.exitPrice = Number(exitPrice);
    t.finalLegR = finalR;
    t.remainingPercentClosed = remainingPct;
    t.pnlR = Math.round(totalR * 10000) / 10000;
    t.rrAchieved = t.pnlR;
    t.result = t.pnlR > 0 ? 'WIN' : t.pnlR < 0 ? 'LOSS' : 'BE';
    t.status = t.result;
    t.closedAt = new Date().toISOString();
  }
  t.updatedAt = new Date().toISOString();
  persistTrades();
  return t;
}
export async function deleteTrade(id) {
  _trades = _trades.filter(t => t.id !== id);
  persistTrades();
  return await getHistory();
}
export async function deleteDuplicates() {
  const list = await getHistory();
  const seen = new Set(); const clean = [];
  for (const t of list) {
    const key = `${String(t.signalOrigin || 'GEMINI').toUpperCase()}-${t.symbol}-${t.entry}-${normalizeDirection(t.direction)}-${t.createdAt?.slice(0, 10)}`;
    if (seen.has(key)) continue;
    seen.add(key); clean.push(t);
  }
  const removed = list.length - clean.length;
  _trades = clean;
  persistTrades();
  return { removed, trades: clean };
}
export async function getTradesToday(symbol) {
  const today = new Date().toISOString().slice(0, 10);
  return (await getHistory()).filter(t => t.symbol === symbol && t.createdAt?.startsWith(today) && t.result !== 'CANCELLED');
}
export async function getTradesForZone(symbol, zoneKey) {
  if (!zoneKey) return [];
  return (await getHistory()).filter(t => t.symbol === symbol && t.zoneKey === zoneKey && t.result !== 'CANCELLED');
}
export async function getStats() {
  const list = await getHistory();
  const closed = list.filter(t => ['WIN', 'LOSS', 'BE'].includes(t.result));
  const open = list.filter(t => !t.result || t.result === 'OPEN');
  const wins = closed.filter(t => t.result === 'WIN');
  const losses = closed.filter(t => t.result === 'LOSS');
  const breakevens = closed.filter(t => t.result === 'BE');
  const avgWin = wins.length ? wins.reduce((a, t) => a + (t.pnlR || 0), 0) / wins.length : 0;
  const avgLoss = losses.length ? Math.abs(losses.reduce((a, t) => a + (t.pnlR || 0), 0) / losses.length) : 0;
  const winRate = closed.length ? wins.length / closed.length : null;
  const expectancy = winRate == null ? 0 : (winRate * avgWin) - ((1 - winRate) * avgLoss);
  const totalRClosed = closed.reduce((a, t) => a + (t.pnlR || 0), 0);
  const openPotentialR = open.reduce((a, t) => a + (Number(t.rr) || 0), 0);
  const bySystem = Object.fromEntries(['ENGINE', 'GEMINI'].map(system => {
    const rows = list.filter(t => String(t.signalOrigin || 'GEMINI').toUpperCase() === system);
    const done = rows.filter(t => ['WIN', 'LOSS', 'BE'].includes(t.result));
    const w = done.filter(t => t.result === 'WIN').length;
    const l = done.filter(t => t.result === 'LOSS').length;
    const gp = done.filter(t => Number(t.pnlR) > 0).reduce((a,t)=>a+Number(t.pnlR),0);
    const gl = Math.abs(done.filter(t => Number(t.pnlR) < 0).reduce((a,t)=>a+Number(t.pnlR),0));
    const net = done.reduce((a,t)=>a+Number(t.pnlR||0),0);
    return [system, { signals: rows.length, closed: done.length, open: rows.filter(t => !t.result || t.result === 'OPEN').length, wins:w, losses:l, winRate:done.length ? +(w/done.length*100).toFixed(1) : null, profitFactor:gl ? +(gp/gl).toFixed(2) : (gp ? null : 0), expectancy:done.length ? +(net/done.length).toFixed(3) : null, totalR:+net.toFixed(3) }];
  }));
  return {
    bySystem,
    total: list.length, closed: closed.length, open: open.length,
    wins: wins.length, losses: losses.length, breakevens: breakevens.length,
    winRate: winRate == null ? null : Math.round(winRate * 1000) / 10,
    winRateLabel: winRate == null ? '—' : `${(winRate * 100).toFixed(1)}%`,
    avgWin: Math.round(avgWin * 100) / 100, avgLoss: Math.round(avgLoss * 100) / 100,
    expectancy: Math.round(expectancy * 100) / 100,
    totalR: Math.round(totalRClosed * 100) / 100,
    openPotentialR: Math.round(openPotentialR * 100) / 100,
    projection100: {
      conservative: { winRate: 40, net: 40 * 2 * 50 - 60 * 50 },
      moderate: { winRate: 45, net: 45 * 2 * 50 - 55 * 50 },
      yourActual: { winRate: winRate == null ? 0 : Math.round(winRate * 100), net: Math.round(expectancy * 50 * 100) }
    }
  };
}
