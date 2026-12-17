/**
 * Deterministic position sizing and portfolio guardrails.
 * Contract/tick specifications are mandatory: the module refuses to guess them.
 */
export function calculatePositionSize({ equity, riskPercent, entry, stop, tickSize, tickValuePerLot, minLot = 0, maxLot = Infinity, lotStep = 0.01 }) {
  const values = { equity, riskPercent, entry, stop, tickSize, tickValuePerLot, lotStep };
  for (const [key, value] of Object.entries(values)) {
    if (!Number.isFinite(Number(value))) throw new TypeError(`${key} must be a finite number`);
  }
  if (equity <= 0 || riskPercent <= 0 || riskPercent > 100) throw new RangeError('equity must be positive and riskPercent must be in (0, 100]');
  if (tickSize <= 0 || tickValuePerLot <= 0 || lotStep <= 0) throw new RangeError('tickSize, tickValuePerLot and lotStep must be positive');
  const distance = Math.abs(Number(entry) - Number(stop));
  if (distance <= 0) throw new RangeError('entry and stop must differ');
  const riskCash = Number(equity) * Number(riskPercent) / 100;
  const lossPerLot = distance / Number(tickSize) * Number(tickValuePerLot);
  const rawLots = riskCash / lossPerLot;
  const lots = Math.floor((rawLots + 1e-12) / lotStep) * lotStep;
  const normalizedLots = Number(lots.toFixed(8));
  if (normalizedLots < minLot) return { allowed: false, reason: 'Calculated size is below broker minimum lot', lots: 0, riskCash, lossPerLot };
  if (normalizedLots > maxLot) return { allowed: false, reason: 'Calculated size exceeds configured maximum lot', lots: 0, riskCash, lossPerLot };
  return { allowed: true, lots: normalizedLots, riskCash, lossPerLot, estimatedStopLoss: normalizedLots * lossPerLot, riskPercent: Number(riskPercent), stopDistance: distance };
}

export function evaluatePortfolioRisk({ openPositions = [], candidate = {}, maxOpenRiskPercent = 3, maxPositions = 5, maxSymbolPositions = 1 }) {
  const positions = [...openPositions];
  if (positions.length >= maxPositions) return { allowed: false, reason: 'Maximum open-position count reached' };
  const symbol = String(candidate.symbol || '').toUpperCase();
  if (symbol && positions.filter(p => String(p.symbol || '').toUpperCase() === symbol).length >= maxSymbolPositions) {
    return { allowed: false, reason: `Maximum open positions for ${symbol} reached` };
  }
  const openRisk = positions.reduce((sum, p) => sum + Math.max(0, Number(p.riskPercent) || 0), 0);
  const candidateRisk = Math.max(0, Number(candidate.riskPercent) || 0);
  if (openRisk + candidateRisk > maxOpenRiskPercent) return { allowed: false, reason: `Aggregate open risk ${(openRisk + candidateRisk).toFixed(2)}% exceeds ${maxOpenRiskPercent}% cap`, openRiskPercent: openRisk };
  return { allowed: true, openRiskPercent: openRisk, projectedRiskPercent: openRisk + candidateRisk };
}
