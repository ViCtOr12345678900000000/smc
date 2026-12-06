// backend/engine/breakout.js
// Breakout + Retest - Advisor only. Wick != breakout. Need CLOSE + acceptance + retest.
import { body, avgBody, closePosition, isBullish, isBearish } from './utils.js';
import { getATR } from './priceAction.js';

export function runBreakoutEngine({ candles = [], srZonesHTF = [] } = {}) {
  if (!candles || candles.length < 5) return { events: [], geminiHint: 'No breakout data' };
  const curr = candles[candles.length - 1], prev = candles[candles.length - 2];
  const last3 = candles.slice(-3);
  const events = [];
  for (const z of srZonesHTF || []) {
    const lvl = z.price ?? z.midpoint ?? null;
    if (lvl == null) continue;

    // FIXED: was 1 close = ACCEPTANCE. Now: 2 closes beyond = ACCEPTANCE, 1 close = PENDING.
    const closesAbove = last3.filter(c => c.close > lvl).length;
    const closesBelow = last3.filter(c => c.close < lvl).length;

    if (prev.close < lvl && curr.close > lvl) {
      events.push({
        type: 'BREAKOUT_BULLISH',
        level: lvl,
        status: closesAbove >= 2 ? 'ACCEPTANCE' : 'PENDING',
        note: closesAbove >= 2 ? 'Close above resistance + acceptance — wait for retest' : 'Close above resistance — needs 2nd close for acceptance',
      });
    }
    if (prev.close > lvl && curr.close < lvl) {
      events.push({
        type: 'BREAKDOWN_BEARISH',
        level: lvl,
        status: closesBelow >= 2 ? 'ACCEPTANCE' : 'PENDING',
        note: closesBelow >= 2 ? 'Close below support + acceptance — wait for retest' : 'Close below support — needs 2nd close for acceptance',
      });
    }

    // Retest: broke, then came back to level, wick touched, close held beyond. Checks last 5 candles.
    const last5 = candles.slice(-5);
    const brokeUpEarlier = last5.slice(0, -2).some(c => c.close > lvl);
    const retestedUp = brokeUpEarlier && curr.low <= lvl + (z.band ?? 0) && curr.close > lvl && curr.close > curr.open;
    if (retestedUp) events.push({ type: 'BREAKOUT_RETEST_BULLISH', level: lvl, status: 'RETEST_HELD', note: 'Breakout + retest held — entry model' });

    const brokeDownEarlier = last5.slice(0, -2).some(c => c.close < lvl);
    const retestedDown = brokeDownEarlier && curr.high >= lvl - (z.band ?? 0) && curr.close < lvl && curr.close < curr.open;
    if (retestedDown) events.push({ type: 'BREAKDOWN_RETEST_BEARISH', level: lvl, status: 'RETEST_HELD', note: 'Breakdown + retest held — entry model' });

    // Failed: wicked beyond but closed back inside
    if (curr.high > lvl && curr.close < lvl && prev.close < lvl) events.push({ type: 'FAILED_BREAKOUT', level: lvl, direction: 'BEARISH', note: 'Trap - wicked above, closed back below' });
    if (curr.low < lvl && curr.close > lvl && prev.close > lvl) events.push({ type: 'FAILED_BREAKDOWN', level: lvl, direction: 'BULLISH', note: 'Trap - wicked below, closed back above' });
  }
  const genuine = events.find(e => e.status === 'ACCEPTANCE' || e.status === 'RETEST_HELD');
  return {
    events,
    genuine: genuine || null,
    summary: events.length ? events.map(e => `${e.type} @ ${e.level} ${e.status || ''}`).join(' | ') : 'No breakout/breakdown',
    geminiHint: genuine
      ? `Genuine ${genuine.type} with ${genuine.status}. ${genuine.status === 'RETEST_HELD' ? 'Retest held — CONFIRMED.' : 'Wait for retest before CONFIRMED.'}`
      : events.length ? `Only failed/wick/pending breakouts - do NOT chase breakout.` : 'No breakout.',
  };
}

