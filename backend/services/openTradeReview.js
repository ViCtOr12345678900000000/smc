// Reviews OPEN Gemini trades: Gemini judges the thesis, code checks the hard facts (4H trend, price vs stop),
// and Telegram gets a message when the recommended action changes or every 1 hour 30 minutes.
import { reviewOpenTradeWithGemini } from './gemini.js';
import { evaluateThesis } from './thesisRules.js';

const WEAKEN_CONFIRM_REVIEWS = 2; // WEAKENED must be seen on two reviews in a row before a WARN
import { sendTelegram, escapeHtml, fmt } from './telegram.js';

export const REVIEW_INTERVAL_MS = 30 * 60 * 1000;   // at most one Gemini review per open trade per 30 min
export const HEARTBEAT_MS = (60 + 30) * 60 * 1000;   // re-send an unchanged action at most every 1 hour 30 minutes
const state = new Map();                            // trade id -> { lastReviewAt, lastAction, lastSentAt }

const sideOf = t => String(t.direction || t.side || '').toUpperCase().startsWith('S') ? 'SELL' : 'BUY';
const dirOf = v => { const s = String(v || '').toUpperCase(); return s.includes('BULL') ? 'BULLISH' : s.includes('BEAR') ? 'BEARISH' : 'NEUTRAL'; };

// Pure decision: code facts first, Gemini's thesis second.
export function decideAction({ trade, livePrice, htfBias, thesis, nearStop }) {
  const side = sideOf(trade);
  const htf = dirOf(htfBias);
  const against = !trade.counterTrend && ((side === 'BUY' && htf === 'BEARISH') || (side === 'SELL' && htf === 'BULLISH'));
  const risk = Math.abs(Number(trade.entry) - Number(trade.sl));
  const price = Number(livePrice);
  const nearStopFinal = nearStop ?? (risk > 0 && Number.isFinite(price) && Math.abs(price - Number(trade.sl)) <= 0.25 * risk);
  if (against || thesis === 'FAILED') return 'CLOSE_OR_REANALYSE';
  if (htf === 'NEUTRAL' || thesis === 'WEAKENED' || nearStopFinal) return 'WARN';
  return 'HOLD';
}

function codeFacts({ trade, livePrice, htfBias }) {
  const side = sideOf(trade);
  const htf = dirOf(htfBias);
  const facts = [];
  if (!trade.counterTrend && ((side === 'BUY' && htf === 'BEARISH') || (side === 'SELL' && htf === 'BULLISH'))) facts.push(`4H trend is ${htf} against this ${side}`);
  if (trade.counterTrend) facts.push('counter-trade: invalidated by a close beyond the 4H CHoCH level or the stop, not by the 4H trend');
  if (htf === 'NEUTRAL') facts.push('4H trend is neutral, not aligned with this trade');
  const risk = Math.abs(Number(trade.entry) - Number(trade.sl));
  if (risk > 0 && Number.isFinite(Number(livePrice)) && Math.abs(Number(livePrice) - Number(trade.sl)) <= 0.25 * risk) facts.push('price is within a quarter of the risk from the stop');
  return facts;
}

const ACTION_TEXT = {
  HOLD: '✅ HOLD: the original thesis still holds',
  WARN: '⚠️ WARN: the thesis is weakening, watch closely',
  CLOSE_OR_REANALYSE: '🔴 CLOSE OR RE-ANALYSE: the thesis has failed',
};

// Hard rules set the floor: a stop breach or 4H-against closes the trade whatever Gemini says.
// Otherwise Gemini's chart verdict sets the action, and it can make the action stricter, never looser, than the hard rules.
const SEVERITY = { HOLD: 0, WARN: 1, CLOSE_OR_REANALYSE: 2 };
const FROM_GEMINI = { HOLD: 'HOLD', WARN: 'WARN', CLOSE: 'CLOSE_OR_REANALYSE' };
export function combineVerdict(ruleAction, geminiVerdict) {
  const fromGemini = FROM_GEMINI[String(geminiVerdict || '').toUpperCase()];
  if (!fromGemini) return ruleAction;
  if (ruleAction === 'CLOSE_OR_REANALYSE') return ruleAction;
  return SEVERITY[fromGemini] >= SEVERITY[ruleAction] ? fromGemini : ruleAction;
}

export function formatReviewMessage({ trade, action, review, facts, livePrice, priceSource = null, openedAt, reviewError = null, manual = false, thesis = null }) {
  const sym = escapeHtml(trade.symbol);
  const lines = [
    `<b>${manual ? '🔎 MANUAL CHECK' : '📌 OPEN TRADE CHECK'} — ${sym} ${sideOf(trade)}</b>`,
    `Entry ${escapeHtml(fmt(trade.symbol, trade.entry))} · SL ${escapeHtml(fmt(trade.symbol, trade.sl))} · TP1 ${escapeHtml(fmt(trade.symbol, trade.tp1))}`,
    `Live ${escapeHtml(fmt(trade.symbol, livePrice))}${priceSource ? ` (${escapeHtml(priceSource)})` : ''}${openedAt ? ` · open since ${escapeHtml(new Date(openedAt).toUTCString())}` : ''}`,
    '',
    `<b>${ACTION_TEXT[action]}</b>`,
  ];
  lines.push(`Rule check: ${escapeHtml(thesis || 'UNKNOWN')}`);
  if (!review) lines.push(`Gemini explanation unavailable this run${reviewError ? ` (${String(reviewError).slice(0, 140)})` : ''}; verdict is from code rules only.`);
  const holding = review?.holding || [];
  const caveats = review?.caveats || [];
  const failing = [...facts, ...(review?.failing || [])];
  if (review?.headline) lines.splice(lines.indexOf(`<b>${ACTION_TEXT[action]}</b>`), 1, `<b>${escapeHtml(review.headline)}</b>`);
  const holdTitle = action === 'HOLD' ? "Why it's still valid" : action === 'WARN' ? "What's weakening" : "Why it's failing";
  if (holding.length) lines.push('', `<b>${holdTitle}</b>`, ...holding.map(h => `• ${escapeHtml(h)}`));
  if (caveats.length) lines.push('', "<b>What keeps it from being A+</b>", ...caveats.map(c => `• ${escapeHtml(c)}`));
  if (failing.length && action !== 'HOLD') lines.push('', '<b>Rule and review reasons</b>', ...failing.map(f => `• ${escapeHtml(f)}`));
  if (review?.invalidation) lines.push('', `<b>Invalidation:</b> ${escapeHtml(review.invalidation)}`);
  if (review?.management) lines.push('', `<b>Management:</b> ${escapeHtml(review.management)}`);
  if (review?.chartRead) lines.push('', `<b>Chart read:</b> ${escapeHtml(review.chartRead)}`);
  return lines.join('\n');
}

