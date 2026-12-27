// Replays a setup over the candles after it. Stop first when a bar touches both stop and TP1 (conservative).
const round = x => Math.round(x * 100) / 100;

export function simulateOutcome({ side, entry, sl, tp1 }, futureCandles) {
  const buy = String(side).toUpperCase() === 'BUY';
  const e = Number(entry), s = Number(sl), t = Number(tp1);
  const risk = Math.abs(e - s);
  if (!(risk > 0) || !Number.isFinite(t)) return { error: 'incomplete setup' };
  let filled = false, mfe = 0, mae = 0;
  for (const c of futureCandles || []) {
    const hi = Number(c.high), lo = Number(c.low);
    if (!filled) {
      if (buy ? lo <= e : hi >= e) filled = true;
      else continue;
    }
    mfe = Math.max(mfe, buy ? (hi - e) / risk : (e - lo) / risk);
    mae = Math.max(mae, buy ? (e - lo) / risk : (hi - e) / risk);
    const stopHit = buy ? lo <= s : hi >= s;
    const tpHit = buy ? hi >= t : lo <= t;
    if (stopHit) return { filled, outcome: 'STOP', mfeR: round(mfe), maeR: round(mae) };
    if (tpHit) return { filled, outcome: 'TP1', mfeR: round(mfe), maeR: round(mae) };
  }
  return { filled, outcome: filled ? 'OPEN' : 'NOT_FILLED', mfeR: round(mfe), maeR: round(mae) };
}
