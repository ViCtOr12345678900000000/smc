import { persistGet, persistSet } from './persist.js';

const keyFor = (symbol) => `gemini:active-zone-pair:v2:${String(symbol || '').toUpperCase()}`;
const n = (v) => Number.isFinite(Number(v)) ? Number(v) : null;
const tfOf = (z) => String(z?.tf || z?.timeframe || z?.timeFrame || '').trim().toUpperCase().replace(/^H4$/, '4H').replace(/^H1$/, '1H');
const sideOf = (z) => {
  const s = `${z?.side || ''} ${z?.direction || ''} ${z?.type || ''} ${z?.currentType || ''} ${z?.name || ''} ${z?.label || ''}`.toLowerCase();
  if (/bull|demand|support/.test(s)) return 'BULLISH';
  if (/bear|supply|resistance/.test(s)) return 'BEARISH';
  return null;
};

function quality(z, tf) {
  if (Number.isFinite(Number(z?.structuralQuality))) return Math.max(0, Math.min(100, Number(z.structuralQuality) * 10));
  const freshness = String(z?.freshness || z?.mitigation || '').toLowerCase();
  const strength = String(z?.strength || z?.quality || '').toLowerCase();
  const origin = String(z?.source || z?.origin || z?.name || '').toLowerCase();
  return Math.max(0, Math.min(100,
    (/(impulse|displacement|origin|order block|swing|base)/.test(origin) ? 20 : 8)
    + (/(strong|high|excellent)/.test(strength) ? 15 : /(medium|moderate)/.test(strength) ? 9 : 4)
    + (tf === '4H' ? 15 : 10)
    + (/(fresh|unmitigated|untested)/.test(freshness) ? 10 : /(mitigated|tested)/.test(freshness) ? 3 : 6)
    + (n(z?.touches) === 0 ? 10 : n(z?.touches) > 1 ? 2 : 6)
    + (z?.originTime || z?.createdAt || z?.timestamp ? 10 : 4)
    + (z?.structureConfluence ? 10 : 5) + (z?.liquidityConfluence ? 10 : 5)));
}

function normalize(z) {
  const low = n(z?.low ?? z?.bottom), high = n(z?.high ?? z?.top), tf = tfOf(z), side = sideOf(z);
  if (low === null || high === null || low <= 0 || high <= 0 || low === high || tf !== '4H' || !side) return null;
  return { ...z, id: String(z.id || `${side}:${z.originTime || z.timestamp || low}:${high}`), low: Math.min(low, high), high: Math.max(low, high), tf, side,
    qualityScore: quality(z, tf), freshness: z?.freshness || (Number(z?.touches || 0) === 0 ? 'FRESH' : 'MITIGATED'),
    lifecycle: z?.lifecycle || 'ACTIVE', firstSeenAt: z?.firstSeenAt || new Date().toISOString() };
}

function selectSide(candidates, side, opposite, price, excludedIds = []) {
  const retired = new Set(Array.isArray(excludedIds) ? excludedIds : [excludedIds]);
  const valid = candidates.map(normalize).filter(z => z && z.side === side && !retired.has(z.id));
  const ordered = valid.filter(z => side === 'BULLISH' ? (!opposite || z.high < opposite.low) : (!opposite || z.low > opposite.high));
  const pool = ordered.length ? ordered : valid;
  pool.sort((a, b) => b.qualityScore - a.qualityScore || Math.abs(price - (a.low + a.high) / 2) - Math.abs(price - (b.low + b.high) / 2));
  return pool[0] || null;
}

function atrBuffer(candles, zone) {
  const rows = (candles || []).slice(-15);
  const ranges = rows.map((c, i) => {
    const h=n(c?.high), l=n(c?.low), prev=n(rows[i-1]?.close);
    if (h===null || l===null) return null;
    return prev===null ? h-l : Math.max(h-l, Math.abs(h-prev), Math.abs(l-prev));
  }).filter(v => v !== null && v > 0);
  const atr = ranges.length ? ranges.reduce((a,b)=>a+b,0)/ranges.length : 0;
  return Math.max(atr * 0.15, zone.low * 0.00005);
}

function updateOne(zone, side, candles, price, now) {
  if (!zone) return { zone: null, event: null };
  const recent = (Array.isArray(candles) ? candles : []).slice(-2);
  const closes = recent.map(c => n(c?.close));
  const buffer = atrBuffer(candles, zone);
  // A wick or live-price excursion is an interaction, never a confirmed break.
  const broken = recent.length === 2 && closes.every(v => v !== null) && (side === 'BULLISH'
    ? closes.every(v => v < zone.low - buffer)
    : closes.every(v => v > zone.high + buffer));
  if (broken) {
    const next = { ...zone, lifecycle: 'BROKEN', status: 'BROKEN', brokenAt: zone.brokenAt || now,
      history: [...(zone.history || []), { event: 'TWO_CLOSED_4H_CANDLES_BEYOND_BOUNDARY', at: now, closes }].slice(-20) };
    return { zone: next, event: { type: 'ZONE_BROKEN', zone: side, price, at: now, closes } };
  }
  const interacted = (price >= zone.low && price <= zone.high) || recent.some(c => {
    const high=n(c?.high), low=n(c?.low);
    return high !== null && low !== null && high >= zone.low && low <= zone.high;
  });
  if (interacted) {
    const wasTouched = zone.lifecycle === 'TESTED' || zone.lifecycle === 'REACTION_DETECTED';
    const next = { ...zone, lifecycle: 'TESTED', status: 'TESTING', lastInteractionAt: now,
      touchCount: Number(zone.touchCount || 0) + (wasTouched ? 0 : 1),
      history: [...(zone.history || []), ...(!wasTouched ? [{ event: 'ZONE_INTERACTION', at: now, price }] : [])].slice(-20) };
    return { zone: next, event: !wasTouched ? { type: 'ZONE_INTERACTION', zone: side, price, at: now } : null };
  }
  return { zone, event: null };
}


