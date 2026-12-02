import { findSwings, detectBOS_CHOCH, getTrend } from './structure.js';
import { findLiquidity } from './liquidity.js';
import { findOrderBlocks, findBreakerBlocks, findFVG, findIFVG } from './zones.js';
import { checkDisplacement, checkEngulfing, checkRejection } from './displacement.js';
import { buildScore } from './scoring.js';
import { determineStatus } from './confirmation.js';

export function runSMCEngine(candles, symbol = 'XAUUSD', htfBias = 'Bullish') {
  if (!candles || candles.length < 30) return { symbol, status: 'WAITING', score: { total: 0, label: 'Avoid' }, reason: 'Not enough candles', noTrade: true };

  const swings = findSwings(candles, 3);
  const trend = getTrend(candles);
  const structure = detectBOS_CHOCH(candles);
  const liquidity = findLiquidity(candles, swings);
  const orderBlocks = findOrderBlocks(candles, structure);
  const breakers = findBreakerBlocks(candles, orderBlocks);
  const fvgs = findFVG(candles);
  const ifvgs = findIFVG(candles, fvgs);
  const displacement = checkDisplacement(candles);
  const engulfing = checkEngulfing(candles);
  const rejection = checkRejection(candles);
  const currentPrice = candles[candles.length - 1].close;
  const activeOB = orderBlocks[0];

  // Map BOS/CHoCH type -> direction
  let direction = null;
  if (structure?.type?.includes('BULLISH')) direction = 'Bullish';
  if (structure?.type?.includes('BEARISH')) direction = 'Bearish';
  if (!direction) direction = trend === 'Bullish' ? 'Bullish' : trend === 'Bearish' ? 'Bearish' : null;

  if (!direction || !activeOB) return { symbol, price: currentPrice, status: 'WAITING', trend, structure, liquidity, orderBlocks, fvgs, breakers, ifvgs, displacement, engulfing, rejection, score: { total: 0, label: 'Avoid' }, noTrade: true, reason: 'No valid OB + structure. NO TRADE.', missingConditions: ['Valid Order Block', 'BOS/CHOCH with displacement'] };

  const inZone = currentPrice >= activeOB.low - 2 && currentPrice <= activeOB.high + 2;
  const invalidationPrice = direction === 'Bullish' ? activeOB.low : activeOB.high;
  const entry = activeOB.midpoint;
  const sl = direction === 'Bullish' ? activeOB.low - 1 : activeOB.high + 1;
  const risk = Math.abs(entry - sl);
  const tp1 = direction === 'Bullish' ? entry + risk * 2 : entry - risk * 2;
  const tp2 = direction === 'Bullish' ? entry + risk * 3 : entry - risk * 3;
  const rr = Math.abs(tp1 - entry) / risk;
  const htfAligned = (htfBias === 'Bullish' && direction === 'Bullish') || (htfBias === 'Bearish' && direction === 'Bearish');
  const roomToTarget = rr >= 2;
  const score = buildScore({ inZone, rejection: rejection.bullish || rejection.bearish, displacement: displacement.isDisplacement, liquiditySwept: liquidity.liquiditySwept, ltfAligned: !!(engulfing.bullish || engulfing.bearish || rejection.bullish || rejection.bearish), htfAligned, roomToTarget });
  const statusInfo = determineStatus({ inZone, rejection: rejection.bullish || rejection.bearish, engulfing: engulfing.bullish || engulfing.bearish, displacement: displacement.isDisplacement, score, invalidationPrice, currentPrice, direction });
  if (statusInfo.status === 'CONFIRMED' && rr < 2) { statusInfo.status = 'INVALIDATED'; statusInfo.reason = `RR ${rr.toFixed(2)} < 2.0 - rejected`; }
  return { symbol, price: currentPrice, trend, structure, liquidity, orderBlocks, breakers, fvgs, ifvgs, displacement, engulfing, rejection, direction, entry: +entry.toFixed(2), sl: +sl.toFixed(2), tp1: +tp1.toFixed(2), tp2: +tp2.toFixed(2), rr: +rr.toFixed(2), invalidation: invalidationPrice, inZone, score, status: statusInfo.status, reason: statusInfo.reason, missingConditions: statusInfo.missing || [], noTrade: statusInfo.status !== 'CONFIRMED', explanation: statusInfo.status === 'CONFIRMED' ? `${direction} ${structure?.type} with displacement, swept ${liquidity.swept || 'no'} liquidity, mitigated ${activeOB.type} + FVG.` : `Not confirmed: ${statusInfo.reason}` };
}