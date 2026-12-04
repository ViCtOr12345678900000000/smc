// backend/services/alerts.js
import { getSettings } from './settings.js';
import { sendTelegram, formatWsAlert } from './telegram.js';
import { saveAlert } from './persist.js';

const lastStatus = new Map();
const lastAlertAt = new Map();

// ===== NORMALISE SYMBOL: XAUUSDm / XAUUSD / GOLD -> XAUUSD =====
export function normalizeSymbol(s) {
  const v = String(s || '').toUpperCase().replace(/[^A-Z]/g, '');
  if (v === 'GOLD' || v === 'XAU' || v === 'XAUUSDM') return 'XAUUSD';
  if (v.endsWith('M')) return v.slice(0, -1);
  return v || String(s || '').toUpperCase();
}

function maxDistance(symbol) {
  if (symbol === 'XAUUSD') return 15;
  if (symbol === 'XAGUSD') return 0.5;
  if (symbol === 'BTCUSD') return 800;
  if (symbol === 'ETHUSD') return 80;
  if (symbol === 'USDJPY') return 0.5;
  return 0.002;
}

// ===== PROBABILITY — calculated, never invented by Gemini =====
// Base from score20, adjusted by real evidence. Capped 35-82%.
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
    const maxDist = r.symbol === 'XAUUSD' ? 0.003 : 0.005;
    if (distPct > maxDist) p -= 8;
    if (distPct > 0.01) p -= 7;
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
  if (r.entryZone?.low && r.entryZone?.high) return r.entryZone;
  const z = r.activeZone;
  if (z?.low && z?.high) return { low: Number(z.low), high: Number(z.high), mid: Number(r.entry ?? z.midpoint ?? (Number(z.low) + Number(z.high)) / 2) };
  if (r.entry != null) {
    const buf = Math.abs(Number(r.entry)) * 0.002;
    return { low: Number(r.entry) - buf, high: Number(r.entry) + buf, mid: Number(r.entry) };
  }
  return null;
}

export function stillValidCheck(r, live) {
  if (!r?.entry || !live) return { valid: false, reason: 'No entry/live price' };
  const distPct = Math.abs(Number(live) - Number(r.entry)) / Number(live);
  const maxDist = normalizeSymbol(r.symbol) === 'XAUUSD' ? 0.003 : 0.005;
  if (distPct > maxDist) return { valid: false, reason: `Price left entry zone — ${(distPct * 100).toFixed(2)}% from entry ${r.entry}, now ${live}` };
  const zone = buildEntryZone(r);
  if (zone && (live < zone.low || live > zone.high)) return { valid: false, reason: `Price outside entry zone ${zone.low}-${zone.high}, now ${live}` };
  if (r.sl != null) {
    const side = String(r.side || r.direction || '').toLowerCase();
    if (side.includes('sell') || side.includes('bear')) { if (live > Number(r.sl)) return { valid: false, reason: `SL hit / invalidated at ${r.sl}` }; }
    else if (side.includes('buy') || side.includes('bull')) { if (live < Number(r.sl)) return { valid: false, reason: `SL hit / invalidated at ${r.sl}` }; }
  }
  return { valid: true, reason: 'Price inside entry zone, SL intact' };
}

