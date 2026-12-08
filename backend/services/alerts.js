import { getSettings } from './settings.js';
import { sendTelegram, formatWsAlert, getOrderType, maxEntryDistFor, hardMaxEntryDistFor } from './telegram.js';
import { saveAlert } from './persist.js';

const lastStatus = new Map();
const lastAlertAt = new Map();
const ALERT_COOLDOWN_MS = 15 * 60 * 1000;

export function normalizeSymbol(s) {
  const v = String(s || '').toUpperCase().replace(/[^A-Z]/g, '');
  if (v === 'GOLD' || v === 'XAU' || v === 'XAUUSDM') return 'XAUUSD';
  // UPGRADED: was `if (v.endsWith('M'))` with no length check — would strip M from any 1-2 char symbol.
  if (v.endsWith('M') && v.length > 3) return v.slice(0, -1);
  return v || String(s || '').toUpperCase();
}
// UPGRADED: maxDistance() was unused + flat. Removed — distance is now order-type aware via telegram.js helpers.
function alertKeyFor(sym, status, entry, sl) {
  return `${sym}-${String(status || '').toUpperCase()}-${entry ?? ''}-${sl ?? ''}`;
}
// UPGRADED: was flat 0.003/0.005 for entry distance. Now order-type aware, same as telegram.js calcProbability,
// so alerts.js and telegram.js can no longer disagree on whether a BUY STOP is "too far".
export function calcProbability(r) {
  const score = r.score20 ?? r.score?.total ?? 0;
  let p = 0;
  if (score >= 19) p = 74;
  else if (score >= 18) p = 70;
  else if (score >= 17) p = 66;
  else if (score >= 16) p = 62;
  else if (score >= 15) p = 58;
  else if (score >= 12) p = 50;
  else if (score >= 8) p = 42;
  else p = 35;
  const live = r.livePrice ?? r.currentPrice ?? r.price;
  const zone = r.activeZone || r.entryZone || null;
  if (zone && live && zone.low && zone.high && live >= Number(zone.low) && live <= Number(zone.high)) p += 4;
  if (r.htfAligned) p += 3;
  const pa = JSON.stringify(r.priceActionEvidence || r.reasoningFor || '');
  if (r.displacement?.isDisplacement) p += 2;
  if (/engulfing|displacement|rejection/i.test(pa)) p += 1;
  if (r.entry && live) {
    const distPct = Math.abs(Number(live) - Number(r.entry)) / Number(live);
    const orderType = r.orderType || getOrderType(r.side || r.direction, r.entry, live);
    const maxDist = maxEntryDistFor(orderType, r.symbol);
    if (distPct > maxDist) p -= 8;
    if (distPct > hardMaxEntryDistFor(r.symbol)) p -= 7;
  }
  if (r.brokerPrice && live) {
    const gapPct = Math.abs(Number(r.brokerPrice) - Number(live)) / Number(live);
    if (gapPct > 0.003) p -= 8;
    else if (gapPct > 0.0015) p -= 4;
  }
  if (!r.closedCandleConfirmed && r.validatedStatus === 'CONFIRMED') p -= 2;
  if ((r.rr || 0) >= 3) p += 2;
  else if ((r.rr || 0) < 2) p -= 5;
  return Math.max(35, Math.min(82, Math.round(p)));
}
export function buildEntryZone(r) {
  const supplied = r?.entryZone;
  if (supplied && Number.isFinite(Number(supplied.low)) && Number.isFinite(Number(supplied.high))) {
    const low = Math.min(Number(supplied.low), Number(supplied.high));
    const high = Math.max(Number(supplied.low), Number(supplied.high));
    if (high > low) return { ...supplied, low, high, mid: Number(supplied.mid ?? supplied.midpoint ?? ((low + high) / 2)) };
  }
  const z = r?.activeZone;
  if (z && Number.isFinite(Number(z.low)) && Number.isFinite(Number(z.high))) {
    const low = Math.min(Number(z.low), Number(z.high));
    const high = Math.max(Number(z.low), Number(z.high));
    if (high > low) return { low, high, mid: Number(r.entry ?? z.midpoint ?? ((low + high) / 2)), source: z.type || z.name || 'activeZone' };
  }
  // No fabricated +/- percentage zone. A missing zone remains missing and
  // the caller must keep the setup in TESTING until a real execution area exists.
  return null;
}
// ===== FIXED: tick wick != invalidation. Only a CLOSED candle beyond SL invalidates. =====
// opts: { closedCandleClose, candleClosed, priceSource }
// - If candleClosed=false (live tick), a touch beyond SL returns { valid:true, pending:true }
// - If candleClosed=true and closedCandleClose beyond SL, returns { valid:false }
// Pass closed candle from candles: lastClosedCandle(h1).close — NOT h1[-2] and NOT live tick.
export function stillValidCheck(r, live, opts = {}) {
  if (!r?.entry || !live) return { valid: false, reason: 'No entry/live price' };
  const distPct = Math.abs(Number(live) - Number(r.entry)) / Number(live);
  // UPGRADED: was flat 0.003 XAU / 0.005 others. Now order-type aware — a 1.3% BUY STOP is normal, a 1.3% BUY LIMIT is far.
  // Uses telegram.js maxEntryDistFor so alerts.js + telegram.js + signalEngine + gemini all agree.
  const orderType = r.orderType || getOrderType(r.side || r.direction, r.entry, live);
  const maxDist = maxEntryDistFor(orderType, r.symbol);
  if (distPct > maxDist) return { valid: false, reason: `Price left entry zone — ${(distPct * 100).toFixed(2)}% from entry ${r.entry}, now ${live} (max for ${orderType} ${(maxDist * 100).toFixed(1)}%)` };
  const zone = buildEntryZone(r);
  if (zone && (live < zone.low || live > zone.high)) return { valid: false, reason: `Price outside entry zone ${zone.low}-${zone.high}, now ${live}` };
  if (r.sl != null) {
    const side = String(r.side || r.direction || '').toLowerCase();
    const sl = Number(r.sl);
    const buf = Math.abs(sl) * 0.001;
    const beyondSL = side.includes('sell') || side.includes('bear') ? live > sl + buf : side.includes('buy') || side.includes('bull') ? live < sl - buf : false;
    if (beyondSL) {
      if (!opts.candleClosed) {
        return { valid: true, pending: true, reason: `Tick touched SL ${sl} (live ${live}) — waiting for candle close to confirm invalidation` };
      }
      const close = Number(opts.closedCandleClose ?? live);
      const closedBeyond = side.includes('sell') || side.includes('bear') ? close > sl + buf : close < sl - buf;
      if (!closedBeyond) return { valid: true, pending: true, reason: `Wick beyond SL ${sl} but closed candle ${close} held — still valid` };
      return { valid: false, reason: `SL hit / invalidated at ${sl} — closed candle ${close} beyond SL` };
    }
  }
  return { valid: true, reason: 'Price inside entry zone, SL intact' };
}