export async function getGeminiZonePair(symbol) {
  if (!symbol) return null;
  const normalized = String(symbol).toUpperCase();
  return (await persistGet(keyFor(normalized))) || await persistGet(`gemini:active-zone-pair:v1:${normalized}`) || null;
}

/** Maintain bullish and bearish 4H zones independently. Touching one side never
 * clears the pair; a confirmed break retires only that side and allows only that
 * side to be replaced by a newly validated 4H candidate. */
export async function updateGeminiZonePair(symbol, { price, zones = [], candles = [] } = {}) {
  const live = n(price);
  if (!symbol || live === null || live <= 0) return null;
  const key = keyFor(symbol), prior = (await persistGet(key)) || await persistGet(`gemini:active-zone-pair:v1:${String(symbol).toUpperCase()}`), now = new Date().toISOString();
  const incoming = (Array.isArray(zones) ? zones : []).map(normalize).filter(Boolean);
  const oldPair = prior?.pair || {};
  const retiredZoneIds = { BULLISH: [...(prior?.retiredZoneIds?.BULLISH || [])], BEARISH: [...(prior?.retiredZoneIds?.BEARISH || [])] };
  let bullish = oldPair.bullish || null, bearish = oldPair.bearish || null;
  // Migrate old v1 records without discarding their original zone definitions.
  if (!bullish && prior?.pair?.bullish) bullish = prior.pair.bullish;
  if (!bearish && prior?.pair?.bearish) bearish = prior.pair.bearish;
  const bullUpdate = updateOne(bullish, 'BULLISH', candles, live, now);
  const bearUpdate = updateOne(bearish, 'BEARISH', candles, live, now);
  bullish = bullUpdate.zone; bearish = bearUpdate.zone;
  const events = [bullUpdate.event, bearUpdate.event].filter(Boolean);
  // Replace only a side that has actually been broken. Never replace the surviving side.
  if (bullish?.lifecycle === 'BROKEN') { retiredZoneIds.BULLISH = [...new Set([...retiredZoneIds.BULLISH, bullish.id])].slice(-100); bullish = selectSide(incoming, 'BULLISH', bearish, live, retiredZoneIds.BULLISH); }
  if (bearish?.lifecycle === 'BROKEN') { retiredZoneIds.BEARISH = [...new Set([...retiredZoneIds.BEARISH, bearish.id])].slice(-100); bearish = selectSide(incoming, 'BEARISH', bullish, live, retiredZoneIds.BEARISH); }
  // Initial creation: independently choose each side; retain a valid single side if its counterpart is absent.
  if (!bullish) bullish = selectSide(incoming, 'BULLISH', bearish, live, retiredZoneIds.BULLISH);
  if (!bearish) bearish = selectSide(incoming, 'BEARISH', bullish, live, retiredZoneIds.BEARISH);
  // Update metadata for same-identity incoming candidates without changing locked boundaries.
  for (const candidate of incoming) {
    if (candidate.side === 'BULLISH' && bullish?.id === candidate.id && bullish.lifecycle !== 'BROKEN') bullish = { ...bullish, lastSeenAt: now };
    if (candidate.side === 'BEARISH' && bearish?.id === candidate.id && bearish.lifecycle !== 'BROKEN') bearish = { ...bearish, lastSeenAt: now };
  }
  const pair = bullish || bearish ? { bullish, bearish } : null;
  const position = !pair ? 'PAIR_UNAVAILABLE' : !bullish ? 'BULLISH_ZONE_UNAVAILABLE' : !bearish ? 'BEARISH_ZONE_UNAVAILABLE'
    : live < bullish.low ? 'BELOW_BULLISH_ZONE' : live <= bullish.high ? 'IN_BULLISH_ZONE' : live < bearish.low ? 'BETWEEN_ACTIVE_ZONES' : live <= bearish.high ? 'IN_BEARISH_ZONE' : 'ABOVE_BEARISH_ZONE';
  const locked = !!(bullish && bearish && bullish.lifecycle !== 'BROKEN' && bearish.lifecycle !== 'BROKEN'
    && !['IN_BULLISH_ZONE','IN_BEARISH_ZONE'].includes(position));
  const lastEvent = events.at(-1) || prior?.lastEvent || null;
  const state = { symbol: String(symbol).toUpperCase(), pair, locked, status: locked ? 'ACTIVE ZONES LOCKED — WAITING FOR INTERACTION'
    : pair ? position : 'NO_VALID_4H_ZONE_PAIR', position, currentPrice: live, lastEvent,
    retiredZoneIds, updatedAt: now, history: [...(prior?.history || []), ...events].slice(-100) };
  await persistSet(key, state);
  return state;
}
