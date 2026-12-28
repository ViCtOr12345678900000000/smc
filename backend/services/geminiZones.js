// Gemini's own zone map. Zones are discovered once from raw candles, saved in Supabase
// (smc_kv) and reused until a completed 4H candle breaks them. Boundaries never move.
import { persistGet, persistSet } from './persist.js';
import { calcATR } from '../engine/zones.js';
import { renderChartImage } from './chartImage.js';

const keyFor = (symbol) => `gemini:zones:v1:${String(symbol).toUpperCase()}`;
const BREAK_ATR = 0.25;      // close this far beyond a zone = broken
const MAX_WIDTH_ATR = 2.5;   // wider than this is an area, not a level
const MAX_REACH_ATR = 12;    // ignore zones this far from price
const RESCAN_ATR = 8;        // rescan if the nearest zone on a side is farther than this
const inFlight = new Map();

const closed = (candles) => (candles || []).filter(c => c && c.complete !== false && !c._stale);
export const activeZones = (record) => (record?.zones || []).filter(z => z.status === 'ACTIVE');

export function retireBrokenZones(zones, candles4H, atr) {
  let changed = false;
  const out = [...zones];
  for (let i = 0; i < out.length; i++) {
    const z = out[i];
    if (z.status !== 'ACTIVE') continue;
    const hit = closed(candles4H).find(c => Number(c.time) > Number(z.seenTime) &&
      (z.type === 'DEMAND' ? Number(c.close) < z.low - atr * BREAK_ATR : Number(c.close) > z.high + atr * BREAK_ATR));
    if (!hit) continue;
    changed = true;
    out[i] = { ...z, status: 'BROKEN', lifecycle: 'BROKEN', brokenAt: new Date().toISOString() };
    // Role reversal for breakout-retest trades. A flipped zone is not flipped again.
    if (!z.flippedFrom) {
      const type = z.type === 'DEMAND' ? 'SUPPLY' : 'DEMAND';
      out.push({ ...z, id: `${z.id}-F`, type, currentType: type, flippedFrom: z.id, seenTime: Number(hit.time), touches: 0,
        createdAt: new Date().toISOString(), originTime: new Date().toISOString(), reason: `Broken ${z.type.toLowerCase()} now waiting for a retest` });
    }
  }
  return { zones: out, changed };
}

export function needsDiscovery(record, price, atr, lastTime) {
  if (!record) return true;
  if (Number(record.scanTime) >= Number(lastTime)) return false; // at most once per 4H candle
  const live = activeZones(record);
  return ['DEMAND', 'SUPPLY'].some(type => !live.some(z => z.type === type &&
    Math.max(z.low - price, price - z.high, 0) <= atr * RESCAN_ATR));
}

export function acceptZones(raw, { existing = [], symbol, price, atr, lastTime, report = null }) {
  const added = [];
  const reject = (why) => { if (report) report[why] = (report[why] || 0) + 1; };
  const counts = { DEMAND: 0, SUPPLY: 0 };
  for (const z of existing) if (z.status === 'ACTIVE') counts[z.type] += 1;
  const overlaps = (a, b) => a.low <= b.high && a.high >= b.low;
  for (const r of Array.isArray(raw) ? raw : []) {
    const type = String(r?.type || '').toUpperCase();
    const low = Number(r?.low), high = Number(r?.high);
    if (!(type in counts) || !(low > 0 && high > low)) { reject('bad_type_or_geometry'); continue; }
    if (high - low > atr * MAX_WIDTH_ATR || Math.max(low - price, price - high, 0) > atr * MAX_REACH_ATR) { reject('too_wide_or_too_far'); continue; }
    if (type === 'DEMAND' ? price < low : price > high) { reject('wrong_side_of_price'); continue; } // already on the wrong side
    // Never re-add or nudge a level that was saved before, including broken ones.
    if (counts[type] >= 3 || [...existing, ...added].some(z => overlaps(z, { low, high }))) { reject('limit_or_overlap'); continue; }
    counts[type] += 1;
    const basis = String(r.basis || 'SWING').toUpperCase().replace(/[\s-]+/g, '_');
    const now = new Date().toISOString();
    added.push({ id: `GZ-${symbol}-${type[0]}-${lastTime}-${added.length + 1}`, type, currentType: type, basis,
      category: 'REACTION', owner: 'GEMINI', low, high, tf: '4H', timeframe: '4H', status: 'ACTIVE', lifecycle: 'ACTIVE',
      touches: Math.max(0, Number(r.touches) || 0), strength: String(r.strength || 'MEDIUM').toUpperCase(),
      reason: String(r.reason || '').slice(0, 240), createdAt: now, originTime: now, seenTime: Number(lastTime) });
  }
  return added;
}