// Mandatory: invalidation + RR + 1 entry model + score >= 15/20
// Confluence: everything else only adds score, never blocks alone
export function determineStatus({ inZone, rejection, engulfing, displacement, score, invalidationPrice, currentPrice, direction, liquiditySwept, rr, entryModel, breakoutRetest, sweepReversal, srRejection }) {
  // FIXED: was currentPrice < invalidation. A wick below shouldn't invalidate — only a CLOSE.
  // Caller passes currentPrice = last close in analysis.js. If it passes live price, use close there.
  const close = currentPrice;
  if (invalidationPrice != null) {
    if (direction === 'Bullish' && close < invalidationPrice) return { status: 'INVALIDATED', grade: 'C', reason: `Price closed below invalidation ${invalidationPrice}`, missing: [] };
    if (direction === 'Bearish' && close > invalidationPrice) return { status: 'INVALIDATED', grade: 'C', reason: `Price closed above invalidation ${invalidationPrice}`, missing: [] };
  }
  if (!inZone) return { status: 'WAITING', grade: 'C', reason: 'Price has not reached reaction zone', missing: ['Price in zone'] };

  const missing = [];
  const hasConfirmation = !!(rejection || engulfing || srRejection?.rejected || breakoutRetest?.isRetest || sweepReversal?.isReversal);
  if (!hasConfirmation) missing.push('Rejection / Engulfing / Retest / Sweep Reversal');
  if (!entryModel) missing.push('Entry model');
  if (typeof rr === 'number' && rr < 2) missing.push(`RR ${rr.toFixed(2)}R < 2R`);
  // FIXED: was /16 < 11. Now /20 < 15 — matches scoring.js + gemini.js minScore20.
  const total = Number(score?.total ?? 0);
  if (total < 15) missing.push(`Score ${total}/20 < 15`);
  // NOTE: displacement and liquiditySwept are NO LONGER mandatory. They are confluence only.
  if (missing.length > 0) return { status: 'TESTING', grade: score?.grade || 'B', reason: `In zone, waiting for: ${missing.join(', ')}`, missing };
  return { status: 'CONFIRMED', grade: score?.grade || 'A', reason: `All mandatory conditions met • Grade ${score?.grade || 'A'} • ${entryModel}`, missing: [] };
}

export function checkDisplacement(candles) {
  if (!candles || candles.length < 3) return { isDisplacement: false, bodyRatio: 0, closePosition: 0.5 };
  const last = candles[candles.length - 1], prev = candles[candles.length - 2];
  // FIXED: was avgBody only. Now ATR-gated — a big body in low-ATR chop isn't displacement.
  const atr = getATR(candles, 14);
  const avgB = avgBody(candles.slice(0, -1), 20);
  const bodyRatio = body(last) / (avgB || 1);
  const pos = closePosition(last);
  const strongBody = bodyRatio >= 1.5 && (atr === 0 || body(last) > atr * 0.7);
  const strongClose = isBullish(last) ? pos >= 0.8 : pos <= 0.2;
  const consecutive = isBullish(last) === isBullish(prev) && body(last) > avgB && body(prev) > avgB && (atr === 0 || body(last) > atr * 0.7);
  const isDisplacement = (strongBody && strongClose) || consecutive;
  return { isDisplacement, bodyRatio: +bodyRatio.toFixed(2), closePosition: +pos.toFixed(2), atr: +atr.toFixed(5) };
}

export function checkEngulfing(candles) {
  const last = candles[candles.length - 1], prev = candles[candles.length - 2];
  if (!prev || !last) return { bullish: false, bearish: false, type: null };
  // FIXED: was no body-size check. A tiny engulfing candle used to count.
  if (body(last) <= body(prev)) return { bullish: false, bearish: false, type: null };
  const bullish = isBearish(prev) && isBullish(last) && last.close > prev.open && last.open < prev.close;
  const bearish = isBullish(prev) && isBearish(last) && last.close < prev.open && last.open > prev.close;
  return { bullish, bearish, type: bullish ? 'Bullish Engulfing' : bearish ? 'Bearish Engulfing' : null };
}

export function checkRejection(candles) {
  const last = candles[candles.length - 1];
  if (!last) return { bullish: false, bearish: false };
  const total = last.high - last.low;
  if (total === 0) return { bullish: false, bearish: false };
  const lowerWick = Math.min(last.open, last.close) - last.low;
  const upperWick = last.high - Math.max(last.open, last.close);
  // FIXED: was wick >= 0.5 alone — a candle with two big wicks counted as both. Now wick must dominate opposite wick too.
  const bullish = lowerWick / total >= 0.55 && lowerWick > upperWick * 1.5 && isBullish(last);
  const bearish = upperWick / total >= 0.55 && upperWick > lowerWick * 1.5 && isBearish(last);
  return { bullish, bearish, type: bullish ? 'Bullish Rejection' : bearish ? 'Bearish Rejection' : null, lowerWickPct: +(lowerWick / total).toFixed(2), upperWickPct: +(upperWick / total).toFixed(2) };
}
