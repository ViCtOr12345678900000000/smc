import axios from 'axios';
import { getSettings } from './settings.js';

function getCreds(overrideToken, overrideChatId, overrideChannelId) {
  let token = overrideToken, chatId = overrideChatId, channelId = overrideChannelId;
  if (!token || !chatId || !channelId) {
    try {
      const s = getSettings();
      token = token || s.telegramBotToken || process.env.TELEGRAM_BOT_TOKEN;
      chatId = chatId || s.telegramChatId || process.env.TELEGRAM_CHAT_ID;
      channelId = channelId || s.telegramChannelId || s.channelId || process.env.TELEGRAM_CHANNEL_ID;
    } catch {
      token = token || process.env.TELEGRAM_BOT_TOKEN;
      chatId = chatId || process.env.TELEGRAM_CHAT_ID;
      channelId = channelId || process.env.TELEGRAM_CHANNEL_ID;
    }
  }
  return { token, chatId, channelId };
}

// Returns all unique targets: personal chat + channel
function getTargets(chatId, channelId) {
  return [...new Set([chatId, channelId].filter(Boolean).map(String))];
}

export const DECIMALS = {
  XAUUSD: 2, XAGUSD: 2, BTCUSD: 0, ETHUSD: 2,
  EURUSD: 5, GBPUSD: 5, USDJPY: 3,
};
export function decimalsFor(symbol) { return DECIMALS[normalizeSymbol(symbol)] ?? 2; }
export function fmt(symbol, price) {
  if (price === null || price === undefined || isNaN(Number(price))) return '—';
  return Number(price).toFixed(decimalsFor(symbol));
}
export function normalizeSymbol(s) {
  const v = String(s || '').toUpperCase().replace(/[^A-Z]/g, '');
  if (v === 'GOLD' || v === 'XAU' || v === 'XAUUSDM') return 'XAUUSD';
  if (v.endsWith('M') && v.length > 3) return v.slice(0, -1);
  return v || String(s || '').toUpperCase();
}
export function toSide(v) {
  const s = String(v || '').toLowerCase();
  if (s.includes('buy') || s.includes('bull') || s.includes('long')) return 'BUY';
  if (s.includes('sell') || s.includes('bear') || s.includes('short')) return 'SELL';
  return null;
}
export function pickReason(obj) {
  return obj?.aiExplanation || obj?.alertReason || obj?.reasoningFor || obj?.reason || '—';
}
export function gradeFromScore20(score20) {
  const s = Number(score20 ?? 0);
  if (s >= 18) return 'A+';
  if (s >= 15) return 'A+';
  if (s >= 12) return 'A';
  if (s >= 8) return 'B';
  return 'C';
}
export function isContradictoryConfirmed(obj) {
  const status = String(obj?.validatedStatus || obj?.status || '').toUpperCase();
  if (status !== 'CONFIRMED') return false;
  const r = String(pickReason(obj));
  return /has not reached|not reached|not in zone|outside.*zone|waiting for.*zone|has not.*zone/i.test(r);
}

export async function sendTelegram(message, overrideToken, overrideChatId, overrideChannelId) {
  if (!message) return false;
  const { token, chatId, channelId } = getCreds(overrideToken, overrideChatId, overrideChannelId);
  if (!token || (!chatId && !channelId)) { console.log('[Telegram] Skipped - no token/chat_id in Settings or .env'); return false; }
  const targets = getTargets(chatId, channelId);
  let anyOk = false;
  for (const id of targets) {
    try {
      await axios.post(`https://api.telegram.org/bot${token}/sendMessage`, {
        chat_id: id, text: message, parse_mode: 'HTML',
      });
      console.log(`[Telegram] Sent ✅ to ${id}`);
      anyOk = true;
    } catch (e) {
      console.log(`[Telegram] Failed for ${id}:`, e.response?.data?.description || e.message);
    }
  }
  return anyOk;
}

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
  const zone = r.entryZone || r.activeZone || null;
  if (zone && live && zone.low && zone.high && live >= Number(zone.low) && live <= Number(zone.high)) p += 4;
  if (r.htfAligned) p += 3;
  if (r.displacement?.isDisplacement) p += 2;
  if (/engulfing|displacement|rejection/i.test(JSON.stringify(r.priceActionEvidence || r.reasoningFor || ''))) p += 1;
  if (r.entry && live) {
    const distPct = Math.abs(Number(live) - Number(r.entry)) / Number(live);
    const maxDist = normalizeSymbol(r.symbol) === 'XAUUSD' ? 0.003 : 0.005;
    if (distPct > maxDist) p -= 8;
    if (distPct > 0.01) p -= 7;
  }
  if (r.brokerPrice && live) {
    const gapPct = Math.abs(Number(r.brokerPrice) - Number(live)) / Number(live);
    if (gapPct > 0.003) p -= 8;
    else if (gapPct > 0.0015) p -= 4;
  }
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

