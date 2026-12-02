import fs from 'fs';
import path from 'path';
const FILE = path.join(process.cwd(), 'data', 'history.json');
export function getHistory() { try { if (!fs.existsSync(FILE)) return []; return JSON.parse(fs.readFileSync(FILE,'utf8')); } catch { return []; } }
export function getSession(date = new Date()) {
  const h = date.getUTCHours();
  if (h >= 7 && h < 12) return 'London';
  if (h >= 12 && h < 17) return 'London/NY Overlap';
  if (h >= 17 && h < 22) return 'New York';
  return 'Asia';
}
export function addTrade(trade) {
  const list = getHistory();
  // DEDUPE: same symbol + entry + direction today = already saved, don't re-add
  const today = new Date().toISOString().slice(0,10);
  const exists = list.find(t =>
    t.symbol === trade.symbol &&
    Math.abs(Number(t.entry) - Number(trade.entry)) < 0.01 &&
    t.direction === trade.direction &&
    t.createdAt?.startsWith(today)
  );
  if (exists) return list;
  if (list.find(t => t.id === trade.id)) return list;
  const entry = {
    id: trade.id || `${trade.symbol}-${Date.now()}`,
    symbol: trade.symbol,
    setupType: trade.structure?.type || 'Unknown',
    zoneType: trade.orderBlocks?.[0]?.type || trade.breakers?.[0]?.type || 'Unknown',
    timeframe: trade.tf || trade.entryTf || '1H',
    setupTf: trade.setupTf || null,
    entryTf: trade.entryTf || trade.tf || '1H',
    setupLabel: trade.setupLabel || null,
    zoneKey: trade.htfZone ? `${trade.htfZone.low.toFixed(2)}-${trade.htfZone.high.toFixed(2)}` : null,
    session: getSession(),
    marketConditions: {
      trend: trade.trend,
      htfBias: trade.htfBias || 'Unknown',
      liquiditySwept: trade.liquidity?.liquiditySwept || false,
      sweepType: trade.liquidity?.swept || 'None',
      displacement: trade.displacement?.isDisplacement || false,
      displacementRatio: trade.displacement?.bodyRatio || 0,
      hasFVG: (trade.fvgs?.length || 0) > 0,
      hasBreaker: (trade.breakers?.length || 0) > 0,
      engulfing: trade.engulfing?.type || 'None',
      rejection: trade.rejection?.bullish || trade.rejection?.bearish || false,
    },
    direction: trade.direction, entry: trade.entry, sl: trade.sl, tp1: trade.tp1, tp2: trade.tp2, rr: trade.rr,
    score: trade.score?.total ?? trade.validatedScore ?? 0,
    scoreBreakdown: trade.score?.breakdown || {},
    status: trade.status,
    explanation: trade.aiExplanation || trade.explanation,
    createdAt: new Date().toISOString(),
    result: 'OPEN', exitPrice: null, pnlR: null, rrAchieved: null, beAt: null
  };
  list.unshift(entry);
  fs.mkdirSync(path.dirname(FILE), {recursive:true});
  fs.writeFileSync(FILE, JSON.stringify(list.slice(0,1000), null, 2));
  return list;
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
    const key = `${t.symbol}-${t.entry}-${t.direction}-${t.createdAt?.slice(0,10)}`;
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
  const closed = list.filter(t => ['WIN','LOSS'].includes(t.result));
  const wins = closed.filter(t => t.result === 'WIN');
  const losses = closed.filter(t => t.result === 'LOSS');
  const avgWin = wins.length ? wins.reduce((a,t)=>a+(t.pnlR||0),0)/wins.length : 0;
  const avgLoss = losses.length ? Math.abs(losses.reduce((a,t)=>a+(t.pnlR||0),0)/losses.length) : 0;
  const winRate = closed.length ? wins.length/closed.length : 0;
  const expectancy = (winRate * avgWin) - ((1-winRate) * avgLoss);
  return {
    total: list.length, closed: closed.length, open: list.filter(t=>t.result==='OPEN').length,
    wins: wins.length, losses: losses.length,
    winRate: Math.round(winRate*1000)/10,
    avgWin: Math.round(avgWin*100)/100, avgLoss: Math.round(avgLoss*100)/100,
    expectancy: Math.round(expectancy*100)/100,
    totalR: Math.round(closed.reduce((a,t)=>a+(t.pnlR||0),0)*100)/100,
    projection100: {
      conservative: { winRate: 40, net: 40*2*50 - 60*50 },
      moderate: { winRate: 45, net: 45*2*50 - 55*50 },
      yourActual: { winRate: Math.round(winRate*100), net: Math.round(expectancy*50*100) }
    }
  };
}