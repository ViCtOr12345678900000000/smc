import axios from 'axios';
import { getSettings } from './settings.js';

// Telegram delivery remains enabled. Status-specific settings control which alerts are sent.
export const TELEGRAM_TRADE_ALERTS_ENABLED = true;

// UPGRADED v4.4: was sync getSettings() on an async function — saved Telegram token in settings.json was ignored,
// only .env token ever worked. Now async, settings.json wins, .env is fallback.
async function getCreds(overrideToken, overrideChatId, overrideChannelId) {
  let token = overrideToken, chatId = overrideChatId, channelId = overrideChannelId;
  if (!token || !chatId || !channelId) {
    try {
      const s = await getSettings();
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
  // UPGRADED: AUDUSD was missing -> defaulted to 2 decimals (0.65). Forex majors are 5.
  EURUSD: 5, GBPUSD: 5, AUDUSD: 5, USDJPY: 3,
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

// ===== v4.3: ORDER TYPE — computed from numbers, never trusted from Gemini =====
// BUY + entry > live = BUY STOP (breakout)
// BUY + entry < live = BUY LIMIT (pullback)
// SELL + entry < live = SELL STOP (breakdown)
// SELL + entry > live = SELL LIMIT (pullback)
// within 0.05% = MARKET
export function getOrderType(side, entry, live) {
  if (!Number.isFinite(Number(entry)) || !Number.isFinite(Number(live))) return 'MARKET';
  const diffPct = (Number(entry) - Number(live)) / Number(live);
  if (Math.abs(diffPct) < 0.0005) return 'MARKET';
  const s = toSide(side);
  if (s === 'BUY' && Number(entry) > Number(live)) return 'BUY STOP';
  if (s === 'BUY' && Number(entry) < Number(live)) return 'BUY LIMIT';
  if (s === 'SELL' && Number(entry) < Number(live)) return 'SELL STOP';
  if (s === 'SELL' && Number(entry) > Number(live)) return 'SELL LIMIT';
  return 'MARKET';
}
export function maxEntryDistFor(orderType, symbol) {
  const isCrypto = normalizeSymbol(symbol) === 'BTCUSD' || normalizeSymbol(symbol) === 'ETHUSD';
  if (orderType === 'BUY STOP' || orderType === 'SELL STOP') return isCrypto ? 0.03 : 0.015;
  if (orderType === 'BUY LIMIT' || orderType === 'SELL LIMIT') return isCrypto ? 0.015 : 0.008;
  return isCrypto ? 0.01 : 0.005;
}
export function hardMaxEntryDistFor(symbol) {
  const isCrypto = normalizeSymbol(symbol) === 'BTCUSD' || normalizeSymbol(symbol) === 'ETHUSD';
  return isCrypto ? 0.05 : 0.02;
}

export function pickReason(obj) {
  return obj?.aiExplanation || obj?.alertReason || obj?.reasoningFor || obj?.reason || '—';
}
// UPGRADED: was 15+ -> A+, 12+ -> A. Now matches SMC Engine / Gemini / settings: 18+=A+, 15+=A, 12+=B, 8+=C? No — 12+=B, else C.
export function gradeFromScore100(score100) {
  const s = Number(score100 ?? 0);
  if (s >= 90) return 'A+';
  if (s >= 75) return 'A';
  if (s >= 60) return 'B';
  if (s >= 40) return 'C';
  return 'D';
}
// Backward-compatible export name; input is canonical /100, not /20.
export const gradeFromScore20 = gradeFromScore100;
export function isContradictoryConfirmed(obj) {
  const status = String(obj?.validatedStatus || obj?.status || '').toUpperCase();
  if (status !== 'CONFIRMED') return false;
  const r = String(pickReason(obj));
  return /has not reached|not reached|not in zone|outside.*zone|waiting for.*zone|has not.*zone/i.test(r);
}
export function isPendingStatus(obj) {
  const st = String(obj?.validatedStatus || obj?.status || '').toUpperCase();
  return st.startsWith('PENDING_') || !!obj?.isPending;
}
export function isHalfSignal(obj) {
  if (!obj) return true;
  if (obj.isGeminiPending || obj.geminiError) return true;
  const st = String(obj?.validatedStatus || obj?.status || '').toUpperCase();
  if (st !== 'CONFIRMED') return false;
  return obj.entry == null || obj.sl == null || obj.tp1 == null || !Number.isFinite(Number(obj.entry)) || !Number.isFinite(Number(obj.sl)) || !Number.isFinite(Number(obj.tp1));
}
export function escapeHtml(s) {
  return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}
function makeTtlSet(ttlMs = 4 * 60 * 60 * 1000) {
  const m = new Map();
  return {
    has(k) { const t = m.get(k); if (!t) return false; if (Date.now() - t > ttlMs) { m.delete(k); return false; } return true; },
    add(k) { m.set(k, Date.now()); if (m.size > 500) m.delete(m.keys().next().value); },
  };
}

export async function sendTelegram(message, overrideToken, overrideChatId, overrideChannelId) {
  if (!message) return false;
  const { token, chatId, channelId } = await getCreds(overrideToken, overrideChatId, overrideChannelId);
  if (!token || (!chatId && !channelId)) { console.log('[Telegram] Skipped - no token/chat_id in Settings or .env'); return false; }
  const targets = getTargets(chatId, channelId);
  let anyOk = false;
  for (const id of targets) {
    let ok = false;
    for (let attempt = 0; attempt < 2 && !ok; attempt++) {
      try {
        await axios.post(`https://api.telegram.org/bot${token}/sendMessage`, {
          chat_id: id, text: message, parse_mode: 'HTML',
        }, { timeout: 15000 });
        console.log(`[Telegram] Sent ✅ to ${id}`);
        ok = true; anyOk = true;
      } catch (e) {
        const status = e.response?.status;
        const desc = e.response?.data?.description || e.message;
        console.log(`[Telegram] Failed for ${id} (attempt ${attempt + 1}):`, desc);
        if ((status === 429 || (status >= 500 && status < 600)) && attempt === 0) {
          const retryAfter = Number(e.response?.data?.parameters?.retry_after || 2);
          await new Promise(r => setTimeout(r, Math.min(retryAfter, 5) * 1000));
          continue;
        }
        break;
      }
    }
  }
  return anyOk;
}

// Statistical win probability is unavailable until a model is calibrated on resolved trades.
export function calcProbability(_r) { return null; }

export function buildEntryZone(r) {
  if (r.entryZone?.low && r.entryZone?.high) return r.entryZone;
  const z = r.activeZone;
  if (z?.low && z?.high) return { low: Number(z.low), high: Number(z.high), mid: Number(r.entry ?? z.midpoint ?? (Number(z.low) + Number(z.high)) / 2) };
  return null;
}

function sharedLines(a) {
  const sym = normalizeSymbol(a.symbol);
  const side = toSide(a.side || a.direction);
  const live = a.livePrice ?? a.currentPrice ?? a.price;
  const prob = null; // persisted legacy percentages are uncalibrated and intentionally not displayed
  const zone = buildEntryZone({ ...a, symbol: sym });
  const distPct = a.distanceFromEntryPct ?? (a.entry && live ? (Math.abs(Number(live) - Number(a.entry)) / Number(live) * 100) : null);
  const gap = a.priceGap ?? (a.brokerPrice && live ? Math.abs(Number(a.brokerPrice) - Number(live)) : null);
  const orderType = a.orderType || getOrderType(side, a.entry, live);
  const lines = [];
  lines.push('<b>Probability:</b> Not statistically calibrated');
  lines.push(`<b>Dir:</b> ${side || '—'}`);
  lines.push(`<b>Order:</b> ${orderType}`);
  const hybridTotal = a.hybridDecision?.scoring?.finalHybrid?.total ?? a.hybridSetupScore;
  lines.push(`<b>Hybrid Setup Score:</b> ${hybridTotal == null ? 'UNRATED' : `${hybridTotal}/100`}`);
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
  return { lines, prob, side, live, zone, distPct, gap, orderType };
}

export function buildTelegramMessage(signal, kind = 'signal') {
  if (!signal?.symbol) return null;
  if (isPendingStatus(signal)) return null;
  if (isHalfSignal(signal)) return null;
  if (isContradictoryConfirmed(signal)) return null;
  if (signal.structuralFailures?.length) return null;
  if (kind === 'signal' && signal._staleConfirmed) {
    const live = signal.livePrice ?? signal.currentPrice ?? signal.price;
    const zone = buildEntryZone(signal);
    if (live && zone && (live < Number(zone.low) || live > Number(zone.high))) return null;
    if (live && signal.entry) {
      const distPct = Math.abs(Number(live) - Number(signal.entry)) / Number(live);
      const orderType = signal.orderType || getOrderType(signal.side || signal.direction, signal.entry, live);
      if (distPct > maxEntryDistFor(orderType, signal.symbol)) return null;
    }
  }
  // Final publication gate is the unified deterministic validation, never an
  // uncalibrated probability percentage. Manual execution remains user-owned.
  if (signal.system === 'HYBRID' || signal.signalOrigin === 'HYBRID') {
    if (signal.hybridDecision?.technicalValidation?.passed !== true) return false;
    if (!signal.hybridDecision?.scoring?.selectedZoneId) return false;
  }
  return formatSignalAlert(signal, signal.symbol);
}

export function formatSiteAlert(a) {
  const t = a.alertType || a.validatedStatus || a.status || 'ALERT';
  if (!t || t === 'NO ALERT') return null;
  if (isPendingStatus(a)) return null;
  if (isContradictoryConfirmed(a)) return null;
  const sym = normalizeSymbol(a.symbol);
  const st = String(a.validatedStatus || a.status || '').toUpperCase();
  const emoji = /BUY|BULLISH/.test(t) ? '🟢' : /SELL|BEARISH/.test(t) ? '🔴' : /INVALIDATED|EXPIRED/.test(t) ? '⛔' : /TESTING/.test(st) ? '👀' : /APPROACHING|TESTED/.test(t) ? '👁️' : '🔔';
  const { lines } = sharedLines(a);
  return `<b>${emoji} ${sym} — ${t}</b>\n\n` +
    `<b>Status:</b> ${a.validatedStatus || a.status || '—'}</b>\n` +
    `<b>Zone:</b> ${escapeHtml(a.activeZone?.name || a.activeZone?.type || '—')}\n` +
    lines.join('\n') + `\n` +
    `<b>Reason:</b> ${escapeHtml(pickReason(a))}\n` +
    `${a.structuralFailures?.length ? `\n<b>Structural:</b> ${escapeHtml(a.structuralFailures.join(' | '))}\n` : ''}` +
    `\n<i>SMC Intelligence • ${new Date().toLocaleString()}</i>`;
}

export function formatWsAlert(a) {
  const t = a.alertType || a.validatedStatus || a.status || 'ALERT';
  if (!t || t === 'NO ALERT') return null;
  const st = String(a.validatedStatus || a.status || '').toUpperCase();
  if (st === 'TESTING' || st === 'WAITING' || isPendingStatus(a)) return null;
  if ((a.validatedStatus === 'INVALIDATED' || a.status === 'INVALIDATED') && (a.score100 ?? 0) >= 60) return null;
  if (isContradictoryConfirmed(a)) return null;
  if (a.structuralFailures?.length) return null;
  // Uncalibrated probability is never used as a publication gate.
  const sym = normalizeSymbol(a.symbol);
  const emoji = /BUY|BULLISH/.test(t) ? '🟢' : /SELL|BEARISH/.test(t) ? '🔴' : /INVALIDATED|EXPIRED/.test(t) ? '⛔' : /APPROACHING|TESTED/.test(t) ? '👁️' : '🔔';
  if (a.validatedStatus === 'EXPIRED' || a.status === 'EXPIRED') {
    const { lines } = sharedLines(a);
    return `<b>${emoji} ${sym} — PRIOR EXPIRED</b>\n\n` +
      lines.join('\n') + `\n` +
      `<b>Reason:</b> ${escapeHtml(pickReason(a))}\n\n` +
      `<i>SMC Intelligence • ${new Date().toLocaleString()}</i>`;
  }
  const { lines } = sharedLines(a);
  let out = `<b>${emoji} ${sym} — ${t}</b>\n\n` +
    `<b>Status:</b> ${a.validatedStatus || a.status || '—'}</b>\n` +
    `<b>Zone:</b> ${escapeHtml(a.activeZone?.name || a.activeZone?.type || '—')}\n` +
    lines.join('\n') + `\n` +
    `<b>Reason:</b> ${escapeHtml(pickReason(a))}\n` +
    `\n<i>SMC Intelligence • ${new Date().toLocaleString()}</i>`;
  return out;
}

const _sentAlerts = makeTtlSet();
export function wsAlertKey(a) {
  return `${normalizeSymbol(a.symbol)}-${a.alertType || a.validatedStatus || ''}-${a.activeZone?.id || a.activeZone?.name || ''}-${a.validatedStatus || ''}`;
}
export async function sendWsAlert(a) {
  const st = String(a?.validatedStatus || a?.status || '').toUpperCase();
  if (st === 'TESTING' || st === 'WAITING' || !st || isPendingStatus(a)) return false;
  const key = wsAlertKey(a);
  if (_sentAlerts.has(key)) return false;
  const msg = formatWsAlert(a);
  if (!msg) return false;
  const ok = await sendTelegram(msg);
  if (ok) _sentAlerts.add(key);
  return ok;
}

export function formatSignalAlert(signal, symbol) {
  const sym = normalizeSymbol(symbol || signal.symbol);
  const validated = signal.validatedStatus || signal.status;
  if (validated !== 'CONFIRMED') return null;
  if (signal.structuralFailures?.length) return null;
  if (signal.system === 'HYBRID' || signal.signalOrigin === 'HYBRID') {
    if (signal.hybridDecision?.technicalValidation?.passed !== true || !signal.hybridDecision?.scoring?.selectedZoneId) return null;
  }
  if (signal.entry == null || signal.sl == null || signal.tp1 == null) return null;
  if (isContradictoryConfirmed(signal)) return null;
  const liveForOrder = signal.livePrice ?? signal.currentPrice ?? signal.price;
  const sideEarly = toSide(signal.side || signal.direction);
  const orderType = signal.orderType || getOrderType(sideEarly, signal.entry, liveForOrder);
  if (signal._staleConfirmed || signal._isReconfirm) {
    const live = liveForOrder;
    const zone = buildEntryZone(signal);
    if (live && zone && (live < Number(zone.low) || live > Number(zone.high))) return null;
    if (live && signal.entry) {
      const distPct = Math.abs(Number(live) - Number(signal.entry)) / Number(live);
      if (distPct > maxEntryDistFor(orderType, sym)) return null;
    }
  }
  const side = sideEarly;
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
  // UPGRADED: was getSettings()?.minRR — sync call on async fn, always fell back to 2.0. Now just use 2.0 directly (settings minRR is enforced in SMC Engine/Gemini, not here).
  if (!Number.isFinite(rr)) rr = 2.0;
  const { lines } = sharedLines({ ...signal, symbol: sym, side, rr, orderType });
  const grade = signal.hybridDecision?.scoring?.finalHybrid?.grade || (signal.hybridSetupScore == null ? 'UNRATED' : Number(signal.hybridSetupScore) >= 85 ? 'A' : Number(signal.hybridSetupScore) >= 75 ? 'B' : Number(signal.hybridSetupScore) >= 65 ? 'C' : 'D');
  const alertType = signal.alertType && signal.alertType !== 'NO ALERT' ? signal.alertType : 'BUY SIGNAL';
  const isReconfirm = signal._staleConfirmed || signal._isReconfirm ? ' • STILL VALID — retest held' : '';
  const reasonText = escapeHtml(pickReason(signal));
  const actionLine = orderType.includes('STOP')
    ? `Place ${orderType} at Entry — wait for breakout to entry, do NOT enter early`
    : orderType.includes('LIMIT')
    ? `Place ${orderType} at Entry — wait for pullback to entry, do NOT enter early`
    : `Price at entry — enter now`;
  const originLabel = 'HYBRID SMC INTELLIGENCE';
  const hybrid = signal.hybridDecision || {};
  const scoring = hybrid.scoring || {};
  const zoneQuality = scoring.engineZoneQuality?.total;
  const paQuality = scoring.geminiConfirmation?.total;
  const finalQuality = scoring.finalHybrid?.total;
  const selectedZone = (hybrid.engine?.zones || []).find(z => String(z.id) === String(scoring.selectedZoneId))
    || signal.entryZone || signal.activeZone;
  const scoreLines = [
    `<b>Engine Zone Quality:</b> ${zoneQuality == null ? 'UNRATED' : `${zoneQuality}/100`}`,
    `<b>Gemini Price-Action Confirmation:</b> ${paQuality == null ? 'UNRATED' : `${paQuality}/100`}`,
    `<b>Final Hybrid Setup Score:</b> ${finalQuality == null ? 'UNRATED' : `${finalQuality}/100`}`,
  ];
  const zoneLines = selectedZone ? [
    `<b>Engine Location:</b> ${escapeHtml(selectedZone.type || selectedZone.name || 'Mapped location')} · ${fmt(sym, selectedZone.low)}–${fmt(sym, selectedZone.high)} (${escapeHtml(selectedZone.timeframe || selectedZone.tf || '4H')})`,
    `<b>Zone ID:</b> ${escapeHtml(selectedZone.id || scoring.selectedZoneId || '—')}`,
  ] : [];
  const paReason = signal.priceAction?.summary || signal.confirmation?.summary || signal.aiExplanation || reasonText;
  let out = `<b>${emoji} ${sym} — ${originLabel} • ${dirLabel} • ${escapeHtml(alertType)}${isReconfirm}</b>\n\n` +
    `<b>Status:</b> ✅ CONFIRMED — MANUAL REVIEW REQUIRED • Grade ${grade}\n` +
    `<b>Bias:</b> ${biasEmoji} ${escapeHtml(signal.bias || side)}\n` +
    scoreLines.join('\n') + `\n` + zoneLines.join('\n') + `\n` +
    `<b>Gemini Price-Action Analysis:</b> ${escapeHtml(paReason)}\n` +
    lines.join('\n') + `\n` +
    `<b>Validation:</b> PASSED — ${escapeHtml((hybrid.technicalValidation?.issues || []).join('; ') || 'Engine location, direction and trade geometry validated')}\n` +
    `<b>Reason:</b> ${reasonText}\n` +
    `\n<b>👉 ACTION: ${actionLine}</b>\n` +
    `<i>Price reaching the entry level does not confirm a fill. Execute manually in your own account; no order has been placed by this system.</i>\n\n` +
    `<i>SMC Intelligence • ${new Date().toLocaleString()}</i>`;
  return out;
}

const _sentInvalidated = makeTtlSet();
export async function sendInvalidatedAlert(signal) {
  const sym = normalizeSymbol(signal.symbol);
  const key = `${sym}-INVALIDATED-${signal.entry || ''}`;
  if (_sentInvalidated.has(key)) return false;
  const { lines } = sharedLines({ ...signal, symbol: sym });
  const msg = `<b>⛔ ${sym} — TRADE INVALIDATED</b>\n\n` +
    `<b>Status:</b> INVALIDATED — DO NOT ENTER\n` +
    lines.join('\n') + `\n` +
    `<b>Reason:</b> ${escapeHtml(pickReason(signal))}\n\n` +
    `<i>SMC Intelligence • ${new Date().toLocaleString()}</i>`;
  const ok = await sendTelegram(msg);
  if (ok) _sentInvalidated.add(key);
  return ok;
}

const _sentTrade = makeTtlSet();
export async function sendTradeAlert(signal) {
  if (!TELEGRAM_TRADE_ALERTS_ENABLED) {
    console.log(`[Telegram] Trade-alert delivery disabled; ${signal?.symbol || 'unknown'} ${signal?.validatedStatus || signal?.status || 'UNKNOWN'} remains available in the system`);
    return false;
  }
  const sym = normalizeSymbol(signal.symbol);
  const status = String(signal.validatedStatus || signal.status || '').toUpperCase();
  if (status === 'CONFIRMED') {
    const key = `CONFIRMED:${signal.signalOrigin || 'GEMINI'}:${sym}:${signal.entry}`;
    if (_sentTrade.has(key)) return false;
    const msg = buildTelegramMessage(signal, 'signal');
    if (!msg) return false;
    const ok = await sendTelegram(msg);
    if (ok) _sentTrade.add(key);
    return ok;
  }
  if (status.startsWith('PENDING_') || signal.isPending) {
    const key = `PENDING:${signal.signalOrigin || signal.system || 'SYSTEM'}:${sym}:${signal.entry ?? ''}:${signal.sl ?? ''}`;
    if (_sentTrade.has(key)) return false;
    const { lines } = sharedLines({ ...signal, symbol: sym });
    const msg = `<b>⏳ ${sym} — SETUP PENDING</b>\n\n` +
      `<b>Status:</b> PENDING\n` + lines.join('\n') + `\n` +
      `<b>Reason:</b> ${escapeHtml(pickReason(signal))}\n\n` +
      `<i>SMC Intelligence • ${new Date().toLocaleString()}</i>`;
    const ok = await sendTelegram(msg);
    if (ok) _sentTrade.add(key);
    return ok;
  }
  if (status === 'TESTING' || status === 'INVALIDATED' || status === 'EXPIRED') {
    const key = `${status}:${signal.signalOrigin || signal.system || 'SYSTEM'}:${sym}:${signal.entry ?? ''}:${signal.sl ?? ''}`;
    if (_sentTrade.has(key)) return false;
    const isInvalid = status === 'INVALIDATED' || status === 'EXPIRED';
    const emoji = isInvalid ? '⛔' : '👀';
    const title = status === 'EXPIRED' ? 'SETUP EXPIRED — STRUCTURE / CONDITIONS CHANGED' : isInvalid ? 'SETUP INVALIDATED — DO NOT ENTER' : 'SETUP UNDER TEST — WAIT FOR CONFIRMATION';
    const { lines } = sharedLines({ ...signal, symbol: sym });
    const msg = `<b>${emoji} ${sym} — ${title}</b>\n\n` +
      `<b>Status:</b> ${status}\n` +
      lines.join('\n') + `\n` +
      `<b>Reason:</b> ${escapeHtml(pickReason(signal))}\n` +
      `${signal.hybridDecision?.scoring?.selectedZoneId ? `<b>Engine zone ID:</b> ${escapeHtml(signal.hybridDecision.scoring.selectedZoneId)}\n` : ''}` +
      `${signal.hybridDecision?.scoring?.finalHybrid?.total != null ? `<b>Final Hybrid Score:</b> ${signal.hybridDecision.scoring.finalHybrid.total}/100\n` : ''}` +
      `<i>Structure/condition update only. No broker position is closed or modified by this system.\n` +
      `SMC Intelligence • ${new Date().toLocaleString()}</i>`;
    const ok = await sendTelegram(msg);
    if (ok) _sentTrade.add(key);
    return ok;
  }
  return false;
}

export const formatAlert = formatSignalAlert;
export default { sendTelegram, formatSignalAlert, formatAlert, formatWsAlert, formatSiteAlert, sendWsAlert, wsAlertKey, sendTradeAlert, sendInvalidatedAlert, buildTelegramMessage, isPendingStatus, isHalfSignal, escapeHtml, fmt, decimalsFor, calcProbability, buildEntryZone, normalizeSymbol, toSide, pickReason, gradeFromScore20, isContradictoryConfirmed, getOrderType, maxEntryDistFor, hardMaxEntryDistFor };
