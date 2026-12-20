const BLOCKED_REGIMES = new Set(['RANGING', 'CONSOLIDATING', 'UNKNOWN']);
export function hasAllowedIndependentTrigger(engine) {
  const category = String(engine?.setupCategory || '').toUpperCase();
  return !!engine?.triggerConfirmed && [
    'OB_REACTION', 'FVG_RETRACEMENT', 'LIQUIDITY_SWEEP_REVERSAL', 'BREAKER_BLOCK_RETEST',
  ].includes(category);
}

function normalizeSide(value) {
  const side = String(value || '').toUpperCase();
  return side.includes('BUY') || side.includes('BULL') ? 'BUY'
    : side.includes('SELL') || side.includes('BEAR') ? 'SELL' : null;
}

export function deterministicRiskLevels(engineSignal) {
  const side = normalizeSide(engineSignal?.side || engineSignal?.direction);
  const entry = Number(engineSignal?.entry), sl = Number(engineSignal?.sl);
  const tp1 = Number(engineSignal?.tp1), tp2 = Number(engineSignal?.tp2);
  if (!side || ![entry, sl, tp1].every(Number.isFinite)) return null;
  const correctlyOriented = side === 'BUY' ? sl < entry && tp1 > entry : sl > entry && tp1 < entry;
  if (!correctlyOriented) return null;
  const risk = Math.abs(entry - sl), reward = Math.abs(tp1 - entry);
  const rr = risk > 0 ? reward / risk : 0;
  if (!(risk > 0 && reward > 0 && rr >= 2)) return null;
  return { side, entry, sl, tp1, tp2: Number.isFinite(tp2) ? tp2 : null, rr };
}

export function qualifyGeminiPublication({ ai, engineSignal, engineContext, minScore = 15 } = {}) {
  const side = normalizeSide(ai?.side || ai?.direction);
  const engineSide = normalizeSide(engineSignal?.side || engineSignal?.direction);
  const regime = String(engineContext?.marketRegime?.regime || 'UNKNOWN').toUpperCase();
  const continuation = engineContext?.continuationContext || {};
  const levels = deterministicRiskLevels(engineSignal);
  const score = Number(engineSignal?.score20 ?? engineSignal?.score?.total);
  const engineConfirmed = String(engineSignal?.status || engineSignal?.validatedStatus || '').toUpperCase() === 'CONFIRMED';
  const pass = !!side && side === engineSide && engineConfirmed && Number.isFinite(score) && score >= Number(minScore) &&
    !!levels && levels.side === side && !BLOCKED_REGIMES.has(regime) &&
    !continuation.directionGate && !continuation.regimeGate && !continuation.higherTimeframeLocationGate;
  return { pass, side, levels: pass ? levels : null, rr: levels?.rr || 0,
    reason: pass ? 'DETERMINISTIC_ENGINE_QUALIFIED' : 'DETERMINISTIC_ENGINE_GATE_FAILED' };
}
