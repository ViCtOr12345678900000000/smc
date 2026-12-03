import { getCandles } from './marketData.js';
import { runSMCEngine } from '../engine/index.js';
import { getSettings } from './settings.js';

// INTEGRATED: Single backtest logic, used by /api/backtest + Analytics + anywhere else.
// - Same engine as live, same frozen rules as live
// - No Gemini, no Telegram. Engine score is the filter, not engine CONFIRMED.
// - Score is /20 like live, not /14.

export async function runBacktest({ symbol = 'XAUUSD', tf = '1H', limit = 2000, minScore, minRR } = {}) {
  const settings = getSettings();
  // Frozen wins over what frontend sends — otherwise frontend can cheat the test
  const useScore = settings.rulesFrozen ? 15 : (minScore ?? settings.minScore ?? 15);
  const useRR = settings.rulesFrozen ? 2.5 : (minRR ?? settings.minRR ?? 2.5);

  const candles = await getCandles(symbol, tf, limit);
  if (!candles?.length) throw new Error(`No candles for ${symbol}`);

  const trades = [];
  let equity = 5000, peak = 5000, maxDD = 0; // Same as Settings: $5000, $50 risk
  const equityCurve = [{ day: candles[0].time, equity }];
  const usedZones = new Set();
  const perDay = new Map();

  for (let i = 100; i < candles.length - 5; i++) {
    const slice = candles.slice(0, i + 1);
    const result = runSMCEngine(slice, symbol, 'Neutral', tf);

    // FIX: Don't trust result.status. Score it ourselves from engine hints, same as Gemini is instructed.
    const score = result.score?.total ?? 0; // must be /20 in engine/index.js
    if (score < useScore) continue;
    if ((result.rr ?? 0) < useRR) continue;
    if (!result.entry || !result.sl || !result.tp1) continue;
    if (settings.requireSweep && !(result.liquidity?.swept || result.sweep)) continue;
    if (settings.requireDisplacement && !result.displacement) continue;

    // FIX: Dedup by ZONE, not by price. Old: Math.abs(entry-lastEntry)<0.01 missed different zones at same price.
    const zoneKey = `${result.entryModel || 'OB'}-${result.sl?.toFixed(2)}-${result.tp1?.toFixed(2)}`;
    if (usedZones.has(zoneKey)) continue;
    const day = new Date(candles[i].time).toISOString().slice(0, 10);
    if ((perDay.get(day) || 0) >= (settings.maxTradesPerDay || 2)) continue;

    const future = candles.slice(i + 1, i + 51); // 50 bars to play out, not 20
    let outcome = 'OPEN', pnlR = 0, exitPrice = result.entry;
    for (const c of future) {
      const isBull = result.direction === 'Bullish' || result.direction === 'BUY';
      const hitSL = isBull ? c.low <= result.sl : c.high >= result.sl;
      const hitTP = isBull ? c.high >= result.tp1 : c.low <= result.tp1;
      if (hitSL && hitTP) { outcome = 'LOSS'; pnlR = -1; exitPrice = result.sl; break; } // same bar = SL first, conservative
      if (hitSL) { outcome = 'LOSS'; pnlR = -1; exitPrice = result.sl; break; }
      if (hitTP) { outcome = 'WIN'; pnlR = result.rr; exitPrice = result.tp1; break; }
    }
    if (outcome === 'OPEN') continue;

    usedZones.add(zoneKey);
    perDay.set(day, (perDay.get(day) || 0) + 1);
    equity += pnlR * 50; // $50 risk, same as live
    peak = Math.max(peak, equity);
    maxDD = Math.min(maxDD, (equity - peak) / peak * 100);
    equityCurve.push({ day: candles[i].time, equity: Math.round(equity) });

    trades.push({
      id: `BT-${i}`, symbol, direction: result.direction,
      entry: result.entry, sl: result.sl, tp1: result.tp1, rr: result.rr,
      score, grade: result.score?.grade, entryModel: result.entryModel,
      zoneSource: result.zoneSource, outcome, pnlR, exitPrice,
      time: new Date(candles[i].time).toISOString(),
    });
    // FIX: Removed i += 10. Old code skipped 10 bars and missed setups. Per-day + zone dedup already prevents spam.
  }

  const wins = trades.filter(t => t.outcome === 'WIN').length;
  return {
    symbol, tf, totalTrades: trades.length, wins, losses: trades.length - wins,
    winRate: trades.length ? Math.round(wins / trades.length * 1000) / 10 : 0,
    netR: Math.round(trades.reduce((a, t) => a + t.pnlR, 0) * 100) / 100,
    finalEquity: equity, maxDrawdown: Math.round(maxDD * 100) / 100,
    equityCurve, trades: trades.slice(0, 100),
    settingsUsed: { minScore: useScore, minRR: useRR, frozen: !!settings.rulesFrozen },
  };
}