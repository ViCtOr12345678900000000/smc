// backend/services/backtest.js — Real Engine Replay, no repainting, no future leak
import { getCandles, normalizeSymbol } from './marketData.js';
import { getSettings } from './settings.js';
import { runSMCEngine } from '../engine/index.js';
import { fourHStructure } from './marketStructure.js';
import { summarizeTrades, groupStats, groupStatsByScore, stressTestCosts, assessBacktestRobustness, calculateRecoveryFactor } from '../engine/performanceMetrics.js';
import { simulateTradeOutcome, inferEntryOrderType } from '../engine/backtestSimulation.js';
import { buildHistoricalLiquidityContexts, completedHigherTimeframeCandles } from '../engine/historicalLiquidity.js';




function gradeFromScore20(s) {
  if (s >= 18) return 'A+';
  if (s >= 15) return 'A';
  if (s >= 12) return 'B';
  return 'C';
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
      settingsUsed: { minScore: minScore ?? 15, minRR: minRR ?? 2, frozen: false },
      error: `${tf} is not a setup TF. Use 1H, 4H, 1D or 1W. 5m/15m/30m are confirmation TFs only.`
    };
  }

  const settings = await getSettings();

  // FROZEN rules win — frontend values ignored when frozen, same as live
  const useMinScore = settings.rulesFrozen ? (settings.frozenRules?.minScore ?? settings.minScore ?? 15) : (minScore ?? settings.minScore ?? 15);
  const useMinRR = settings.rulesFrozen ? (settings.frozenRules?.minRR ?? settings.minRR ?? 2) : (minRR ?? settings.minRR ?? 2);

  const costAssumptions = { spreadR: Math.max(0, Number(costs.spreadR ?? 0.03)), slippageR: Math.max(0, Number(costs.slippageR ?? 0.02)), commissionR: Math.max(0, Number(costs.commissionR ?? 0)) };
  const totalCostR = costAssumptions.spreadR + costAssumptions.slippageR + costAssumptions.commissionR;
  const candles = await getCandles(symbol, tf, limit);
  if (!candles || candles.length < 50) {
    return { symbol, tf, totalTrades: 0, winRate: 0, netR: 0, finalEquity: 5000, maxDrawdown: 0, equityCurve: [], trades: [], settingsUsed: { minScore: useMinScore, minRR: useMinRR, frozen: !!settings.rulesFrozen }, error: 'Not enough candles' };
  }

  let equity = 5000;
  let peak = 5000;
  let maxDD = 0;
  let maxDDCash = 0;
  const trades = [];
  const equityCurve = [{ day: candles[0]?.time || 0, equity: 5000 }];
  const historicalLiquidity = buildHistoricalLiquidityContexts(candles);

  // Replay: engine only sees candles up to i, never future candles
  for (let i = 50; i < candles.length; i++) {
    const slice = candles.slice(0, i + 1);
    let engine;
    let structure = { available: false, bias: 'UNAVAILABLE' };
    try {
      const higherTf = tf === '1H' ? '4H' : tf === '4H' ? '1D' : tf === '1D' ? '1W' : null;
      const higherCandles = higherTf ? completedHigherTimeframeCandles(candles, tf, higherTf, i) : [];
      // Same 4H rule as live: the bias is the code-computed 4H structure, not the engine's reading.
      const anchor4H = tf === '4H' ? slice : completedHigherTimeframeCandles(candles, tf, '4H', i);
      structure = fourHStructure(anchor4H);
      const htfBias = structure.available ? structure.bias : 'Neutral';
      const candles4H = tf === '1H' ? higherCandles : tf === '4H' ? slice : [];
      const candles1D = tf === '4H' ? higherCandles : tf === '1D' ? slice : [];
      engine = runSMCEngine(slice, symbol, htfBias, tf, { previousLevels: historicalLiquidity[i] || {}, candles4H, candles1D });
    } catch { continue; }
    if (!engine?.entry || !engine?.sl || !engine?.tp1 || !engine?.tp2) continue;

    // Engine now emits the calibrated 20-point institutional score directly.
    const score = Number(engine.score20 ?? engine.score?.total ?? 0);
    const grade = gradeFromScore20(score);
    if (score < useMinScore) continue;

    // Filter on the actual TP1 reward/risk because TP1 is the simulated exit.
    const entry = Number(engine.entry);
    const sl = Number(engine.sl);
    const tp1 = Number(engine.tp1);
    const tp2 = Number(engine.tp2);
    const isBuy = String(engine.direction || '').toLowerCase().includes('bull') || String(engine.direction || '').toLowerCase().includes('buy');
    // Trend rule (same as live): no trade without a 4H bias; neutral needs range mode; counter-trend needs its toggle.
    const anchorBias = structure.bias;
    if (anchorBias === 'UNAVAILABLE' || (anchorBias === 'NEUTRAL' && !settings.rangeModeEnabled)) continue;
    const counterTrade = (isBuy && anchorBias === 'BEARISH') || (!isBuy && anchorBias === 'BULLISH');
    if (counterTrade && !settings.counterTrendEnabled) continue;
    const risk = Math.abs(entry - sl);
    if (!risk) continue;
    const rrTP1 = Math.abs(tp1 - entry) / risk; // actual TP1 reward/risk
    if (rrTP1 < useMinRR) continue;
    const rr = rrTP1;

    // Replay future candles only. Ambiguous same-candle stop/target touches are
    // resolved conservatively by the simulation helper (stop first).
    const orderType = inferEntryOrderType({ side: isBuy ? 'BUY' : 'SELL', entry, signalClose: Number(candles[i]?.close), explicitType: engine.orderType });
    const simulated = simulateTradeOutcome(candles, i, { entry, sl, tp1, isBuy, orderType });
    const { outcome, exitPrice } = simulated;
    const filled = simulated.filled;
    if (!filled) continue; // price never returned to the entry
    if (!outcome) continue; // still open at end of data

    const actualRisk = Math.abs(Number(simulated.fillPrice) - sl);
    if (!(actualRisk > 0)) continue;
    const grossPnlR = isBuy ? (Number(exitPrice) - Number(simulated.fillPrice)) / actualRisk : (Number(simulated.fillPrice) - Number(exitPrice)) / actualRisk;
    const pnlR = grossPnlR - totalCostR;
    const netOutcome = pnlR > 0 ? 'WIN' : pnlR < 0 ? 'LOSS' : 'FLAT';
    const riskDollars = 50; // $50 risk per trade, same as live text
    equity += pnlR * riskDollars;
    if (equity > peak) peak = equity;
    const dd = peak > 0 ? ((peak - equity) / peak) * 100 : 0;
    if (dd > maxDD) maxDD = dd;
    const ddCash = peak - equity;
    if (ddCash > maxDDCash) maxDDCash = ddCash;

    trades.push({
      id: `${symbol}-${entry}-${i}`,
      symbol,
      direction: isBuy ? 'BUY' : 'SELL',
      entry, sl, tp1, exitPrice, fillPrice: simulated.fillPrice, fillIndex: simulated.fillIndex, orderType, exitTime: candles[simulated.exitIndex]?.time || null,
      rr: Number(rr.toFixed(2)),
      score,
      grade,
      legacyHeuristicScore: Number(engine.legacyHeuristicScore ?? 0),
      legacyHeuristicGrade: engine.legacyHeuristicGrade || 'C',
      grossOutcome: outcome,
      outcome: netOutcome,
      pnlR: Number(pnlR.toFixed(3)),
      grossPnlR: Number(grossPnlR.toFixed(3)),
      netPnlR: Number(pnlR.toFixed(3)),
      costR: Number(totalCostR.toFixed(3)),
      setup: engine.setupCategory || engine.entryModel || 'UNKNOWN',
      regime: engine.marketRegime?.regime || 'UNKNOWN',
      time: candles[i]?.time || null,
      barIndex: i,
    });
    equityCurve.push({ day: candles[i]?.time || i, equity: Number(equity.toFixed(2)) });
    i += 5; // skip ahead so one zone doesn't produce 20 duplicate trades
  }

  const summary = summarizeTrades(trades);
  const winRate = summary.winRate;
  const netR = summary.netR;
  const trainingCutoff = Math.floor(candles.length * 0.7);
  const inSample = trades.filter(t => t.barIndex < trainingCutoff);
  const outOfSample = trades.filter(t => t.barIndex >= trainingCutoff);
  const inSampleStats = summarizeTrades(inSample);
  const outOfSampleStats = summarizeTrades(outOfSample);
  const walkForwardFolds = [0,1,2].map(fold => {
    const start = Math.floor(candles.length * (0.50 + fold * 0.15));
    const end = Math.min(candles.length, Math.floor(candles.length * (0.65 + fold * 0.15)));
    const train = trades.filter(t => t.barIndex < start);
    const test = trades.filter(t => t.barIndex >= start && t.barIndex < end);
    return { fold: fold + 1, trainBars: start, testStartBar: start, testEndBar: end, training: summarizeTrades(train), test: summarizeTrades(test) };
  });
  const netProfitCash = equity - 5000;
  // Recovery factor uses net monetary profit divided by maximum monetary drawdown.
  const recoveryFactor = calculateRecoveryFactor(netProfitCash, maxDDCash);
  const stressScenarios = stressTestCosts(trades, [
    { name: 'baseline_costs', spreadR: costAssumptions.spreadR, slippageR: costAssumptions.slippageR, commissionR: costAssumptions.commissionR },
    { name: 'moderate_execution_stress', spreadR: costAssumptions.spreadR + 0.03, slippageR: costAssumptions.slippageR + 0.03, commissionR: costAssumptions.commissionR },
    { name: 'severe_execution_stress', spreadR: costAssumptions.spreadR + 0.08, slippageR: costAssumptions.slippageR + 0.08, commissionR: costAssumptions.commissionR + 0.02 },
  ]);
  const robustness = assessBacktestRobustness({ outOfSample: outOfSampleStats, stress: stressScenarios.slice(1) });

  return {
    symbol, tf, limit,
    totalTrades: trades.length,
    winRate,
    netR,
    finalEquity: Number(equity.toFixed(2)),
    maxDrawdown: Number(maxDD.toFixed(2)),
    maxDrawdownCash: Number(maxDDCash.toFixed(2)),
    netProfit: Number(netProfitCash.toFixed(2)),
    profitFactor: summary.profitFactor,
    expectancyR: summary.expectancyR,
    averageWinR: summary.averageWinR,
    averageLossR: summary.averageLossR,
    maxWinStreak: summary.maxWinStreak,
    maxLossStreak: summary.maxLossStreak,
    recoveryFactor,
    bySetup: groupStats(trades, 'setup'),
    byScoreGrade: groupStatsByScore(trades),
    byLegacyGrade: groupStats(trades, 'legacyHeuristicGrade'),
    byRegime: groupStats(trades, 'regime'),
    byInstrument: { [symbol]: summary },
    byTimeframe: { [tf]: summary },
    validation: { method: 'chronological 70/30 holdout plus three expanding-window walk-forward test folds', training: inSampleStats, outOfSample: outOfSampleStats, outOfSampleTradeCount: outOfSample.length, walkForward: walkForwardFolds, stressScenarios, robustness, ambiguousCandlePolicy: 'If SL and TP are both touched in the same candle, SL is counted first (conservative).', warning: 'Walk-forward folds are descriptive replay windows; no parameter optimization is performed on the test folds.' },
    costAssumptions: { ...costAssumptions, totalCostR },
    equityCurve,
    trades,
    settingsUsed: { minScore: useMinScore, minRR: useMinRR, frozen: !!settings.rulesFrozen },
  };
}