// Called when a new confirmed setup is held back because this instrument already has an open trade.
// The open trade keeps being tracked; this only tells the owner that the new setup was not sent.
// Repeats use the same HEARTBEAT_MS interval.
const suppressedAt = new Map();                     // trade id -> last warning time
export async function notifySuppressedSetup(trade, candidate = {}, deps = {}) {
  const send = deps.send || (msg => sendTelegram(msg));
  const now = deps.now ?? Date.now();
  const last = suppressedAt.get(trade.id);
  if (last !== undefined && now - last < HEARTBEAT_MS) return { sent: false };
  const sym = escapeHtml(trade.symbol);
  const side = escapeHtml(String(candidate.side || '').toUpperCase() || sideOf(candidate));
  const lines = [
    `<b>⏸ NEW SETUP NOT SENT — ${sym}</b>`,
    `${sym} already has an open ${sideOf(trade)} trade, so a new ${side} confirmation was held back.`,
    `Open trade: entry ${escapeHtml(fmt(trade.symbol, trade.entry))} · SL ${escapeHtml(fmt(trade.symbol, trade.sl))} · TP1 ${escapeHtml(fmt(trade.symbol, trade.tp1))}`,
    `Held back: entry ${escapeHtml(fmt(trade.symbol, candidate.entry))} · SL ${escapeHtml(fmt(trade.symbol, candidate.sl))} · TP1 ${escapeHtml(fmt(trade.symbol, candidate.tp1))}`,
    'The open trade is still being tracked and reviewed.',
  ];
  await send(lines.join('\n'));
  suppressedAt.set(trade.id, now);
  return { sent: true };
}

// Main entry. Deps are injectable for tests.
// Verdict: fixed code rules (thesisRules.js). WEAKENED needs two reviews in a row. Gemini only explains.
export async function reviewTrackedSetup(trade, ctx = {}, deps = {}) {
  const review = deps.review || reviewOpenTradeWithGemini;
  const send = deps.send || (msg => sendTelegram(msg));
  const now = deps.now ?? Date.now();
  const force = deps.force === true; // manual check: bypass the throttle and always send
  const s = state.get(trade.id) || { lastReviewAt: -Infinity, lastAction: null, lastSentAt: 0, weakStreak: 0 };
  if (!force && now - s.lastReviewAt < REVIEW_INTERVAL_MS) return { skipped: true, action: s.lastAction };

  const rule = evaluateThesis({ trade, candles: ctx.entryCandles, htfBias: ctx.htfBias });
  const weakStreak = rule.rule === 'WEAKENED' ? (s.weakStreak || 0) + 1 : 0;
  const thesis = rule.rule === 'FAILED' ? 'FAILED'
    : rule.rule === 'WEAKENED' && weakStreak >= WEAKEN_CONFIRM_REVIEWS ? 'WEAKENED'
    : rule.rule === 'UNKNOWN' ? 'UNKNOWN'
    : 'STILL_VALID';

  let explanation = null;
  let reviewError = null;
  try { explanation = await review(trade, { ...ctx, rule }); }
  catch (e) { reviewError = e.message; console.warn(`[OPEN TRADE REVIEW] ${trade.symbol} ${trade.id}: Gemini explanation failed (${e.message}); verdict from code rules`); }

  const ruleAction = decideAction({ trade, livePrice: ctx.livePrice, htfBias: ctx.htfBias, thesis, nearStop: rule.nearStop });
  const action = combineVerdict(ruleAction, explanation?.verdict);
  const facts = [...codeFacts({ trade, livePrice: ctx.livePrice, htfBias: ctx.htfBias }), ...rule.reasons];
  const changed = action !== s.lastAction;
  const heartbeatDue = now - s.lastSentAt >= HEARTBEAT_MS;
  let sent = false;
  if (force || changed || heartbeatDue || s.lastAction === null) {
    await send(formatReviewMessage({ trade, action, review: explanation, facts, livePrice: ctx.livePrice, priceSource: ctx.priceSource ?? null, openedAt: trade.createdAt, reviewError, manual: force, thesis }));
    sent = true;
  }
  state.set(trade.id, { lastReviewAt: now, lastAction: action, lastSentAt: sent ? now : s.lastSentAt, weakStreak });
  console.log(`[OPEN TRADE REVIEW] ${trade.symbol} ${trade.id}: ${action} (rule ${rule.rule}${sent ? ', sent to Telegram' : ''})`);
  return { action, sent, thesis, rule: rule.rule, reasons: rule.reasons };
}
