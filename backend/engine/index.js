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

  // --- FIX: Don't gate on OB. Use OB if exists, else FVG as fallback zone ---
  let activeOB = orderBlocks[0] || null;
  let zoneSource = 'OB';

  if (!activeOB && fvgs.length > 0) {
    const f = fvgs[fvgs.length - 1];
    // FVG: { low, high } or { top, bottom } depending on your zones.js
    const low = f.low ?? f.bottom ?? f.lowPrice ?? 0;
    const high = f.high ?? f.top ?? f.highPrice ?? 0;
    if (low && high && high > low) {
      activeOB = { low, high, midpoint: (low + high) / 2, type: 'FVG-Zone', mitigated: false };
      zoneSource = 'FVG';
    }
  }

  // Direction: prefer structure, fallback to trend, fallback to last candle
  let direction = null;
  if (structure?.type?.includes('BULLISH')) direction = 'Bullish';
  if (structure?.type?.includes('BEARISH')) direction = 'Bearish';
  if (!direction) direction = trend === 'Bullish' ? 'Bullish' : trend === 'Bearish' ? 'Bearish' : null;
  if (!direction) {
    const last = candles[candles.length - 1];
    const prev = candles[candles.length - 2];
    direction = last.close >= prev.close ? 'Bullish' : 'Bearish';
  }

  // If still no zone at all, return TESTING with partial score, not 0
  if (!activeOB) {
    const partialScore = buildScore({
      inZone: false,
      rejection: rejection.bullish || rejection.bearish,
      displacement: displacement.isDisplacement,
      liquiditySwept: liquidity.liquiditySwept,
      ltfAligned: !!(engulfing.bullish || engulfing.bearish || rejection.bullish || rejection.bearish),
      htfAligned: true,
      roomToTarget: true,
    });
    return {
      symbol, price: currentPrice, trend, structure, liquidity, orderBlocks, fvgs, breakers, ifvgs,
      displacement, engulfing, rejection, direction,
      score: { total: partialScore.total ?? 0, label: 'Avoid', breakdown: partialScore.breakdown },
      status: 'WAITING',
      reason: 'No OB/FVG zone yet. Monitoring sweep + displacement.',
      missingConditions: ['Valid Order Block / FVG Zone'],
      noTrade: true,
    };
  }

  const inZone = currentPrice >= activeOB.low - 2 && currentPrice <= activeOB.high + 2;
  const invalidationPrice = direction === 'Bullish' ? activeOB.low : activeOB.high;
  const entry = activeOB.midpoint;
  const sl = direction === 'Bullish' ? activeOB.low - 1 : activeOB.high + 1;
  const risk = Math.abs(entry - sl);
  const tp1 = direction === 'Bullish' ? entry + risk * 2 : entry - risk * 2;
  const tp2 = direction === 'Bullish' ? entry + risk * 3 : entry - risk * 3;
  const rr = risk > 0 ? Math.abs(tp1 - entry) / risk : 0;
  const htfAligned = (htfBias === 'Bullish' && direction === 'Bullish') || (htfBias === 'Bearish' && direction === 'Bearish');
  const roomToTarget = rr >= 2;
  const score = buildScore({ inZone, rejection: rejection.bullish || rejection.bearish, displacement: displacement.isDisplacement, liquiditySwept: liquidity.liquiditySwept, ltfAligned: !!(engulfing.bullish || engulfing.bearish || rejection.bullish || rejection.bearish), htfAligned, roomToTarget });
  const statusInfo = determineStatus({ inZone, rejection: rejection.bullish || rejection.bearish, engulfing: engulfing.bullish || engulfing.bearish, displacement: displacement.isDisplacement, score, invalidationPrice, currentPrice, direction });
  if (statusInfo.status === 'CONFIRMED' && rr < 2) { statusInfo.status = 'INVALIDATED'; statusInfo.reason = `RR ${rr.toFixed(2)} < 2.0 - rejected`; }
  return { symbol, price: currentPrice, trend, structure, liquidity, orderBlocks, breakers, fvgs, ifvgs, displacement, engulfing, rejection, direction, entry: +entry.toFixed(2), sl: +sl.toFixed(2), tp1: +tp1.toFixed(2), tp2: +tp2.toFixed(2), rr: +rr.toFixed(2), invalidation: invalidationPrice, inZone, score, status: statusInfo.status, reason: statusInfo.reason, missingConditions: statusInfo.missing || [], noTrade: statusInfo.status !== 'CONFIRMED', zoneSource, explanation: statusInfo.status === 'CONFIRMED' ? `${direction} ${structure?.type} with displacement, swept ${liquidity.swept || 'no'} liquidity, mitigated ${activeOB.type} + FVG.` : `Not confirmed: ${statusInfo.reason}` };
} 