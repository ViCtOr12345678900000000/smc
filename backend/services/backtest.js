// backend/services/backtest.js — Real Engine Replay, no repainting, no future leak
import { getCandles, normalizeSymbol } from './marketData.js';
import { getSettings } from './settings.js';
import { runSMCEngine } from '../engine/index.js';

export async function runBacktest({ symbol, tf = '1H', limit = 2000, minScore, minRR }) {
  symbol = normalizeSymbol(symbol);
  const settings = await getSettings();

  // FROZEN rules win — frontend values ignored when frozen, same as live
  const useMinScore = settings.rulesFrozen ? (settings.frozenRules?.minScore ?? settings.minScore ?? 15) : (minScore ?? settings.minScore ?? 15);
  const useMinRR = settings.rulesFrozen ? (settings.frozenRules?.minRR ?? settings.minRR ?? 2) : (minRR ?? settings.minRR ?? 2);

  const candles = await getCandles(symbol, tf, limit);
  if (!candles || candles.length < 50) {
    return { symbol, tf, totalTrades: 0, winRate: 0, netR: 0, finalEquity: 5000, maxDrawdown: 0, equityCurve: [], trades: [], settingsUsed: { minScore: useMinScore, minRR: useMinRR, frozen: !!settings.rulesFrozen }, error: 'Not enough candles' };
  }

  let equity = 5000;
  let peak = 5000;
  let maxDD = 0;
  const trades = [];
  const equityCurve = [{ day: candles[0]?.time || 0, equity: 5000 }];

  // Replay: engine only sees candles up to i, never future candles
  for (let i = 50; i < candles.length; i++) {
    const slice = candles.slice(0, i + 1);
    let engine;
    try {
      engine = runSMCEngine(slice, symbol, 'Neutral', tf);
    } catch { continue; }
    if (!engine?.entry || !engine?.sl || !engine?.tp1) continue;

    const score = engine.score?.total ?? 0;
    const rr = engine.rr ?? 0;
    if (score < useMinScore) continue;
    if (rr < useMinRR) continue;

    // Simulate outcome on FUTURE candles only (i+1 onwards) — no lookahead in decision
    const entry = Number(engine.entry);
    const sl = Number(engine.sl);
    const tp1 = Number(engine.tp1);
    const isBuy = String(engine.direction || '').toLowerCase().includes('bull') || String(engine.direction || '').toLowerCase().includes('buy');
    let outcome = null;
    let exitPrice = null;
    for (let j = i + 1; j < candles.length; j++) {
      const c = candles[j];
      if (isBuy) {
        if (c.low <= sl) { outcome = 'LOSS'; exitPrice = sl; break; }
        if (c.high >= tp1) { outcome = 'WIN'; exitPrice = tp1; break; }
      } else {
        if (c.high >= sl) { outcome = 'LOSS'; exitPrice = sl; break; }
        if (c.low <= tp1) { outcome = 'WIN'; exitPrice = tp1; break; }
      }
    }
    if (!outcome) continue; // still open at end of data — don't count

    const pnlR = outcome === 'WIN' ? rr : -1;
    const risk = 50; // $50 risk per trade, same as live text
    equity += pnlR * risk;
    if (equity > peak) peak = equity;
    const dd = peak > 0 ? ((peak - equity) / peak) * 100 : 0;
    if (dd > maxDD) maxDD = dd;

    trades.push({
      id: `${symbol}-${entry}-${i}`,
      symbol,
      direction: isBuy ? 'BUY' : 'SELL',
      entry, sl, tp1,
      rr: Number(rr.toFixed(2)),
      score,
      outcome,
      pnlR: Number(pnlR.toFixed(2)),
      time: candles[i]?.time || null,
    });
    equityCurve.push({ day: candles[i]?.time || i, equity: Number(equity.toFixed(2)) });
    i += 5; // skip ahead so one zone doesn't produce 20 duplicate trades
  }

  const wins = trades.filter(t => t.outcome === 'WIN').length;
  const winRate = trades.length ? Math.round((wins / trades.length) * 100) : 0;
  const netR = Number(trades.reduce((a, t) => a + t.pnlR, 0).toFixed(2));

  return {
    symbol, tf, limit,
    totalTrades: trades.length,
    winRate,
    netR,
    finalEquity: Number(equity.toFixed(2)),
    maxDrawdown: Number(maxDD.toFixed(2)),
    equityCurve,
    trades,
    settingsUsed: { minScore: useMinScore, minRR: useMinRR, frozen: !!settings.rulesFrozen },
  };
}