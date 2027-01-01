// Manual corrections to a trade's price levels and note. Pure: no database access, so it is unit-tested directly.
// Entry, stop, TP1 and TP2 can be corrected on any trade. For closed trades, realized R is recalculated from the
// exit price, because a wrong entry or stop changes the result. Trades with partial exits keep their banked R and
// are flagged, since the partial-close prices cannot be re-derived reliably.

const isLongDirection = t => /buy|long|bull/i.test(String(t?.direction || t?.type || t?.side || ''));
const positive = v => Number.isFinite(v) && v > 0;
const round4 = v => Math.round(v * 10000) / 10000;

export function applyLevelEdit(trade, { entry, sl, tp1, tp2, exitPrice, note } = {}) {
  const e = Number(entry), s = Number(sl), p = Number(tp1);
  if (![e, s, p].every(positive)) throw new Error('Entry, stop loss and target 1 must be positive numbers.');
  if (e === s) throw new Error('Entry and stop loss cannot be the same price.');

  const long = isLongDirection(trade);
  if (long ? !(s < e && e < p) : !(p < e && e < s)) {
    throw new Error(long
      ? 'For a BUY, the stop loss must be below entry and target 1 above entry.'
      : 'For a SELL, the stop loss must be above entry and target 1 below entry.');
  }

  const hasTp2 = tp2 !== null && tp2 !== undefined && tp2 !== '';
  const t2 = hasTp2 ? Number(tp2) : null;
  if (hasTp2 && (!positive(t2) || (long ? t2 <= p : t2 >= p))) {
    throw new Error('Target 2 must be beyond target 1 in the trade direction.');
  }

  const exitGiven = exitPrice !== null && exitPrice !== undefined && exitPrice !== '';
  const exitValue = exitGiven ? Number(exitPrice) : NaN;
  if (exitGiven && !positive(exitValue)) throw new Error('Exit price must be a positive number.');

  const warnings = [];
  const next = {
    ...trade,
    entry: e,
    sl: s,
    tp1: p,
    tp2: t2,
    rr: Math.round((Math.abs(p - e) / Math.abs(e - s)) * 100) / 100,
  };
  if (note !== undefined) next.note = String(note ?? '').trim() ? String(note) : null;

  const result = String(trade?.result || '').toUpperCase();
  const closed = ['WIN', 'LOSS', 'BE'].includes(result);
  if (closed) {
    if (trade.partials?.length) {
      warnings.push('This trade has partial exits, so its realized R was kept. Check it manually if needed.');
    } else {
      // A BE close sits at entry unless an exit price was supplied. A win or loss uses the recorded exit.
      let exit = exitGiven ? exitValue : (result === 'BE' ? e : Number(trade.exitPrice));
      if (!positive(exit)) {
        warnings.push('No exit price is recorded, so realized R was kept.');
      } else {
        const risk = e - s;
        const r = long ? (exit - e) / risk : (e - exit) / (s - e);
        const pnlR = round4(r);
        next.exitPrice = exit;
        next.pnlR = pnlR;
        next.finalLegR = pnlR;
        next.rrAchieved = pnlR;
        next.remainingPercentClosed = 100;
        next.result = pnlR > 0 ? 'WIN' : pnlR < 0 ? 'LOSS' : 'BE';
        next.status = next.result;
      }
    }
  }

  return { trade: next, warnings };
}
