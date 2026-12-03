import { getSettings } from './settings.js';
import { sendTelegram, formatWsAlert } from './telegram.js';

const lastStatus = new Map();

export async function checkAndAlert(engineResult, force = false) {
  const settings = getSettings();
  if (!settings.alertsEnabled && !force) return null;

  const prev = lastStatus.get(engineResult.symbol);
  const curr = engineResult.status;

  // Only alert when status CHANGES - prevents spam every 60s
  // force=true bypasses this for the Sample button
  if (!force && prev === curr) return null;
  lastStatus.set(engineResult.symbol, curr);

  const shouldAlert =
    force ||
    (curr === 'TESTING' && settings.alertOnTesting) ||
    (curr === 'CONFIRMED' && settings.alertOnConfirmed) ||
    (curr === 'INVALIDATED' && settings.alertOnInvalidated);

  if (!shouldAlert) return null;

  // INTEGRATED: Build the shape AlertBell + Telegram both expect.
  // Was: { status, message } only — bell couldn't read alertType / zone / score.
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
    score20: engineResult.score20 ?? engineResult.score?.total ?? 0,
    // INTEGRATED: Score is /20 everywhere — was /14 here, wrong label
    entry: engineResult.entry ?? null,
    sl: engineResult.sl ?? null,
    tp1: engineResult.tp1 ?? engineResult.tp ?? null,
    tp2: engineResult.tp2 ?? null,
    price: engineResult.price,
    direction: engineResult.direction,
    time: Date.now(),
  };

  // INTEGRATED: Use telegram.js — live Settings token, HTML format, deduped.
  // Was: own axios.post with plain text, bypassed telegram.js.
  // alertTelegram is ALWAYS ON (settings.js forces true) — no check needed, but keep log if disabled.
  const msg = formatWsAlert(alert);
  let telegramOk = false;
  let telegramError = null;

  if (msg) {
    try {
      telegramOk = await sendTelegram(msg);
      if (telegramOk) console.log(`📩 Telegram sent: ${engineResult.symbol} ${curr} • ${alertType}`);
      else telegramError = 'Telegram send returned false — check Bot Token / Chat ID in Settings';
    } catch (e) {
      telegramError = e.message;
      console.error('Telegram alert failed:', telegramError);
    }
  } else {
    telegramError = 'formatWsAlert returned null (NO ALERT)';
  }

  // INTEGRATED: Keep plain-text message for WS / bell fallback + logs
  const emoji = curr === 'CONFIRMED' ? '🚨' : curr === 'TESTING' ? '👀' : '❌';
  const textMsg = `${emoji} SMC Intelligence\n` +
    `${engineResult.symbol} → ${curr}\n` +
    `Dir: ${engineResult.direction || '-'}\n` +
    `Price: ${engineResult.price}\n` +
    `Score: ${alert.score20}/20\n` +
    `Entry: ${engineResult.entry || '-'}\n` +
    `SL: ${engineResult.sl || '-'}\n` +
    `TP1: ${engineResult.tp1 || engineResult.tp || '-'}\n` +
    `TP2: ${engineResult.tp2 || '-'}\n` +
    `RR: ${engineResult.rr || '-'}R\n` +
    `${engineResult.aiExplanation || engineResult.reason || ''}`;

  return { ...alert, message: textMsg, time: new Date().toISOString(), telegramOk, telegramError };
}

// INTEGRATED: For tests / Sample button — clears last-status so next real alert fires again
export function clearAlertHistory(symbol) {
  if (symbol) lastStatus.delete(symbol);
  else lastStatus.clear();
}