function sharedLines(a) {
  const sym = normalizeSymbol(a.symbol);
  const side = toSide(a.side || a.direction);
  const live = a.livePrice ?? a.currentPrice ?? a.price;
  const prob = a.probability ?? calcProbability({ ...a, symbol: sym, livePrice: live });
  const zone = buildEntryZone({ ...a, symbol: sym });
  const distPct = a.distanceFromEntryPct ?? (a.entry && live ? (Math.abs(Number(live) - Number(a.entry)) / Number(live) * 100) : null);
  const gap = a.priceGap ?? (a.brokerPrice && live ? Math.abs(Number(a.brokerPrice) - Number(live)) : null);
  const lines = [];
  lines.push(`<b>Probability:</b> ${prob}%`);
  lines.push(`<b>Dir:</b> ${side || '—'}`);
  lines.push(`<b>Score:</b> ${a.score20 != null ? `${a.score20}/20` : `${a.score?.total ?? '—'}`}`);
  if (a.rr != null) lines.push(`<b>RR:</b> ${Number(a.rr).toFixed(2)}R`);
  if (zone) lines.push(`<b>Entry Zone:</b> ${fmt(sym, zone.low)} - ${fmt(sym, zone.high)} (mid ${fmt(sym, zone.mid ?? a.entry)})`);
  if (a.entry != null) lines.push(`<b>Entry:</b> ${fmt(sym, a.entry)}${distPct != null ? ` | Dist: ${distPct.toFixed(2)}%` : ''}`);
  if (live != null) lines.push(`<b>App Price:</b> ${fmt(sym, live)}${a.brokerPrice != null ? ` | Broker: ${fmt(sym, a.brokerPrice)} | Gap: ${fmt(sym, gap)}` : ''}`);
  if (a.sl != null) lines.push(`<b>SL:</b> ${fmt(sym, a.sl)}`);
  if (a.tp1 != null) lines.push(`<b>TP1:</b> ${fmt(sym, a.tp1)}`);
  if (a.tp2 != null) lines.push(`<b>TP2:</b> ${fmt(sym, a.tp2)}`);
  if (a.confirmedAt) {
    const ageMin = Math.round((Date.now() - new Date(a.confirmedAt).getTime()) / 60000);
    lines.push(`<b>Age:</b> ${ageMin}m ago`);
  }
  return { lines, prob, side, live, zone, distPct, gap };
}

// ===== NEW: SITE ALERT ONLY — allows TESTING + CONFIRMED + INVALIDATED =====
// Site bell must show TESTING. Telegram blocking stays in formatWsAlert() below.
export function formatSiteAlert(a) {
  const t = a.alertType || a.validatedStatus || a.status || 'ALERT';
  if (!t || t === 'NO ALERT') return null;
  if (isContradictoryConfirmed(a)) return null;
  const sym = normalizeSymbol(a.symbol);
  const st = String(a.validatedStatus || a.status || '').toUpperCase();
  const emoji = /BUY|BULLISH/.test(t) ? '🟢' : /SELL|BEARISH/.test(t) ? '🔴' : /INVALIDATED|EXPIRED/.test(t) ? '⛔' : /TESTING/.test(st) ? '👀' : /APPROACHING|TESTED/.test(t) ? '👁️' : '🔔';
  const { lines, prob } = sharedLines(a);
  return `<b>${emoji} ${sym} — ${t} — ${prob}% Probability</b>\n\n` +
    `<b>Status:</b> ${a.validatedStatus || a.status || '—'}</b>\n` +
    `<b>Zone:</b> ${a.activeZone?.name || a.activeZone?.type || '—'}\n` +
    lines.join('\n') + `\n` +
    `<b>Reason:</b> ${pickReason(a)}\n` +
    `${a.structuralFailures?.length ? `\n<b>Structural:</b> ${a.structuralFailures.join(' | ')}\n` : ''}` +
    `\n<i>SMC Intelligence • ${new Date().toLocaleString()}</i>`;
}

