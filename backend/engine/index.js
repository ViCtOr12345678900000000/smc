import { findSwings, detectBOS_CHOCH, getTrend } from './structure.js';
import { findLiquidity } from './liquidity.js';
import { findOrderBlocks, findBreakerBlocks, findFVG, findIFVG, calcATR, findSRZones, checkSRConfluence, checkSRRejection } from './zones.js';
import { checkDisplacement, checkEngulfing, checkRejection } from './displacement.js';
import { buildScore } from './scoring.js';
import { determineStatus } from './confirmation.js';

export function runSMCEngine(candles, symbol = 'XAUUSD', htfBias = 'Bullish') {
  if (!candles || candles.length < 30) return { symbol, status: 'WAITING', score: { total: 0, label: 'Avoid' }, reason: 'Not enough candles', noTrade: true, entry: null, sl: null, tp1: null, tp2: null, invalidation: null };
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
  const srZones = findSRZones(closed, atr);
  let activeZone = orderBlocks[0] || null; let zoneSource = 'OB';
  if (!activeZone && breakers.length > 0) { activeZone = breakers[0]; zoneSource = 'Breaker'; }
  if (!activeZone && fvgs.length > 0) {
    const dir = structure.direction || trend;
    const matching = fvgs.filter(f => (dir === 'Bullish' && f.type === 'Bullish FVG') || (dir === 'Bearish' && f.type === 'Bearish FVG'));
    const chosen = matching[matching.length - 1] || fvgs[fvgs.length - 1];
    activeZone = { low: chosen.low, high: chosen.high, midpoint: chosen.midpoint, type: chosen.type, index: chosen.index, time: chosen.time, mitigated: false };
    zoneSource = 'FVG';
  }
  let direction = structure.direction || null;
  if (!direction) direction = trend === 'Bullish' ? 'Bullish' : trend === 'Bearish' ? 'Bearish' : null;
  if (!direction) { const last = closed[closed.length - 1], prev = closed[closed.length - 2]; direction = last.close >= prev.close ? 'Bullish' : 'Bearish'; }
  const srConfluence = checkSRConfluence(activeZone, srZones, atr, direction);
  const srRejection = checkSRRejection(closed, srZones, atr);
  if (!activeZone) {
    const partial = buildScore({ inZone: false, rejection: rejection.bullish || rejection.bearish, displacement: displacement.isDisplacement, liquiditySwept: liquidity.liquiditySwept, ltfAligned: !!(engulfing.bullish || engulfing.bearish || rejection.bullish || rejection.bearish), htfAligned: true, roomToTarget: true, srConfluence: { atSR: false }, srRejection });
    return { symbol, price: currentPrice, trend, structure, liquidity, orderBlocks, fvgs, breakers, ifvgs, displacement, engulfing, rejection, direction, score: partial, status: 'WAITING', reason: 'No fresh OB / Breaker / FVG zone. Monitoring.', missingConditions: ['Valid Reaction Zone'], noTrade: true, zoneSource: 'NONE', srZones, srConfluence, srRejection, srWarning: null, entry: null, sl: null, tp1: null, tp2: null, invalidation: null };
  }
  const tolerance = Math.abs(activeZone.high - activeZone.low) * 0.05;
  const inZone = currentPrice >= activeZone.low - tolerance && currentPrice <= activeZone.high + tolerance;
  const invalidationPrice = direction === 'Bullish' ? activeZone.low : activeZone.high;
  const entry = activeZone.midpoint;
  const sl = direction === 'Bullish' ? activeZone.low - 1 : activeZone.high + 1;
  const risk = Math.abs(entry - sl);
  const tp1 = direction === 'Bullish' ? entry + risk * 2 : entry - risk * 2;
  const tp2 = direction === 'Bullish' ? entry + risk * 3 : entry - risk * 3;
  const rr = risk > 0 ? Math.abs(tp1 - entry) / risk : 0;
  const htfAligned = htfBias === 'Neutral' || htfBias === direction;
  const roomToTarget = rr >= 2;
  const score = buildScore({ inZone, rejection: rejection.bullish || rejection.bearish, displacement: displacement.isDisplacement, liquiditySwept: liquidity.liquiditySwept, ltfAligned: !!(engulfing.bullish || engulfing.bearish || rejection.bullish || rejection.bearish), htfAligned, roomToTarget, srConfluence, srRejection });
  const statusInfo = determineStatus({ inZone, rejection: rejection.bullish || rejection.bearish || srRejection.rejected, engulfing: engulfing.bullish || engulfing.bearish, displacement: displacement.isDisplacement, liquiditySwept: liquidity.liquiditySwept, score, invalidationPrice, currentPrice, direction });
  if (statusInfo.status === 'CONFIRMED' && rr < 2) { statusInfo.status = 'INVALIDATED'; statusInfo.reason = `RR ${rr.toFixed(2)} < 2.0 - rejected`; }
  const isLegit = statusInfo.status === 'CONFIRMED' || statusInfo.status === 'TESTING';
  // FIX: Only show srWarning for legit trades, not INVALIDATED
  let srWarning = null;
  if (isLegit) {
    if (direction === 'Bullish') { const b = srZones.find(z => z.type === 'RESISTANCE' && z.price > entry && z.price < tp1); if (b) srWarning = `Resistance ${b.price.toFixed(2)} (${b.touches}x) blocks TP1 - reduce TP or skip`; }
    if (direction === 'Bearish') { const b = srZones.find(z => z.type === 'SUPPORT' && z.price < entry && z.price > tp1); if (b) srWarning = `Support ${b.price.toFixed(2)} (${b.touches}x) blocks TP1 - reduce TP or skip`; }
  }
  return {
    symbol, price: currentPrice, trend, structure, liquidity, orderBlocks, breakers, fvgs, ifvgs, displacement, engulfing, rejection, direction,
    // FIX: Null out fake levels when not legit
    entry: isLegit ? +entry.toFixed(2) : null, sl: isLegit ? +sl.toFixed(2) : null, tp1: isLegit ? +tp1.toFixed(2) : null, tp2: isLegit ? +tp2.toFixed(2) : null, rr: +rr.toFixed(2),
    invalidation: isLegit ? invalidationPrice : null, inZone, score, status: statusInfo.status, reason: statusInfo.reason,
    missingConditions: statusInfo.missing || [], noTrade: statusInfo.status !== 'CONFIRMED', zoneSource,
    srZones, srConfluence: isLegit ? srConfluence : { ...srConfluence, atSR: false }, srRejection, srWarning,
    explanation: statusInfo.status === 'CONFIRMED' ? `${direction} ${structure?.type} from ${zoneSource} ${activeZone.type}${srConfluence.atSR ? ` + ${srConfluence.type} ${srConfluence.zone.price.toFixed(2)} (${srConfluence.touches}x)` : ''}, swept ${liquidity.swept || 'no'} liquidity.` : `Not confirmed: ${statusInfo.reason}`
  };
}