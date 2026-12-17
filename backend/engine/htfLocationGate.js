/** Mandatory higher-timeframe location gate shared by Engine and Gemini. */
const normalizeSide = (value) => {
  const side = String(value || '').trim().toUpperCase();
  if (side === 'BUY' || side === 'BULLISH') return 'BUY';
  if (side === 'SELL' || side === 'BEARISH') return 'SELL';
  return null;
};

const zoneSide = (zone) => {
  const direction = String(zone?.direction || '').trim().toUpperCase();
  const type = String(zone?.type || '').trim().toUpperCase();
  if (direction.includes('BULL') || ['SUPPORT', 'BULLISH_REACTION', 'DEMAND'].includes(type)) return 'BUY';
  if (direction.includes('BEAR') || ['RESISTANCE', 'BEARISH_REACTION', 'SUPPLY'].includes(type)) return 'SELL';
  return null;
};

const eligibleStatus = (zone) => {
  const status = String(zone?.status || zone?.lifecycle || '').toUpperCase();
  // A mapped major S/R level is a valid location when price is testing it or
  // approaching it. Developing structural hypotheses are deliberately excluded.
  return ['REJECTED', 'BREAKOUT_RETEST_CONFIRMED', 'TESTING', 'APPROACHING', 'IN_ZONE', 'TOUCHING'].includes(status);
};

const statusRank = (zone) => ({
  REJECTED: 0,
  BREAKOUT_RETEST_CONFIRMED: 1,
  TESTING: 2,
  APPROACHING: 3,
}[String(zone?.status || zone?.lifecycle || '').toUpperCase()] ?? 9);

/**
 * A valid location must be on the correct side of the market for the proposed
 * trade: BUY -> support/demand/bullish reaction; SELL -> resistance/supply/
 * bearish reaction. A nearby zone of the opposite type must never authorise it.
 */
export function evaluateHTFLocationGate({
  htfMarketMap = null,
  side = null,
  direction = null,
  score = 0,
  sweepReversal = false,
  displacement = false,
  independentSetup = null,
} = {}) {
  const requestedSide = normalizeSide(side || direction);
  const zones = [
    ...(Array.isArray(htfMarketMap?.zones) ? htfMarketMap.zones : []),
    ...(Array.isArray(htfMarketMap?.supportResistance) ? htfMarketMap.supportResistance : []),
    ...(Array.isArray(htfMarketMap?.srZones) ? htfMarketMap.srZones : []),
  ];
  const active = htfMarketMap?.activeZone ? [htfMarketMap.activeZone] : [];
  const majorLevels = [htfMarketMap?.majorSupport, htfMarketMap?.majorResistance, htfMarketMap?.support, htfMarketMap?.resistance].filter(Boolean);
  zones.push(...majorLevels);
  const candidates = [...active, ...zones]
    .filter((zone, index, all) => zone && all.findIndex(other => (zone.id && other.id === zone.id) || other === zone) === index)
    .filter(zone => eligibleStatus(zone) && (!requestedSide || zoneSide(zone) === requestedSide))
    .sort((a, b) => statusRank(a) - statusRank(b) || Number(a.distanceToPrice ?? Infinity) - Number(b.distanceToPrice ?? Infinity));
  const zone = candidates[0] || null;
  const exceptionalSweep = !!sweepReversal && !!displacement && Number(score) >= 17;
  const family = String(independentSetup?.family || '').toUpperCase();
  const independentFamilies = new Set(['OB_REACTION','FVG_RETRACEMENT','BREAKOUT_RETEST','FAILED_BREAKOUT_REVERSAL','TREND_CONTINUATION','ORDER_BLOCK_BREAKER_RETEST','BOS_BREAKOUT_RETEST','LIQUIDITY_SWEEP_REVERSAL']);
  const independentSetupAllowed = !!(
    independentSetup?.triggerConfirmed === true && independentSetup?.completedCandle === true &&
    independentSetup?.hasEngineLocation === true && independentSetup?.higherTimeframeAligned === true &&
    independentFamilies.has(family) && normalizeSide(independentSetup?.side) === requestedSide &&
    (['BREAKOUT_RETEST','FAILED_BREAKOUT_REVERSAL','BOS_BREAKOUT_RETEST'].includes(family)
      ? independentSetup?.displacement === true
      : true)
  );
  const allowed = !!zone || exceptionalSweep || independentSetupAllowed;
  const hasHTFLocation = !!zone;
  let reason;
  if (zone) {
    reason = `${requestedSide || 'Directional'}-aligned HTF ${zone.type || zone.direction || 'location'} is ${String(zone.status || zone.lifecycle).toLowerCase()}.`;
  } else if (independentSetupAllowed) {
    reason = `Independent ${family} setup passed: Engine location, completed-candle trigger and higher-timeframe alignment verified.`;
  } else if (exceptionalSweep) {
    reason = 'Exceptional liquidity-sweep reversal: score >=17 with displacement.';
  } else if (requestedSide) {
    reason = `No valid ${requestedSide}-aligned higher-timeframe location interaction. ${requestedSide === 'SELL' ? 'Wait for price to retrace into resistance, supply or a bearish reaction zone.' : 'Wait for price to retrace into support, demand or a bullish reaction zone.'}`;
  } else {
    reason = 'Trade direction is unavailable, so a directional higher-timeframe location cannot be verified.';
  }
  return { allowed, hasHTFLocation, exceptionalSweep, independentSetupAllowed, independentSetupFamily: independentSetupAllowed ? family : null, zone, requestedSide, reason };
}
