// backend/services/backtest.js — Real Engine Replay, no repainting, no future leak
import { getCandles, normalizeSymbol } from './marketData.js';
import { getSettings } from './settings.js';
import { runSMCEngine } from '../engine/index.js';

function gradeFromScore20(s) {
  if (s >= 18) return 'A+';
  if (s >= 15) return 'A';
  if (s >= 12) return 'B';
  return 'C';
}

export async function runBacktest({ symbol, tf = '1H', limit = 2000, minScore, minRR }) {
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
    if (!engine?.entry || !engine?.sl || !engine?.tp1 || !engine?.tp2) continue;

    // FIX #1: Engine score is 0-16, useMinScore is 0-20. Convert before comparing.
    // Before: score 15/16 required for Min Score 15/20 -> 0 trades.
    const score16 = engine.score?.total ?? 0;
    const score = engine.score20 ?? Math.round((score16 / 16) * 20);
    const grade = gradeFromScore20(score);
    if (score < useMinScore) continue;

    // FIX #2: Engine rr is now TP1 RR (1.5). Filter on TP2 RR, pay out on TP1 RR.
    // Before: WIN paid +2.5R for hitting TP1 at 1.5R. After my engine fix, rr=1.5 < MinRR 2 would filter everything.
    const entry = Number(engine.entry);
    const sl = Number(engine.sl);
    const tp1 = Number(engine.tp1);
    const tp2 = Number(engine.tp2);
    const isBuy = String(engine.direction || '').toLowerCase().includes('bull') || String(engine.direction || '').toLowerCase().includes('buy');
    const risk = Math.abs(entry - sl);
    if (!risk) continue;
    const rrTP1 = Math.abs(tp1 - entry) / risk; // ~1.5, what you actually get paid
    const rrTP2 = Math.abs(tp2 - entry) / risk; // ~2.5, what Min RR filter means
    if (rrTP2 < useMinRR) continue;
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

    const pnlR = outcome === 'WIN' ? rr : -1;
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
      rr: Number(rr.toFixed(2)),
      score,
      grade,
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