// ===== SINGLE TELEGRAM SENDER — only called from server.js handleStatusChange =====
// checkAndAlert NO LONGER sends Telegram by itself. It builds + saves the alert and
// returns it. server.js decides if/when to send, with cooldown + half-signal guard.
// If you call this directly and DO want Telegram, pass { allowTelegram: true }.
export async function checkAndAlert(engineResult, force = false, opts = {}) {
  const settings = await getSettings();
  if (!settings.alertsEnabled && !force) return null;
  engineResult.symbol = normalizeSymbol(engineResult.symbol);
  engineResult.side = engineResult.side || (String(engineResult.direction || '').toLowerCase().includes('bear') || String(engineResult.direction || '').toLowerCase().includes('sell') ? 'SELL' : String(engineResult.direction || '').toLowerCase().includes('bull') || String(engineResult.direction || '').toLowerCase().includes('buy') ? 'BUY' : null);
  if (engineResult.side) engineResult.direction = engineResult.side;

  // UPGRADED: was engineResult.status only — server.js uses validatedStatus. Now validatedStatus wins.
  const currEarly = String(engineResult.validatedStatus || engineResult.status || '').toUpperCase();
  if (!force && (currEarly === 'TESTING' || currEarly === 'WAITING')) {
    console.log(`🔕 Alert blocked ${engineResult.symbol}: ${currEarly} — no confirmed location reaction / Gemini decision yet`);
    return null;
  }
  if (!force && (engineResult.source === 'gemini-failed-hold' || engineResult.source === 'local-engine-fallback' || engineResult.source === 'engine-hybrid + gemini-pending' || engineResult.isGeminiPending || engineResult.geminiError)) {
    if (!(engineResult.validatedStatus === 'CONFIRMED' && engineResult.entry && !engineResult._staleConfirmed && !engineResult.isGeminiPending)) {
      console.log(`🔕 Alert blocked ${engineResult.symbol}: source=${engineResult.source} — not a real setup`);
      return null;
    }
  }
  if (currEarly === 'CONFIRMED' && (engineResult.entry == null || engineResult.sl == null || engineResult.tp1 == null)) {
    console.log(`🚫 Alert blocked ${engineResult.symbol}: CONFIRMED but entry/sl/tp1 missing — half-signal`);
    return null;
  }

  const score20 = engineResult.score20 ?? engineResult.score?.total ?? 0;
  if (!force && engineResult.status === 'INVALIDATED' && score20 >= 12) {
    console.log(`🔕 Alert blocked ${engineResult.symbol}: INVALIDATED but score ${score20}/20`);
    return null;
  }
  const livePriceEarly = engineResult.livePrice ?? engineResult.currentPrice ?? engineResult.price;
  if (!force && livePriceEarly && engineResult.entry != null) {
    const distPct = Math.abs(Number(engineResult.entry) - Number(livePriceEarly)) / Number(livePriceEarly);
    const maxPct = hardMaxEntryDistFor(engineResult.symbol);
    if (distPct > maxPct) {
      console.log(`🚫 Alert blocked ${engineResult.symbol}: hallucinated entry ${engineResult.entry} ${(distPct * 100).toFixed(2)}% from live ${livePriceEarly}`);
      return null;
    }
  }
  if (!force && engineResult._staleConfirmed && engineResult.entry) {
    const chk = stillValidCheck(engineResult, livePriceEarly, { closedCandleClose: opts.closedCandleClose, candleClosed: opts.candleClosed ?? false });
    if (chk.pending) {
      console.log(`⏳ Alert pending ${engineResult.symbol}: ${chk.reason}`);
      return null;
    }
    if (!chk.valid) {
      console.log(`🚫 Alert blocked ${engineResult.symbol}: prior CONFIRMED expired — ${chk.reason}`);
      const exp = { type: 'alert', symbol: engineResult.symbol, validatedStatus: 'EXPIRED', status: 'EXPIRED', alertType: 'ZONE INVALIDATED', alertReason: chk.reason, entry: engineResult.entry, sl: engineResult.sl, tp1: engineResult.tp1, price: livePriceEarly, livePrice: livePriceEarly, direction: engineResult.direction, side: engineResult.side, probability: calcProbability({ ...engineResult, livePrice: livePriceEarly }), time: new Date().toISOString(), telegramOk: false };
      try { await saveAlert(exp); } catch {}
      return exp;
    }
  }

  const prev = lastStatus.get(engineResult.symbol);
  // UPGRADED: curr now uses validatedStatus first, matching server.js + telegram.js.
  const curr = engineResult.validatedStatus || engineResult.status;
  const key = alertKeyFor(engineResult.symbol, curr, engineResult.entry, engineResult.sl);
  if (!force && prev && prev.status === curr && Number(prev.entry ?? -1) === Number(engineResult.entry ?? -1) && Number(prev.sl ?? -1) === Number(engineResult.sl ?? -1)) return null;
  if (!force && prev && prev.status === curr) {
    const last = lastAlertAt.get(key) || 0;
    if (Date.now() - last < ALERT_COOLDOWN_MS) return null;
  }
  lastStatus.set(engineResult.symbol, { status: curr, entry: engineResult.entry ?? null, sl: engineResult.sl ?? null, at: Date.now() });
  lastAlertAt.set(key, Date.now());

  const shouldAlert = force || (curr === 'CONFIRMED' && settings.alertOnConfirmed) || (curr === 'INVALIDATED' && settings.alertOnInvalidated);
  if (!shouldAlert) return null;

  const livePrice = engineResult.livePrice ?? engineResult.currentPrice ?? engineResult.price;
  const zone = engineResult.activeZone || null;
  const finalReason = engineResult.aiExplanation || engineResult.reasoningFor || engineResult.reason || '';
  if (curr === 'CONFIRMED' && /has not reached|not reached|not in zone|outside.*zone|waiting for.*zone|has not.*zone/i.test(String(finalReason))) {
    console.log(`🚫 Alert blocked ${engineResult.symbol}: CONFIRMED but reason says price has not reached zone — "${finalReason.slice(0, 120)}"`);
    return null;
  }

  const alertType = curr === 'CONFIRMED'
    ? (engineResult.side === 'BUY' ? 'BUY SIGNAL' : engineResult.side === 'SELL' ? 'SELL SIGNAL' : 'CONFIRMED')
    : curr === 'INVALIDATED' ? 'ZONE INVALIDATED'
    : curr;
  const entryZone = buildEntryZone(engineResult);
  const probability = calcProbability({ ...engineResult, livePrice });
  const distPct = engineResult.entry && livePrice ? (Math.abs(Number(livePrice) - Number(engineResult.entry)) / Number(livePrice) * 100) : null;
  const gap = engineResult.brokerPrice && livePrice ? Math.abs(Number(engineResult.brokerPrice) - Number(livePrice)) : null;
  const ageMin = engineResult.confirmedAt ? Math.round((Date.now() - new Date(engineResult.confirmedAt).getTime()) / 60000) : null;

  const alert = {
    type: 'alert', symbol: engineResult.symbol, validatedStatus: curr, status: curr, alertType,
    alertReason: finalReason,
    aiExplanation: engineResult.aiExplanation || null,
    reasoningFor: engineResult.reasoningFor || null,
    activeZone: engineResult.activeZone || null, entryZone,
    signalType: engineResult.entryModel || engineResult.signalType || '',
    score20, entry: engineResult.entry ?? null, sl: engineResult.sl ?? null,
    tp1: engineResult.tp1 ?? engineResult.tp ?? null, tp2: engineResult.tp2 ?? null,
    rr: engineResult.rr ?? null, price: livePrice, livePrice, currentPrice: livePrice,
    brokerPrice: engineResult.brokerPrice ?? null, priceGap: gap, distanceFromEntryPct: distPct,
    probability, direction: engineResult.direction, side: engineResult.side, time: Date.now(),
  };

  let telegramOk = false; let telegramError = null;
  if (opts.allowTelegram) {
    const msg = formatWsAlert(alert);
    if (msg) {
      try {
        telegramOk = await sendTelegram(msg);
        if (telegramOk) console.log(`📩 Telegram sent: ${engineResult.symbol} ${curr} • ${alertType} @ ${livePrice} • ${probability}%`);
        else telegramError = 'Telegram send returned false — check Bot Token / Chat ID';
      } catch (e) { telegramError = e.message; console.error('Telegram alert failed:', telegramError); }
    } else telegramError = 'formatWsAlert returned null (NO ALERT)';
  }

  const emoji = curr === 'CONFIRMED' ? '🚨' : '❌';
  const textMsg = `${emoji} SMC Intelligence\n` +
    `${engineResult.symbol} → ${curr} — ${probability}% Probability (model estimate, not backtested)\n` +
    `Dir: ${engineResult.side || engineResult.direction || '-'}\n` +
    `Live Price: ${livePrice}${engineResult.brokerPrice ? ` | Broker: ${engineResult.brokerPrice} | Gap: ${gap?.toFixed(2)}` : ''}\n` +
    `Entry Zone: ${entryZone ? `${entryZone.low?.toFixed(2)} - ${entryZone.high?.toFixed(2)} (mid ${entryZone.mid?.toFixed(2)})` : '-'}\n` +
    `Entry: ${engineResult.entry || '-'} | Dist: ${distPct != null ? distPct.toFixed(2) + '%' : '-'}\n` +
    `Zone: ${zone ? `${zone.low ?? zone.price}-${zone.high ?? zone.price} ${zone.name || ''}` : '-'}\n` +
    `Score: ${alert.score20}/20 | RR: ${engineResult.rr || '-'}R\n` +
    `SL: ${engineResult.sl || '-'} | TP1: ${engineResult.tp1 || engineResult.tp || '-'} | TP2: ${engineResult.tp2 || '-'}\n` +
    `${ageMin != null ? `Age: ${ageMin}m ago\n` : ''}` +
    `${finalReason}`;

  const finalAlert = { ...alert, message: textMsg, time: new Date().toISOString(), telegramOk, telegramError };
  try { await saveAlert(finalAlert); } catch {}
  return finalAlert;
}

export function clearAlertHistory(symbol) {
  if (symbol) { lastStatus.delete(symbol); lastAlertAt.delete(symbol); }
  else { lastStatus.clear(); lastAlertAt.clear(); }
}