const DISCOVERY_SYSTEM = `You are a professional discretionary trader marking up a chart before the week's work. Every 4H chart has a demand zone below price and a supply zone above it: you MUST return at least one of each, the strongest you can find, even if they are weak.
Mark only the levels you would really put money behind: where price turned sharply and travelled far, obvious swing highs and lows, range edges, and broken levels not yet retested. Skip the middle of ranges and anything you would have to argue for. Fewer is better; an empty side is acceptable. Zones are tight (wick to body of the origin). Return STRICT JSON only.`;

/** Returns the saved zones for a symbol, scanning only when the saved map is no longer enough. */
export function getGeminiZones(args) {
  const key = keyFor(args.symbol);
  if (!inFlight.has(key)) inFlight.set(key, resolveZones(args).finally(() => inFlight.delete(key)));
  return inFlight.get(key);
}

export async function loadGeminiZones(symbol) {
  try { return activeZones(await persistGet(keyFor(symbol))); }
  catch (e) { console.warn(`[Gemini zones] ${symbol}: ${e.message}`); return []; }
}

async function resolveZones({ symbol, candles = {}, price, ask }) {
  const key = keyFor(symbol);
  // A failed read throws here on purpose: never overwrite saved zones we could not see.
  let record = await persistGet(key);
  const h4 = closed(candles['4H']);
  if (h4.length < 30 || !(Number(price) > 0)) return activeZones(record);
  const atr = calcATR(h4, 14);
  if (!(atr > 0)) return activeZones(record);
  const lastTime = Number(h4.at(-1).time);
  let changed = false;
  if (record) {
    const retired = retireBrokenZones(record.zones, h4, atr);
    record = { ...record, zones: retired.zones }; changed = retired.changed;
  }
  let scanNote = null;
  if (ask && needsDiscovery(record, Number(price), atr, lastTime)) {
    try {
      const slim = (list, n) => closed(list).slice(-n).map(c => [c.time, c.open, c.high, c.low, c.close]);
      const prompt = `${symbol} live price ${price}. Candles are [time,open,high,low,close], closed only.
1D: ${JSON.stringify(slim(candles['1D'], 90))}
4H: ${JSON.stringify(slim(h4, 160))}
Levels already saved (do not repeat or adjust them): ${JSON.stringify(activeZones(record).map(z => [z.type, z.low, z.high]))}
Return {"zones":[{"type":"DEMAND|SUPPLY","low":0,"high":0,"basis":"SWING|RANGE_EDGE|ORDER_BLOCK|FVG|BREAK_RETEST","strength":"STRONG|MEDIUM","touches":0,"reason":"one plain sentence"}]}. DEMAND is at or below price, SUPPLY at or above. At most 3 of each.`;
      let image = null;
      try { image = renderChartImage({ candles: h4, symbol, tf: '4H', livePrice: price }).toString('base64'); } catch {}
      const found = await ask(DISCOVERY_SYSTEM, prompt, image);
      const report = {};
      const proposed = Array.isArray(found?.zones) ? found.zones.length : 0;
      const fallback = swingFallbackZones(h4, Number(price), atr, lastTime);
      const toAccept = [...(Array.isArray(found?.zones) ? found.zones : []), ...fallback];
      const added = acceptZones(toAccept, { existing: record?.zones || [], symbol, price: Number(price), atr, lastTime, report });
      scanNote = { at: new Date().toISOString(), h4Candles: h4.length, atr: Number(atr.toFixed(4)), proposed, accepted: added.length, rejected: report, error: null };
      console.log(`[Gemini zones] ${symbol}: proposed ${proposed}, accepted ${added.length}, rejected ${JSON.stringify(report)}, 4H candles ${h4.length}`);
      const old = record?.zones || [];
      record = { symbol, scanTime: lastTime, zones: [...old.filter(z => z.status !== 'ACTIVE').slice(-30), ...old.filter(z => z.status === 'ACTIVE'), ...added] };
      changed = true;
    } catch (e) {
      console.warn(`[Gemini zones] scan failed for ${symbol}: ${e.message}`);
      scanNote = { at: new Date().toISOString(), h4Candles: h4.length, atr: Number(atr.toFixed(4)), proposed: 0, accepted: 0, rejected: {}, error: String(e.message).slice(0, 200) };
    }
  }
  // Deterministic zones, like the engine's: if a side has no active zone after the Gemini step (or Gemini never ran),
  // the code's swing, FVG and order block zones fill it. Gemini's judgement adds to these; it is not required for them.
  {
    const current = record || { symbol, scanTime: 0, zones: [] };
    const liveNow = activeZones(current);
    const missing = ['DEMAND', 'SUPPLY'].some(t => !liveNow.some(z => z.type === t));
    if (missing) {
      const fbAll = [...swingFallbackZones(h4, Number(price), atr, lastTime), ...structureFallbackZones(h4, Number(price), atr, lastTime)];
      const fbReport = {};
      const addedFb = acceptZones(fbAll, { existing: liveNow, symbol, price: Number(price), atr, lastTime, report: fbReport });
      if (addedFb.length) {
        const allZones = [...(current.zones || []), ...addedFb];
        const active = allZones.filter(z => z.status === 'ACTIVE');
        const top = rankZones(active, Number(price), atr, 5);
        const topIds = new Set(top.map(z => z.id));
        const out = active.filter(z => !topIds.has(z.id)).map(z => ({ ...z, status: 'RANKED_OUT' }));
        record = { ...current, zones: [...allZones.filter(z => z.status !== 'ACTIVE' && z.status !== 'RANKED_OUT').slice(-30), ...out.slice(-30), ...top] };
        changed = true;
      }
    }
  }
  if (scanNote) { record = { symbol, scanTime: record?.scanTime ?? 0, zones: record?.zones || [], ...(record || {}), lastScan: scanNote }; changed = true; }
  if (changed) await persistSet(key, { ...record, updatedAt: new Date().toISOString() });
  return activeZones(record);
}