// HYBRID: WS alerts NEVER fire for TESTING / WAITING. Only CONFIRMED / INVALIDATED / EXPIRED.
export function formatWsAlert(a) {
  const t = a.alertType || a.validatedStatus || a.status || 'ALERT';
  if (!t || t === 'NO ALERT') return null;
  const st = String(a.validatedStatus || a.status || '').toUpperCase();
  if (st === 'TESTING' || st === 'WAITING') return null;
  if ((a.validatedStatus === 'INVALIDATED' || a.status === 'INVALIDATED') && (a.score20 ?? 0) >= 12) return null;
  if (isContradictoryConfirmed(a)) return null;
  // STRUCTURAL GATE: never send a WS alert for a structurally failed setup
  if (a.structuralFailures?.length) return null;
  if ((a.probability ?? calcProbability(a)) < 50) return null;
  const sym = normalizeSymbol(a.symbol);
  const emoji = /BUY|BULLISH/.test(t) ? '🟢' : /SELL|BEARISH/.test(t) ? '🔴' : /INVALIDATED|EXPIRED/.test(t) ? '⛔' : /APPROACHING|TESTED/.test(t) ? '👁️' : '🔔';
  if (a.validatedStatus === 'EXPIRED' || a.status === 'EXPIRED') {
    const { lines, prob } = sharedLines(a);
    return `<b>${emoji} ${sym} — PRIOR EXPIRED — ${prob}% Probability</b>\n\n` +
      lines.join('\n') + `\n` +
      `<b>Reason:</b> ${pickReason(a)}\n\n` +
      `<i>SMC Intelligence • ${new Date().toLocaleString()}</i>`;
  }
  const { lines, prob } = sharedLines(a);
  let out = `<b>${emoji} ${sym} — ${t} — ${prob}% Probability</b>\n\n` +
    `<b>Status:</b> ${a.validatedStatus || a.status || '—'}</b>\n` +
    `<b>Zone:</b> ${a.activeZone?.name || a.activeZone?.type || '—'}\n` +
    lines.join('\n') + `\n` +
    `<b>Reason:</b> ${pickReason(a)}\n` +
    `\n<i>SMC Intelligence • ${new Date().toLocaleString()}</i>`;
  return out;
}

const _sentAlerts = new Set();
export function wsAlertKey(a) {
  return `${normalizeSymbol(a.symbol)}-${a.alertType || a.validatedStatus || ''}-${a.activeZone?.id || a.activeZone?.name || ''}-${a.validatedStatus || ''}`;
}
export async function sendWsAlert(a) {
  const st = String(a?.validatedStatus || a?.status || '').toUpperCase();
  if (st === 'TESTING' || st === 'WAITING' || !st) return false;
  const key = wsAlertKey(a);
  if (_sentAlerts.has(key)) return false;
  const msg = formatWsAlert(a);
  if (!msg) return false;
  const ok = await sendTelegram(msg);
  if (ok) {
    _sentAlerts.add(key);
    if (_sentAlerts.size > 200) _sentAlerts.delete([..._sentAlerts][0]);
  }
  return ok;
}

