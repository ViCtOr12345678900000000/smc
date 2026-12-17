// backend/services/backtest.js — Real Engine Replay, no repainting, no future leak
import { getCandles, normalizeSymbol } from './marketData.js';
import { getSettings } from './settings.js';
import { runSMCEngine } from '../engine/index.js';
import { qualifiesExecutableRR } from './riskRewardPolicy.js';

function gradeFromScore100(s) {
  if (s >= 90) return 'A+';
  if (s >= 75) return 'A';
  if (s >= 60) return 'B';
  if (s >= 40) return 'C';
  return 'D';
}

export async function runBacktest({ symbol, tf = '1H', limit = 2000, minScore, minRR, costs = {} }) {
  symbol = normalizeSymbol(symbol);

  // OPTION A: Only valid setup TFs allowed. 5m/15m/30m are not entry TFs.
  // They are confirmation TFs only — live and backtest must match.
  const ALLOWED_TFS = ['1H', '4H', '1D', '1W'];
  if (!ALLOWED_TFS.includes(tf)) {
    return {
      symbol, tf, totalTrades: 0, winRate: 0, netR: 0,
      finalEquity: 5000, maxDrawdown: 0, equityCurve: [], trades: [],
      settingsUsed: { minScore: minScore ?? 75, minRR: minRR ?? 1, frozen: false },
      error: `${tf} is not a setup TF. Use 1H, 4H, 1D or 1W. 5m/15m/30m are confirmation TFs only.`
    };
  }

  const settings = await getSettings();

  // FROZEN rules win — frontend values ignored when frozen, same as live
  const useMinScore = settings.rulesFrozen ? (settings.frozenRules?.minScore100 ?? settings.minScore100 ?? 75) : (minScore ?? settings.minScore100 ?? 75);
  const useMinRR = settings.rulesFrozen ? (settings.frozenRules?.minRR ?? settings.minRR ?? 1) : (minRR ?? settings.minRR ?? 1);

  const candles = await getCandles(symbol, tf, limit);
  if (!candles || candles.length < 50) {
    return { symbol, tf, totalTrades: 0, winRate: 0, netR: 0, finalEquity: 5000, maxDrawdown: 0, equityCurve: [], trades: [], settingsUsed: { minScore: useMinScore, minRR: useMinRR, frozen: !!settings.rulesFrozen }, error: 'Not enough candles' };
  }

  // Costs are expressed in R per completed trade. Defaults are zero only because
  // broker-specific spread/commission/slippage data is not available here; reports
  // expose the assumptions so a zero-cost run cannot be mistaken for live realism.
  const costAssumptions = { spreadR: Math.max(0, Number(costs.spreadR) || 0), commissionR: Math.max(0, Number(costs.commissionR) || 0), slippageR: Math.max(0, Number(costs.slippageR) || 0), financingR: Math.max(0, Number(costs.financingR) || 0) };
  const totalCostR = Object.values(costAssumptions).reduce((a, b) => a + b, 0);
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
    if (!engine?.entry || !engine?.sl || !engine?.tp1 || !engine?.tp2) continue;

    // Engine and backtest both use the canonical 0–100 score.
    const score = Number(engine.score100 ?? engine.score?.total ?? 0);
    const grade = gradeFromScore100(score);
    if (score < useMinScore) continue;

    // Filter and pay out on TP1: this is the executable first target and the RR shown to traders.
    const entry = Number(engine.entry);
    const sl = Number(engine.sl);
    const tp1 = Number(engine.tp1);
    const tp2 = Number(engine.tp2);
    const isBuy = String(engine.direction || '').toLowerCase().includes('bull') || String(engine.direction || '').toLowerCase().includes('buy');
    const risk = Math.abs(entry - sl);
    if (!risk) continue;
    const rrTP1 = Math.abs(tp1 - entry) / risk; // ~1.5, what you actually get paid
    const rrTP2 = Math.abs(tp2 - entry) / risk; // informational only; TP2 does not qualify a TP1 trade
    if (!qualifiesExecutableRR(rrTP1, useMinRR)) continue;
    const rr = rrTP1;

    // Simulate outcome on FUTURE candles only (i+1 onwards) — no lookahead in decision
    // FIX #3: Must actually fill at entry first. Before: assumed instant fill at OB mid
    // even if price never returned there -> fake 88% WR.
    let outcome = null;
    let exitPrice = null;
    let filled = false;
    for (let j = i + 1; j < candles.length; j++) {
      const c = candles[j];
      if (!filled) {
        // Check invalidation before fill: if SL hit before price ever touches entry, trade is dead
        if (isBuy && c.low <= sl) break;
        if (!isBuy && c.high >= sl) break;
        // Fill check: price must touch entry
        if (isBuy && c.low <= entry) filled = true;
        else if (!isBuy && c.high >= entry) filled = true;
        else continue;
        // Same candle as fill: don't count TP/SL on the fill candle itself, start next candle
        continue;
      }
      if (isBuy) {
        if (c.low <= sl) { outcome = 'LOSS'; exitPrice = sl; break; }
        if (c.high >= tp1) { outcome = 'WIN'; exitPrice = tp1; break; }
      } else {
        if (c.high >= sl) { outcome = 'LOSS'; exitPrice = sl; break; }
        if (c.low <= tp1) { outcome = 'WIN'; exitPrice = tp1; break; }
      }
    }
    if (!filled) continue; // price never came back to entry — no trade, not a win
    if (!outcome) continue; // still open at end of data — don't count

    const grossPnlR = outcome === 'WIN' ? rr : -1;
    const pnlR = grossPnlR - totalCostR;
    const riskDollars = 50; // $50 risk per trade, same as live text
    equity += pnlR * riskDollars;
    if (equity > peak) peak = equity;
    const dd = peak > 0 ? ((peak - equity) / peak) * 100 : 0;
    if (dd > maxDD) maxDD = dd;

    trades.push({
      id: `${symbol}-${entry}-${i}`,
      symbol,
      direction: isBuy ? 'BUY' : 'SELL',
      entry, sl, tp1,
      rr: Number(rr.toFixed(2)), rrTP2: Number(rrTP2.toFixed(2)),
      score,
      grade,
      outcome,
      netOutcome: pnlR > 0 ? 'WIN' : pnlR < 0 ? 'LOSS' : 'BREAKEVEN',
      grossPnlR: Number(grossPnlR.toFixed(2)),
      costsR: Number(totalCostR.toFixed(3)),
      pnlR: Number(pnlR.toFixed(2)),
      time: candles[i]?.time || null,
    });
    equityCurve.push({ day: candles[i]?.time || i, equity: Number(equity.toFixed(2)) });
    i += 5; // skip ahead so one zone doesn't produce 20 duplicate trades
  }

  const netWinningTrades = trades.filter(t => t.pnlR > 0).length;
  const winRate = trades.length ? Math.round((netWinningTrades / trades.length) * 100) : 0;
  const netR = Number(trades.reduce((a, t) => a + t.pnlR, 0).toFixed(2));
  const grossProfitR = trades.filter(t => t.pnlR > 0).reduce((a, t) => a + t.pnlR, 0);
  const grossLossR = Math.abs(trades.filter(t => t.pnlR < 0).reduce((a, t) => a + t.pnlR, 0));
  const profitFactor = grossLossR > 0 ? Number((grossProfitR / grossLossR).toFixed(3)) : (grossProfitR > 0 ? null : 0);
  const expectancyR = trades.length ? Number((netR / trades.length).toFixed(3)) : 0;

  return {
    symbol, tf, limit,
    totalTrades: trades.length,
    winRate,
    netR,
    finalEquity: Number(equity.toFixed(2)),
    maxDrawdown: Number(maxDD.toFixed(2)),
    profitFactor,
    expectancyR,
    grossNetR: Number(trades.reduce((a, t) => a + (t.grossPnlR || 0), 0).toFixed(2)),
    costAssumptionsR: costAssumptions,
    validationWarning: 'Historical replay is not a profitability guarantee. Configure realistic instrument-specific spread, commission, slippage and financing costs; validate on unseen data before live use.',
    equityCurve,
    trades,
    settingsUsed: { minScore: useMinScore, minRR: useMinRR, frozen: !!settings.rulesFrozen },
  };
}
