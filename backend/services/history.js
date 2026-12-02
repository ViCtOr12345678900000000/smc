import fs from 'fs';
import path from 'path';
const FILE = path.join(process.cwd(), 'data', 'history.json');
export function getHistory() { try { if (!fs.existsSync(FILE)) return []; return JSON.parse(fs.readFileSync(FILE,'utf8')); } catch { return []; } }

// NEW: Get session from time — London / NY / Asia
export function getSession(date = new Date()) {
  const h = date.getUTCHours();
  if (h >= 7 && h < 12) return 'London';
  if (h >= 12 && h < 17) return 'London/NY Overlap';
  if (h >= 17 && h < 22) return 'New York';
  return 'Asia';
}

export function addTrade(trade) {
  const list = getHistory();
  if (list.find(t => t.id === trade.id)) return list;
  const entry = {
    id: trade.id || `${trade.symbol}-${Date.now()}`,
    symbol: trade.symbol,
    // Setup Type & Market Conditions — NEW
    setupType: trade.structure?.type || 'Unknown', // BOS / CHOCH
    zoneType: trade.orderBlocks?.[0]?.type || trade.breakers?.[0]?.type || 'Unknown', // OB / Breaker / FVG
    timeframe: trade.tf || '15m',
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
    // Trade Plan
    direction: trade.direction, entry: trade.entry, sl: trade.sl, tp1: trade.tp1, tp2: trade.tp2, rr: trade.rr,
    score: trade.score?.total ?? trade.validatedScore ?? 0,
    scoreBreakdown: trade.score?.breakdown || {},
    status: trade.status,
    explanation: trade.aiExplanation || trade.explanation,
    createdAt: new Date().toISOString(),
    result: 'OPEN', exitPrice: null, pnlR: null, rrAchieved: null
  };
  list.unshift(entry);
  fs.mkdirSync(path.dirname(FILE), {recursive:true});
  fs.writeFileSync(FILE, JSON.stringify(list.slice(0,1000), null, 2));
  return list;
}
export function updateTradeResult(id, result, exitPrice, pnlR) {
  const list = getHistory(); const t = list.find(x => x.id === id);
  if (t) {
    t.result = result; t.exitPrice = exitPrice; t.pnlR = pnlR;
    // R:R Achieved = actual R won/lost
    t.rrAchieved = pnlR;
    t.closedAt = new Date().toISOString();
    fs.writeFileSync(FILE, JSON.stringify(list, null, 2));
  }
  return t;
}
export function getStats() {
  const list = getHistory(); const closed = list.filter(t => t.result !== 'OPEN');
  const wins = closed.filter(t => t.result === 'WIN');
  const losses = closed.filter(t => t.result === 'LOSS');
  const avgWin = wins.length ? wins.reduce((a,t)=>a+(t.pnlR||0),0)/wins.length : 0;
  const avgLoss = losses.length ? Math.abs(losses.reduce((a,t)=>a+(t.pnlR||0),0)/losses.length) : 0;
  const winRate = closed.length ? wins.length/closed.length : 0;
  // EXPECTANCY = (Win% * Avg Win) - (Loss% * Avg Loss) — THE key metric
  const expectancy = (winRate * avgWin) - ((1-winRate) * avgLoss);
  return {
    total: list.length, closed: closed.length, open: list.length - closed.length,
    wins: wins.length, losses: losses.length,
    winRate: Math.round(winRate*1000)/10,
    avgWin: Math.round(avgWin*100)/100, avgLoss: Math.round(avgLoss*100)/100,
    expectancy: Math.round(expectancy*100)/100, // >0 = profitable system
    totalR: Math.round(closed.reduce((a,t)=>a+(t.pnlR||0),0)*100)/100,
    // Prop firm projection: $50 risk, 100 trades
    projection100: {
      conservative: { winRate: 40, net: 40*2*50 - 60*50 },
      moderate: { winRate: 45, net: 45*2*50 - 55*50 },
      yourActual: { winRate: Math.round(winRate*100), net: Math.round(expectancy*50*100) }
    }
  };
}