export function formatSignalAlert(signal, symbol) {
  const sym = normalizeSymbol(symbol || signal.symbol);
  const validated = signal.validatedStatus || signal.status;
  if (validated !== 'CONFIRMED') return null;
  // STRUCTURAL GATE: block any CONFIRMED that failed structure, even if gemini.js didn't downgrade it
  if (signal.structuralFailures?.length) return null;
  if ((signal.probability ?? calcProbability({ ...signal, symbol: sym })) < 50) return null;
  if (signal.entry == null || signal.sl == null || signal.tp1 == null) return null;
  if (isContradictoryConfirmed(signal)) return null;
  if (signal._staleConfirmed || signal._isReconfirm) {
    const live = signal.livePrice ?? signal.currentPrice ?? signal.price;
    const zone = buildEntryZone(signal);
    if (live && zone && (live < Number(zone.low) || live > Number(zone.high))) return null;
    if (live && signal.entry) {
      const distPct = Math.abs(Number(live) - Number(signal.entry)) / Number(live);
      if (distPct > (sym === 'XAUUSD' ? 0.003 : 0.005)) return null;
    }
  }
  const side = toSide(signal.side || signal.direction);
  const emoji = side === 'BUY' ? '🟢' : '🔴';
  const dirLabel = side || '—';
  const biasEmoji = signal.bias === 'Bullish' ? '📈' : signal.bias === 'Bearish' ? '📉' : '➡️';
  const entry = signal.entry, sl = signal.sl ?? signal.stopLoss, tp1 = signal.tp1 ?? signal.takeProfit, tp2 = signal.tp2;
  let rr = signal.rr;
  if (rr == null) {
    const risk = Math.abs(Number(entry) - Number(sl));
    const reward = Math.abs(Number(tp1) - Number(entry));
    if (risk > 0) rr = reward / risk;
  }
  if (!Number.isFinite(rr)) { try { rr = getSettings()?.minRR || 2.0; } catch { rr = 2.0; } }
  const { lines, prob } = sharedLines({ ...signal, symbol: sym, side, rr });
  const grade = gradeFromScore20(signal.score20 ?? signal.score?.total);
  const alertType = signal.alertType && signal.alertType !== 'NO ALERT' ? signal.alertType : 'BUY SIGNAL';
  const isReconfirm = signal._staleConfirmed || signal._isReconfirm ? ' • STILL VALID — retest held' : '';
  const reasonText = pickReason(signal);
  let out = `<b>${emoji} ${sym} — ${dirLabel} SIGNAL • ${alertType} — ${prob}% Probability${isReconfirm}</b>\n\n` +
    `<b>Status:</b> ✅ CONFIRMED — ENTER NOW • Grade ${grade}\n` +
    `<b>Bias:</b> ${biasEmoji} ${signal.bias || side}\n` +
    lines.join('\n') + `\n` +
    `<b>Reason:</b> ${reasonText}\n` +
    `\n<b>👉 ACTION: Place LIMIT at Entry. Do NOT market chase.</b>\n\n` +
    `<i>SMC Intelligence • ${new Date().toLocaleString()}</i>`;
  return out;
}

const _sentInvalidated = new Set();
export async function sendInvalidatedAlert(signal) {
  const sym = normalizeSymbol(signal.symbol);
  const key = `${sym}-INVALIDATED-${signal.entry || ''}`;
  if (_sentInvalidated.has(key)) return false;
  _sentInvalidated.add(key);
  const { lines, prob } = sharedLines({ ...signal, symbol: sym });
  const msg = `<b>⛔ ${sym} — TRADE INVALIDATED — ${prob}% Probability</b>\n\n` +
    `<b>Status:</b> INVALIDATED — DO NOT ENTER\n` +
    lines.join('\n') + `\n` +
    `<b>Reason:</b> ${pickReason(signal)}\n\n` +
    `<i>SMC Intelligence • ${new Date().toLocaleString()}</i>`;
  return sendTelegram(msg);
}

const _sentTrade = new Set();
export async function sendTradeAlert(signal) {
  const sym = normalizeSymbol(signal.symbol);
  const status = String(signal.validatedStatus || signal.status || '').toUpperCase();
  if (status === 'CONFIRMED') {
    const key = `CONFIRMED:${sym}:${signal.entry}`;
    if (_sentTrade.has(key)) return false;
    const msg = formatSignalAlert(signal, sym);
    if (!msg) return false;
    const ok = await sendTelegram(msg);
    if (ok) _sentTrade.add(key);
    return ok;
  }
  if (status === 'INVALIDATED' && signal._movedToInvalidated) {
    return sendInvalidatedAlert(signal);
  }
  return false;
}

export const formatAlert = formatSignalAlert;
export default { sendTelegram, formatSignalAlert, formatAlert, formatWsAlert, formatSiteAlert, sendWsAlert, wsAlertKey, sendTradeAlert, sendInvalidatedAlert, fmt, decimalsFor, calcProbability, buildEntryZone, normalizeSymbol, toSide, pickReason, gradeFromScore20, isContradictoryConfirmed };