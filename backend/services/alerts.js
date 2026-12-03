import { getSettings } from './settings.js';
import { sendTelegram, formatWsAlert } from './telegram.js';

const lastStatus = new Map();
const lastAlertAt = new Map();

function maxDistance(symbol) {
  if (symbol === 'XAUUSD') return 15;
  if (symbol === 'XAGUSD') return 0.5;
  if (symbol === 'BTCUSD') return 800;
  if (symbol === 'ETHUSD') return 80;
  if (symbol === 'USDJPY') return 0.5;
  return 0.002;
}

export async function checkAndAlert(engineResult, force = false) {
  const settings = getSettings();
  if (!settings.alertsEnabled && !force) return null;

  // INTEGRATED FIX v5 — GBPUSD BUG: Never alert on Gemini-failed holds.
  // Score 0/20 + TESTING + gemini-failed-hold = "we don't know", not a setup.
  if (!force && (engineResult.source === 'gemini-failed-hold' || engineResult.source === 'local-engine-fallback' || engineResult.geminiError)) {
    // Allow CONFIRMED through only if it has a real entry from priorConfirmed memory
    if (!(engineResult.validatedStatus === 'CONFIRMED' && engineResult.entry && !engineResult._staleConfirmed)) {
      // Still allow INVALIDATED through? No — a failed Gemini cannot invalidate either.
      // Only exception: if caller explicitly forced it (test button).
      console.log(`🔕 Alert blocked ${engineResult.symbol}: source=${engineResult.source} geminiError=${engineResult.geminiError?.slice(0, 120) || ''} — not a real setup`);
      return null;
    }
  }

  // INTEGRATED FIX v5 — CONTRADICTORY INVALIDATED: GBPUSD sent INVALIDATED + 16/20 + bullish "clean rejection".
  // An invalidated setup cannot be high-score + bullish. Block it, it is a hallucination / logic bug.
  const score20 = engineResult.score20 ?? engineResult.score?.total ?? 0;
  if (!force && engineResult.status === 'INVALIDATED' && score20 >= 12) {
    console.log(`🔕 Alert blocked ${engineResult.symbol}: INVALIDATED but score ${score20}/20 — contradictory, likely hallucinated`);
    return null;
  }

  // INTEGRATED FIX v5 — HALLUCINATED ENTRY: GBPUSD live 1.2967, Gemini said 1.159 (1370 pips away).
  // If entry is >2% away from live for FX / >5% for crypto, block the alert entirely.
  const livePriceEarly = engineResult.livePrice ?? engineResult.currentPrice ?? engineResult.price;
  if (!force && livePriceEarly && engineResult.entry != null) {
    const distPct = Math.abs(Number(engineResult.entry) - Number(livePriceEarly)) / Number(livePriceEarly);
    const maxPct = ['BTCUSD', 'ETHUSD'].includes(engineResult.symbol) ? 0.05 : 0.02;
    if (distPct > maxPct) {
      console.log(`🚫 Alert blocked ${engineResult.symbol}: hallucinated entry ${engineResult.entry} is ${(distPct * 100).toFixed(2)}% away from live ${livePriceEarly}`);
      return null;
    }
  }

  const prev = lastStatus.get(engineResult.symbol);
  const curr = engineResult.status;
  if (!force && prev === curr) return null;
  lastStatus.set(engineResult.symbol, curr);

  const shouldAlert =
    force ||
    (curr === 'TESTING' && settings.alertOnTesting) ||
    (curr === 'CONFIRMED' && settings.alertOnConfirmed) ||
    (curr === 'INVALIDATED' && settings.alertOnInvalidated);
  if (!shouldAlert) return null;

  // INTEGRATED FIX: Use LIVE price, not candle close. server.js now passes livePrice.
  const livePrice = engineResult.livePrice ?? engineResult.currentPrice ?? engineResult.price;
  const zone = engineResult.activeZone || null;

  // INTEGRATED FIX: ZONE APPROACHING guard — your bug: live 3710, zone 3650-3680, dist 30 > max 15 => BLOCKED
  // Only applies to TESTING / zone alerts, never blocks CONFIRMED BUY/SELL
  if (!force && curr === 'TESTING' && zone && livePrice) {
    const lo = Math.min(Number(zone.low ?? zone.price ?? 0), Number(zone.high ?? zone.price ?? 0));
    const hi = Math.max(Number(zone.low ?? zone.price ?? 0), Number(zone.high ?? zone.price ?? 0));
    if (lo > 0 && hi > 0) {
      const dist = livePrice < lo ? lo - livePrice : livePrice > hi ? livePrice - hi : 0;
      if (dist > maxDistance(engineResult.symbol)) {
        console.log(`🚫 Alert blocked ${engineResult.symbol}: live ${livePrice} is ${dist.toFixed(2)} away from zone ${lo}-${hi} — stale candle close`);
        return null;
      }
    }
  }

  const alertType = curr === 'CONFIRMED'
    ? (engineResult.direction === 'Bullish' ? 'BUY SIGNAL' : engineResult.direction === 'Bearish' ? 'SELL SIGNAL' : 'CONFIRMED')
    : curr === 'TESTING' ? 'ZONE TESTED'
    : curr === 'INVALIDATED' ? 'ZONE INVALIDATED'
    : curr;

  const alert = {
    type: 'alert',
    symbol: engineResult.symbol,
    validatedStatus: curr,
    status: curr,
    alertType,
    alertReason: engineResult.aiExplanation || engineResult.reason || '',
    activeZone: engineResult.activeZone || null,
    signalType: engineResult.entryModel || engineResult.signalType || '',
    score20,
    entry: engineResult.entry ?? null,
    sl: engineResult.sl ?? null,
    tp1: engineResult.tp1 ?? engineResult.tp ?? null,
    tp2: engineResult.tp2 ?? null,
    price: livePrice,
    livePrice,
    currentPrice: livePrice,
    direction: engineResult.direction,
    time: Date.now(),
  };

  const msg = formatWsAlert(alert);
  let telegramOk = false;
  let telegramError = null;
  if (msg) {
    try {
      telegramOk = await sendTelegram(msg);
      if (telegramOk) console.log(`📩 Telegram sent: ${engineResult.symbol} ${curr} • ${alertType} @ ${livePrice}`);
      else telegramError = 'Telegram send returned false — check Bot Token / Chat ID in Settings';
    } catch (e) {
      telegramError = e.message;
      console.error('Telegram alert failed:', telegramError);
    }
  } else {
    telegramError = 'formatWsAlert returned null (NO ALERT)';
  }

  const emoji = curr === 'CONFIRMED' ? '🚨' : curr === 'TESTING' ? '👀' : '❌';
  const textMsg = `${emoji} SMC Intelligence\n` +
    `${engineResult.symbol} → ${curr}\n` +
    `Dir: ${engineResult.direction || '-'}\n` +
    `Live Price: ${livePrice}\n` +
    `Zone: ${zone ? `${zone.low ?? zone.price}-${zone.high ?? zone.price} ${zone.name || ''}` : '-'}\n` +
    `Score: ${alert.score20}/20\n` +
    `Entry: ${engineResult.entry || '-'}\n` +
    `SL: ${engineResult.sl || '-'}\n` +
    `TP1: ${engineResult.tp1 || engineResult.tp || '-'}\n` +
    `TP2: ${engineResult.tp2 || '-'}\n` +
    `RR: ${engineResult.rr || '-'}R\n` +
    `${engineResult.aiExplanation || engineResult.reason || ''}`;

  return { ...alert, message: textMsg, time: new Date().toISOString(), telegramOk, telegramError };
}

export function clearAlertHistory(symbol) {
  if (symbol) { lastStatus.delete(symbol); lastAlertAt.delete(symbol); }
  else { lastStatus.clear(); lastAlertAt.clear(); }
}