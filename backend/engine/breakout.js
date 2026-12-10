// backend/engine/breakout.js
// Breakout + Retest - Advisor only. Wick != breakout. Need CLOSE + acceptance + retest.
export function runBreakoutEngine({ candles = [], srZonesHTF = [] } = {}) {
  candles = (candles || []).filter(c => c && c.complete !== false);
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
        type: 'BREAKOUT_BULLISH', level: lvl,
        status: closesAbove >= 2 ? 'ACCEPTANCE' : 'PENDING',
        note: closesAbove >= 2 ? 'Close above resistance + acceptance — wait for retest' : 'Close above resistance — needs 2nd close for acceptance',
      });
    }
    if (prev.close > lvl && curr.close < lvl) {
      events.push({
        type: 'BREAKDOWN_BEARISH', level: lvl,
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
    if (curr.high > lvl && curr.close < lvl && curr.close < curr.open && prev.close < lvl) events.push({ type: 'FAILED_BREAKOUT', level: lvl, direction: 'BEARISH', note: 'Trap - wicked above, closed back below' });
    if (curr.low < lvl && curr.close > lvl && curr.close > curr.open && prev.close > lvl) events.push({ type: 'FAILED_BREAKDOWN', level: lvl, direction: 'BULLISH', note: 'Trap - wicked below, closed back above' });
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
