import fs from 'fs';
import path from 'path';
const FILE = path.join(process.cwd(), 'data', 'history.json');

// INTEGRATED FIX: Normalize direction everywhere — Gemini sends Bullish/Bearish, Telegram says BUY/SELL, Tracker sends SELL.
// Without this, same trade = 3 different directions, dedupe + filters never match.
function normalizeDirection(v) {
  if (!v) return v;
  const s = String(v).toLowerCase();
  if (['bullish', 'buy', 'long', 'up', 'uptrend'].includes(s)) return 'BUY';
  if (['bearish', 'sell', 'short', 'down', 'downtrend'].includes(s)) return 'SELL';
  return v;
}

function normalizeRow(t) {
  if (t.score20 != null) return { ...t, direction: normalizeDirection(t.direction), score: { ...(typeof t.score === 'object' ? t.score : {}), total: t.score20 } };
  const raw = typeof t.score === 'number' ? t.score : t.score?.total ?? t.validatedScore ?? 0;
  const score20 = raw > 16 ? Math.round(raw) : Math.round((raw / 16) * 20);
  return { ...t, direction: normalizeDirection(t.direction), score20, score: { ...(typeof t.score === 'object' ? t.score : {}), total: score20 } };
}

export function getHistory() {
  try {
    if (!fs.existsSync(FILE)) return [];
    const raw = JSON.parse(fs.readFileSync(FILE, 'utf8'));
    return (Array.isArray(raw) ? raw : []).map(normalizeRow);
  } catch { return []; }
}
export function getSession(date = new Date()) {
  const h = date.getUTCHours();
  if (h >= 7 && h < 12) return 'London';
  if (h >= 12 && h < 17) return 'London/NY Overlap';
  if (h >= 17 && h < 22) return 'New York';
  return 'Asia';
}

// INTEGRATED FIX: addTrade now returns the ENTRY (not the whole list), and accepts { force: true } for manual restore.
// Manual restore must bypass dedupe — otherwise re-adding the BTC trade after a redeploy that left a stale OPEN row does nothing silently.
export function addTrade(trade, opts = {}) {
  const list = getHistory();
  const direction = normalizeDirection(trade.direction);
  const today = new Date().toISOString().slice(0, 10);
  if (!opts.force) {
    const exists = list.find(t =>
      t.symbol === trade.symbol &&
      Math.abs(Number(t.entry) - Number(trade.entry)) < 0.01 &&
      normalizeDirection(t.direction) === direction &&
      (t.createdAt?.startsWith(today) || (!t.result || t.result === 'OPEN'))
    );
    if (exists) return exists; // return the existing entry, not list
    if (trade.id && list.find(t => t.id === trade.id)) return list.find(t => t.id === trade.id);
  }
  const resolvedScore20 = trade.score20 ?? (typeof trade.score === 'number' ? trade.score : trade.score?.total) ?? 0;
  const entry = {
    id: trade.id || `${trade.symbol}-${Date.now()}`,
    symbol: trade.symbol,
    setupType: trade.structure?.type || trade.entryModel || 'Unknown',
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
      sweepType: trade.liquidity?.swept || 'None',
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
    signalType: trade.signalType || null,
    alertType: trade.alertType || 'NO ALERT',
    alertReason: trade.alertReason || '',
    source: trade.source || '',
    status: trade.status,
    explanation: trade.aiExplanation || trade.explanation,
    aiExplanation: trade.aiExplanation || trade.explanation || '',
    createdAt: new Date().toISOString(),
    result: 'OPEN', exitPrice: null, pnlR: null, rrAchieved: null, beAt: null
  };
  list.unshift(entry);
  fs.mkdirSync(path.dirname(FILE), { recursive: true });
  fs.writeFileSync(FILE, JSON.stringify(list.slice(0, 1000), null, 2));
  return entry;
}
export function updateTradeResult(id, result, exitPrice, pnlR, opts = {}) {
  const list = getHistory(); const t = list.find(x => x.id === id);
  if (t) {
    if (result === 'BE' && opts.moveSLToBE) {
      t.sl = t.entry; t.status = 'BE'; t.beAt = new Date().toISOString();
    } else if (result === 'CANCELLED') {
      t.result = 'CANCELLED'; t.status = 'CANCELLED'; t.pnlR = 0; t.rrAchieved = 0;
      t.cancelledAt = new Date().toISOString(); t.closedAt = new Date().toISOString();
    } else {
      t.result = result; t.exitPrice = exitPrice; t.pnlR = pnlR;
      t.rrAchieved = pnlR; t.closedAt = new Date().toISOString();
    }
    fs.writeFileSync(FILE, JSON.stringify(list, null, 2));
  }
  return t;
}
export function deleteTrade(id) {
  const list = getHistory();
  const filtered = list.filter(t => t.id !== id);
  fs.writeFileSync(FILE, JSON.stringify(filtered, null, 2));
  return filtered;
}
export function deleteDuplicates() {
  const list = getHistory();
  const seen = new Set(); const clean = [];
  for (const t of list) {
    const key = `${t.symbol}-${t.entry}-${normalizeDirection(t.direction)}-${t.createdAt?.slice(0, 10)}`;
    if (seen.has(key)) continue;
    seen.add(key); clean.push(t);
  }
  fs.writeFileSync(FILE, JSON.stringify(clean, null, 2));
  return { removed: list.length - clean.length, trades: clean };
}
export function getTradesToday(symbol) {
  const today = new Date().toISOString().slice(0, 10);
  return getHistory().filter(t => t.symbol === symbol && t.createdAt?.startsWith(today) && t.result !== 'CANCELLED');
}
export function getTradesForZone(symbol, zoneKey) {
  if (!zoneKey) return [];
  return getHistory().filter(t => t.symbol === symbol && t.zoneKey === zoneKey && t.result !== 'CANCELLED');
}
export function getStats() {
  const list = getHistory();
  const closed = list.filter(t => ['WIN', 'LOSS'].includes(t.result));
  const open = list.filter(t => !t.result || t.result === 'OPEN');
  const wins = closed.filter(t => t.result === 'WIN');
  const losses = closed.filter(t => t.result === 'LOSS');
  const avgWin = wins.length ? wins.reduce((a, t) => a + (t.pnlR || 0), 0) / wins.length : 0;
  const avgLoss = losses.length ? Math.abs(losses.reduce((a, t) => a + (t.pnlR || 0), 0) / losses.length) : 0;
  const winRate = closed.length ? wins.length / closed.length : null;
  const expectancy = winRate == null ? 0 : (winRate * avgWin) - ((1 - winRate) * avgLoss);
  const totalRClosed = closed.reduce((a, t) => a + (t.pnlR || 0), 0);
  const openPotentialR = open.reduce((a, t) => a + (Number(t.rr) || 0), 0);
  return {
    total: list.length, closed: closed.length, open: open.length,
    wins: wins.length, losses: losses.length,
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
