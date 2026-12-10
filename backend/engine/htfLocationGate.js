/** Mandatory higher-timeframe location gate shared by Engine and Gemini. */
export function evaluateHTFLocationGate({ htfMarketMap = null, score = 0, sweepReversal = false, displacement = false } = {}) {
  const zone = htfMarketMap?.activeZone || null;
  const status = String(zone?.status || zone?.lifecycle || '').toUpperCase();
  const validZone = !!zone && !['BROKEN', 'INVALIDATED', 'EXPIRED'].includes(status);
  const exceptionalSweep = !!sweepReversal && !!displacement && Number(score) >= 17;
  return {
    allowed: validZone || exceptionalSweep,
    hasHTFLocation: validZone,
    exceptionalSweep,
    zone: validZone ? zone : null,
    reason: validZone ? 'Price is interacting with/near a valid higher-timeframe location.' : exceptionalSweep ? 'Exceptional liquidity-sweep reversal: score >=17 with displacement.' : 'No valid higher-timeframe location interaction. Wait for price to reach a 4H institutional zone (or the configured setup timeframe).',
  };
}