export async function checkAndAlert(engineResult, force = false) {
  const settings = await getSettings();
  if (!settings.alertsEnabled && !force) return null;
  engineResult.symbol = normalizeSymbol(engineResult.symbol);
  engineResult.side = engineResult.side || (String(engineResult.direction || '').toLowerCase().includes('bear') || String(engineResult.direction || '').toLowerCase().includes('sell') ? 'SELL' : String(engineResult.direction || '').toLowerCase().includes('bull') || String(engineResult.direction || '').toLowerCase().includes('buy') ? 'BUY' : null);
  if (engineResult.side) engineResult.direction = engineResult.side;

  if (!force && (engineResult.source === 'gemini-failed-hold' || engineResult.source === 'local-engine-fallback' || engineResult.geminiError)) {
    if (!(engineResult.validatedStatus === 'CONFIRMED' && engineResult.entry && !engineResult._staleConfirmed)) {
      console.log(`🔕 Alert blocked ${engineResult.symbol}: source=${engineResult.source} — not a real setup`);
      return null;
    }
  }

  const score20 = engineResult.score20 ?? engineResult.score?.total ?? 0;
  if (!force && engineResult.status === 'INVALIDATED' && score20 >= 12) {
    console.log(`🔕 Alert blocked ${engineResult.symbol}: INVALIDATED but score ${score20}/20`);
    return null;
  }

  const livePriceEarly = engineResult.livePrice ?? engineResult.currentPrice ?? engineResult.price;
  if (!force && livePriceEarly && engineResult.entry != null) {
    const distPct = Math.abs(Number(engineResult.entry) - Number(livePriceEarly)) / Number(livePriceEarly);
    const maxPct = ['BTCUSD', 'ETHUSD'].includes(engineResult.symbol) ? 0.05 : 0.02;
    if (distPct > maxPct) {
      console.log(`🚫 Alert blocked ${engineResult.symbol}: hallucinated entry ${engineResult.entry} ${(distPct * 100).toFixed(2)}% from live ${livePriceEarly}`);
      return null;
    }
  }

  if (!force && engineResult._staleConfirmed && engineResult.entry) {
    const chk = stillValidCheck(engineResult, livePriceEarly);
    if (!chk.valid) {
      console.log(`🚫 Alert blocked ${engineResult.symbol}: prior CONFIRMED expired — ${chk.reason}`);
      const exp = { type: 'alert', symbol: engineResult.symbol, validatedStatus: 'EXPIRED', status: 'EXPIRED', alertType: 'ZONE INVALIDATED', alertReason: chk.reason, entry: engineResult.entry, sl: engineResult.sl, tp1: engineResult.tp1, price: livePriceEarly, livePrice: livePriceEarly, direction: engineResult.direction, side: engineResult.side, probability: calcProbability({ ...engineResult, livePrice: livePriceEarly }), time: new Date().toISOString(), telegramOk: false };
      try { await saveAlert(exp); } catch {}
      return exp;
    }
  }

  const prev = lastStatus.get(engineResult.symbol);
  const curr = engineResult.status;
  if (!force && prev === curr) return null;
  lastStatus.set(engineResult.symbol, curr);

  const shouldAlert = force || (curr === 'TESTING' && settings.alertOnTesting) || (curr === 'CONFIRMED' && settings.alertOnConfirmed) || (curr === 'INVALIDATED' && settings.alertOnInvalidated);
  if (!shouldAlert) return null;

  const livePrice = engineResult.livePrice ?? engineResult.currentPrice ?? engineResult.price;
  const zone = engineResult.activeZone || null;

  if (!force && curr === 'TESTING' && zone && livePrice) {
    const lo = Math.min(Number(zone.low ?? zone.price ?? 0), Number(zone.high ?? zone.price ?? 0));
    const hi = Math.max(Number(zone.low ?? zone.price ?? 0), Number(zone.high ?? zone.price ?? 0));
    if (lo > 0 && hi > 0) {
      const dist = livePrice < lo ? lo - livePrice : livePrice > hi ? livePrice - hi : 0;
      if (dist > maxDistance(engineResult.symbol)) {
        console.log(`🚫 Alert blocked ${engineResult.symbol}: live ${livePrice} ${dist.toFixed(2)} away from zone ${lo}-${hi}`);
        return null;
      }
    }
  }

  // ✅ FIX: CONFIRMED can never carry a "has not reached zone" reason.
  // If engine reason says price hasn't reached zone, it is NOT CONFIRMED — block it.
  // Gemini aiExplanation WINS over engine reason everywhere below.
  const finalReason = engineResult.aiExplanation || engineResult.reasoningFor || engineResult.reason || '';
  if (curr === 'CONFIRMED' && /has not reached|not reached|not in zone|outside.*zone|waiting for.*zone|has not.*zone/i.test(String(finalReason))) {
    console.log(`🚫 Alert blocked ${engineResult.symbol}: CONFIRMED but reason says price has not reached zone — "${finalReason.slice(0, 120)}"`);
    return null;
  }

  const alertType = curr === 'CONFIRMED'
    ? (engineResult.side === 'BUY' ? 'BUY SIGNAL' : engineResult.side === 'SELL' ? 'SELL SIGNAL' : 'CONFIRMED')
    : curr === 'TESTING' ? 'ZONE TESTED'
    : curr === 'INVALIDATED' ? 'ZONE INVALIDATED'
    : curr;

  const entryZone = buildEntryZone(engineResult);
  const probability = calcProbability({ ...engineResult, livePrice });
  const distPct = engineResult.entry && livePrice ? (Math.abs(Number(livePrice) - Number(engineResult.entry)) / Number(livePrice) * 100) : null;
  const gap = engineResult.brokerPrice && livePrice ? Math.abs(Number(engineResult.brokerPrice) - Number(livePrice)) : null;
  const ageMin = engineResult.confirmedAt ? Math.round((Date.now() - new Date(engineResult.confirmedAt).getTime()) / 60000) : null;

  const alert = {
    type: 'alert', symbol: engineResult.symbol, validatedStatus: curr, status: curr, alertType,
    // ✅ FIX: Gemini first, then reasoningFor, engine reason LAST. Never overwrite Gemini.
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

  const msg = formatWsAlert(alert);
  let telegramOk = false; let telegramError = null;
  if (msg) {
    try {
      telegramOk = await sendTelegram(msg);
      if (telegramOk) console.log(`📩 Telegram sent: ${engineResult.symbol} ${curr} • ${alertType} @ ${livePrice} • ${probability}%`);
      else telegramError = 'Telegram send returned false — check Bot Token / Chat ID';
    } catch (e) { telegramError = e.message; console.error('Telegram alert failed:', telegramError); }
  } else telegramError = 'formatWsAlert returned null (NO ALERT)';

  const emoji = curr === 'CONFIRMED' ? '🚨' : curr === 'TESTING' ? '👀' : '❌';
  const textMsg = `${emoji} SMC Intelligence\n` +
    `${engineResult.symbol} → ${curr} — ${probability}% Probability\n` +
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