/** The checks a trader makes before clicking. Returns the reasons to refuse. */
export function traderChecks({ side, entry, sl, tp1 }, zones, atr) {
  const e = Number(entry), s = Number(sl), t = Number(tp1);
  if (!['BUY', 'SELL'].includes(side) || entry == null || sl == null || tp1 == null || !(atr > 0)) return ['No complete trade plan to check'];
  const buy = side === 'BUY', pad = atr * 0.25;
  const home = zones.find(z => z.type === (buy ? 'DEMAND' : 'SUPPLY') && e >= z.low - pad && e <= z.high + pad);
  if (!home) return ['Entry is away from any saved zone: wait for price to come to the level'];
  const out = [];
  const risk = Math.abs(e - s), reward = Math.abs(t - e);
  if (risk < atr * 1.0) out.push('Stop is closer than 1 ATR to entry: too tight for normal noise');
  if (risk > atr * 4) out.push('Stop is more than 4 ATR from entry: risk too wide for this setup');
  if (risk > 0 && reward < risk * 1.5) out.push('TP1 gives less than 1.5R against the stop');
  if (buy ? s > home.low - pad : s < home.high + pad) out.push('Stop is inside normal noise: it needs to sit beyond the zone with room');
  const walls = zones.filter(z => z.type === (buy ? 'SUPPLY' : 'DEMAND') && (buy ? z.high > e : z.low < e))
    .map(z => (buy ? z.low : z.high));
  if (walls.length) {
    const wall = buy ? Math.min(...walls) : Math.max(...walls);
    if (buy ? t > wall : t < wall) out.push(`TP1 is beyond the first opposing level at ${wall}`);
  }
  return out;
}

// A claimed trigger candle must be a completed candle that exists in the candles the analysis used.
export function verifyTriggerClaim(parsed, candles) {
  const claim = parsed?.triggerCandleTime;
  if (claim === null || claim === undefined || claim === '') return [];
  const t = Number(claim);
  if (!Number.isFinite(t)) return ['Trigger candle time is not a number'];
  if (!closed(candles).some(c => Number(c.time) === t)) return ['Trigger candle time does not match a completed candle on the confirmation timeframe'];
  return [];
}

// The last scan report for this symbol, so the chart can say why there are no zones.
export async function loadGeminiZoneStatus(symbol) {
  try { return (await persistGet(keyFor(symbol)))?.lastScan || null; }
  catch (e) { return null; }
}

// Every 4H chart gets a demand zone below price and a supply zone above it. If Gemini gave none on a side,
// the nearest confirmed 4H swing low (demand) or swing high (supply) becomes that side's zone, marked as a code fallback.
export function swingFallbackZones(h4, price, atr, lastTime) {
  const c = (h4 || []).filter(b => b && b.complete !== false);
  const pad = atr * 0.25;
  const out = [];
  const swings = [];
  for (let i = 2; i < c.length - 2; i++) {
    let isH = true, isL = true;
    for (let j = i - 2; j <= i + 2; j++) {
      if (j === i) continue;
      if (Number(c[j].high) >= Number(c[i].high)) isH = false;
      if (Number(c[j].low) <= Number(c[i].low)) isL = false;
    }
    if (isH) swings.push({ type: 'H', price: Number(c[i].high), time: c[i].time });
    if (isL) swings.push({ type: 'L', price: Number(c[i].low), time: c[i].time });
  }
  const lows = swings.filter(x => x.type === 'L' && x.price < price).sort((a, b) => b.price - a.price);
  const highs = swings.filter(x => x.type === 'H' && x.price > price).sort((a, b) => a.price - b.price);
  if (lows[0]) out.push({ type: 'DEMAND', low: lows[0].price - pad, high: lows[0].price + pad, basis: 'SWING_FALLBACK', strength: 'MEDIUM', touches: 1, reason: 'code fallback: nearest 4H swing low below price' });
  if (highs[0]) out.push({ type: 'SUPPLY', low: highs[0].price - pad, high: highs[0].price + pad, basis: 'SWING_FALLBACK', strength: 'MEDIUM', touches: 1, reason: 'code fallback: nearest 4H swing high above price' });
  return out;
}
