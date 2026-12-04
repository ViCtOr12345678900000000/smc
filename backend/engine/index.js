import { findSwings, detectBOS_CHOCH, getTrend, detectBreakoutRetest, getEMAAlignment, getSession } from './structure.js';
import { findLiquidity } from './liquidity.js';
import { findOrderBlocks, findBreakerBlocks, findFVG, findIFVG, calcATR, findSRZones, checkSRConfluence, checkSRRejection } from './zones.js';
import { checkDisplacement, checkEngulfing, checkRejection } from './displacement.js';
import { buildScore } from './scoring.js';
import { determineStatus } from './confirmation.js';

export function runSMCEngine(candles, symbol = 'XAUUSD', htfBias = 'Bullish', tf = '15m') {
  if (!candles || candles.length < 30) return { symbol, tf, status: 'WAITING', grade: 'C', score: { total: 0, label: 'Avoid', grade: 'C' }, reason: 'Not enough candles', noTrade: true, entry: null, sl: null, tp1: null, tp2: null, invalidation: null, entryModel: null, activeZone: null, zoneSource: 'NONE', structure: null, liquidity: null };
  let closed = candles;
  if (candles[candles.length - 1]?.isClosed === false) closed = candles.slice(0, -1);
  const swings = findSwings(closed, 3);
  const trend = getTrend(closed);
  const structure = detectBOS_CHOCH(closed);
  const liquidity = findLiquidity(closed, swings);
  const orderBlocks = findOrderBlocks(closed, structure);
  const breakers = findBreakerBlocks(closed, orderBlocks);
  const fvgs = findFVG(closed);
  const ifvgs = findIFVG(closed, fvgs);
  const displacement = checkDisplacement(closed);
  const engulfing = checkEngulfing(closed);
  const rejection = checkRejection(closed);
  const currentPrice = closed[closed.length - 1].close;
  const atr = calcATR(closed, 14);
  const srZones = findSRZones(closed, atr).map(z => ({ ...z, tf }));
  const breakoutRetest = detectBreakoutRetest(closed, 20);
  const ema = getEMAAlignment(closed);
  const session = getSession();
  let activeZone = orderBlocks[0] || null; let zoneSource = 'OB';
  if (!activeZone && breakers.length > 0) { activeZone = breakers[0]; zoneSource = 'Breaker'; }
  if (!activeZone && fvgs.length > 0) {
    const dir = structure.direction || trend;
    const matching = fvgs.filter(f => (dir === 'Bullish' && f.type === 'Bullish FVG') || (dir === 'Bearish' && f.type === 'Bearish FVG'));
    const chosen = matching[matching.length - 1] || fvgs[fvgs.length - 1];
    activeZone = { low: chosen.low, high: chosen.high, midpoint: chosen.midpoint, type: chosen.type, name: chosen.type, index: chosen.index, time: chosen.time, mitigated: false };
    zoneSource = 'FVG';
  }
  let direction = structure.direction || null;
  if (!direction) direction = trend === 'Bullish' ? 'Bullish' : trend === 'Bearish' ? 'Bearish' : null;
  if (!direction) { const last = closed[closed.length - 1], prev = closed[closed.length - 2]; direction = last.close >= prev.close ? 'Bullish' : 'Bearish'; }
  const srConfluence = checkSRConfluence(activeZone, srZones, atr, direction);
  const srRejection = checkSRRejection(closed, srZones, atr);
  let entryModel = null;
  if (liquidity.sweepReversal?.isReversal && liquidity.sweepReversal.direction === direction) entryModel = liquidity.sweepReversal.type;
  else if (breakoutRetest.isRetest && breakoutRetest.direction === direction) entryModel = breakoutRetest.type;
  else if (srRejection?.rejected && srRejection.direction === direction) entryModel = `SR Rejection — ${srRejection.type || srRejection.reason || ''}`.trim();
  else if (activeZone) entryModel = `${zoneSource} Mitigation — ${activeZone.type || activeZone.name || ''}`.trim();
  if (!activeZone && entryModel) {
    const lvl = breakoutRetest.isRetest ? breakoutRetest.level : liquidity.sweepReversal?.level;
    if (lvl) {
      activeZone = { low: lvl - atr * 0.3, high: lvl + atr * 0.3, midpoint: lvl, type: entryModel, name: entryModel, mitigated: false };
      zoneSource = entryModel.includes('Breakout') ? 'Breakout Retest' : entryModel.includes('Sweep') ? 'Sweep Reversal' : 'SR';
    }
  }
  // ✅ FIX: Normalize activeZone so frontend can always render it
  if (activeZone) {
    activeZone = { ...activeZone, name: activeZone.name || activeZone.type || `${zoneSource} Zone`, type: activeZone.type || activeZone.name || `${zoneSource} Zone`, low: Number(activeZone.low), high: Number(activeZone.high), midpoint: Number(activeZone.midpoint ?? (Number(activeZone.low) + Number(activeZone.high)) / 2) };
  }
  if (!activeZone) {
    const partial = buildScore({ inZone: false, rejection: rejection.bullish || rejection.bearish, displacement: displacement.isDisplacement, liquiditySwept: liquidity.liquiditySwept, ltfAligned: !!(engulfing.bullish || engulfing.bearish || rejection.bullish || rejection.bearish), htfAligned: true, roomToTarget: true, srConfluence: { atSR: false }, srRejection, emaAligned: ema.emaAligned, sessionAligned: session.sessionAligned, breakoutRetest, sweepReversal: liquidity.sweepReversal });
    return { symbol, tf, price: currentPrice, trend, structure, liquidity, orderBlocks, fvgs, breakers, ifvgs, displacement, engulfing, rejection, direction, score: partial, grade: partial.grade, status: 'WAITING', reason: 'No fresh OB / Breaker / FVG / Retest / Sweep zone. Monitoring.', missingConditions: ['Valid Reaction Zone'], noTrade: true, zoneSource: 'NONE', activeZone: null, entryModel: null, breakoutRetest, ema, session, emaAligned: ema.emaAligned, sessionAligned: session.sessionAligned, srZones, srConfluence, srRejection, srWarning: null, entry: null, sl: null, tp1: null, tp2: null, invalidation: null };
  }
  const tolerance = Math.abs(activeZone.high - activeZone.low) * 0.05;
  const inZone = currentPrice >= activeZone.low - tolerance && currentPrice <= activeZone.high + tolerance;
  const invalidationPrice = direction === 'Bullish' ? activeZone.low : activeZone.high;
  const entry = activeZone.midpoint;
  const slBuffer = Math.max(atr * 0.35, 0.5);
  const sl = direction === 'Bullish' ? activeZone.low - slBuffer : activeZone.high + slBuffer;
  const risk = Math.abs(entry - sl);
  const tp1 = direction === 'Bullish' ? entry + risk * 2 : entry - risk * 2;
  const tp2 = direction === 'Bullish' ? entry + risk * 3 : entry - risk * 3;
  const rr = risk > 0 ? Math.abs(tp1 - entry) / risk : 0;
  const htfAligned = htfBias === 'Neutral' || htfBias === direction;
  const roomToTarget = rr >= 2;
  const score = buildScore({ inZone, rejection: rejection.bullish || rejection.bearish, displacement: displacement.isDisplacement, liquiditySwept: liquidity.liquiditySwept, ltfAligned: !!(engulfing.bullish || engulfing.bearish || rejection.bullish || rejection.bearish), htfAligned, roomToTarget, srConfluence, srRejection, emaAligned: ema.emaAligned && ema.direction === direction, sessionAligned: session.sessionAligned, breakoutRetest, sweepReversal: liquidity.sweepReversal });
  const statusInfo = determineStatus({ inZone, rejection: rejection.bullish || rejection.bearish || srRejection.rejected, engulfing: engulfing.bullish || engulfing.bearish, displacement: displacement.isDisplacement, liquiditySwept: liquidity.liquiditySwept, score, invalidationPrice, currentPrice, direction, rr, entryModel, breakoutRetest, sweepReversal: liquidity.sweepReversal, srRejection });
  if (statusInfo.status === 'CONFIRMED' && rr < 2) { statusInfo.status = 'INVALIDATED'; statusInfo.reason = `RR ${rr.toFixed(2)} < 2.0 - rejected`; }
  const isLegit = statusInfo.status === 'CONFIRMED' || statusInfo.status === 'TESTING';
  let srWarning = null;
  if (isLegit) {
    if (direction === 'Bullish') { const b = srZones.find(z => z.type === 'RESISTANCE' && z.price > entry && z.price < tp1); if (b) srWarning = `Resistance ${b.price.toFixed(2)} (${b.touches}x) blocks TP1 - reduce TP or skip`; }
    if (direction === 'Bearish') { const b = srZones.find(z => z.type === 'SUPPORT' && z.price < entry && z.price > tp1); if (b) srWarning = `Support ${b.price.toFixed(2)} (${b.touches}x) blocks TP1 - reduce TP or skip`; }
  }
  return {
    symbol, tf, price: currentPrice, trend, structure, liquidity, orderBlocks, breakers, fvgs, ifvgs, displacement, engulfing, rejection, direction,
    entry: isLegit ? +entry.toFixed(2) : null, sl: isLegit ? +sl.toFixed(2) : null, tp1: isLegit ? +tp1.toFixed(2) : null, tp2: isLegit ? +tp2.toFixed(2) : null, rr: +rr.toFixed(2),
    invalidation: isLegit ? invalidationPrice : null, inZone, score, grade: score.grade, status: statusInfo.status, reason: statusInfo.reason,
    missingConditions: statusInfo.missing || [], noTrade: statusInfo.status !== 'CONFIRMED', zoneSource, activeZone,
    entryModel: isLegit ? entryModel : entryModel,
    breakoutRetest, ema, session, emaAligned: ema.emaAligned, sessionAligned: session.sessionAligned,
    srZones, srConfluence: isLegit ? srConfluence : { ...srConfluence, atSR: false }, srRejection, srWarning,
    explanation: statusInfo.status === 'CONFIRMED' ? `${direction} ${structure?.type} from ${zoneSource} ${activeZone.type} via ${entryModel}${srConfluence.atSR ? ` + ${srConfluence.type} ${srConfluence.zone.price.toFixed(2)} (${srConfluence.touches}x)` : ''}, swept ${liquidity.swept || 'no'} liquidity. Grade ${score.grade}.` : `Not confirmed: ${statusInfo.reason}`
  };
}