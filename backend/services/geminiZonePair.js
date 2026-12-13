import { persistGet, persistSet } from './persist.js';
import { validateReactionZoneEvidence } from './reactionZoneEvidence.js';

const keyFor = (symbol) => `gemini:active-zone-pair:v1:${String(symbol || '').toUpperCase()}`;
const n = (v) => Number.isFinite(Number(v)) ? Number(v) : null;
const tfOf = (z) => String(z?.tf || z?.timeframe || z?.timeFrame || '').trim().toUpperCase().replace(/^H4$/, '4H').replace(/^H1$/, '1H');
const sideOf = (z) => {
  const s = `${z?.side || ''} ${z?.direction || ''} ${z?.type || ''} ${z?.currentType || ''} ${z?.name || ''} ${z?.label || ''}`.toLowerCase();
  if (/bull|demand|support/.test(s)) return 'BULLISH';
  if (/bear|supply|resistance/.test(s)) return 'BEARISH';
  return null;
};

function quality(z, side, tf) {
  if (Number.isFinite(Number(z?.structuralQuality))) return Math.max(0, Math.min(100, Number(z.structuralQuality) * 10));
  const freshness = String(z?.freshness || z?.mitigation || '').toLowerCase();
  const strength = String(z?.strength || z?.quality || '').toLowerCase();
  const origin = String(z?.source || z?.origin || z?.name || '').toLowerCase();
  const score = (/(impulse|displacement|origin|order block|swing)/.test(origin) ? 20 : 8)
    + (/(strong|high|excellent)/.test(strength) ? 15 : /(medium|moderate)/.test(strength) ? 9 : 4)
    + (tf === '4H' ? 15 : 10)
    + (/(fresh|unmitigated|untested)/.test(freshness) ? 10 : /(mitigated|tested)/.test(freshness) ? 3 : 6)
    + (n(z?.touches) === 0 ? 10 : n(z?.touches) > 1 ? 2 : 6)
    + (z?.originTime || z?.createdAt || z?.timestamp ? 10 : 4)
    + (z?.structureConfluence ? 10 : 5)
    + (z?.liquidityConfluence ? 10 : 5);
  return Math.max(0, Math.min(100, score));
}

function normalize(z) {
  const low = n(z?.low ?? z?.bottom), high = n(z?.high ?? z?.top);
  if (low === null || high === null || low <= 0 || high <= 0 || low === high) return null;
  const tf = tfOf(z);
  const side = sideOf(z);
  if (!['1H', '4H'].includes(tf) || !side) return null;
  return { ...z, low: Math.min(low, high), high: Math.max(low, high), tf, side,
    qualityScore: quality(z, side, tf), freshness: z?.freshness || (Number(z?.touches || 0) === 0 ? 'FRESH' : 'MITIGATED') };
}

function selectPair(candidates, price) {
  // The 4H structure is the primary zone map. Lower-timeframe zones must
  // never replace or silently mix into the locked primary pair.
  const valid = candidates.map(normalize).filter(z => z && z.tf === '4H');
  const bulls = valid.filter(z => z.side === 'BULLISH');
  const bears = valid.filter(z => z.side === 'BEARISH');
  if (!bulls.length || !bears.length) return null;
  // Prefer a pair bracketing live price. If price is already outside both zones,
  // retain the closest structurally ordered bullish-below-bearish pair rather
  // than hiding a valid 4H side merely because price has moved beyond it.
  const pairs = bulls.flatMap(bull => bears.filter(bear => bull.high < bear.low).map(bear => {
    const brackets = bull.high <= price && bear.low >= price;
    const distance = Math.abs(price - bull.high) + Math.abs(bear.low - price);
    return { bullish: bull, bearish: bear, brackets, distance, quality: bull.qualityScore + bear.qualityScore };
  }));
  pairs.sort((a, b) => Number(b.brackets) - Number(a.brackets) || b.quality - a.quality || a.distance - b.distance);
  return pairs.length ? { bullish: pairs[0].bullish, bearish: pairs[0].bearish } : null;
}

export async function updateGeminiZonePair(symbol, { price, zones = [], candles = [] } = {}) {
  const live = n(price);
  if (!symbol || live === null || live <= 0) return null;
  const key = keyFor(symbol);
  const prior = await persistGet(key);
  const now = new Date().toISOString();
  let pair = prior?.pair || null;
  let event = null;
  // Re-check persisted zones against the current 4H OHLC history. This prevents
  // stale/previously weak candidates from remaining locked after an upgrade.
  if (pair && Array.isArray(candles) && candles.length >= 12) {
    const revalidated = validateReactionZoneEvidence([pair.bullish, pair.bearish], candles);
    if (revalidated.zones.length !== 2 || new Set(revalidated.zones.map(z => z.side)).size !== 2) pair = null;
    else pair = { bullish: revalidated.zones.find(z => z.side === 'BULLISH'), bearish: revalidated.zones.find(z => z.side === 'BEARISH') };
  }
  if (pair) {
    const b = pair.bullish, s = pair.bearish;
    const recent = Array.isArray(candles) ? candles.slice(-2) : [];
    const overlaps = (z) => recent.some(c => {
      const high = n(c?.high), low = n(c?.low), close = n(c?.close);
      return (high !== null && low !== null && high >= z.low && low <= z.high) || (close !== null && close >= z.low && close <= z.high);
    });
    const touchedBull = (live >= b.low && live <= b.high) || overlaps(b);
    const touchedBear = (live >= s.low && live <= s.high) || overlaps(s);
    const brokeBull = recent.length === 2 && recent.every(c => n(c?.close) !== null && n(c.close) < b.low) || live < b.low;
    const brokeBear = recent.length === 2 && recent.every(c => n(c?.close) !== null && n(c.close) > s.high) || live > s.high;
    if (touchedBull || touchedBear || brokeBull || brokeBear) {
      event = { type: brokeBull || brokeBear ? 'BOUNDARY_BROKEN' : 'ZONE_INTERACTION', zone: touchedBull || brokeBull ? 'BULLISH' : 'BEARISH', price: live, at: now };
      pair = null;
    }
  }
  if (!pair) pair = selectPair(zones, live);
  const position = pair ? live < pair.bullish.low ? 'BELOW_BULLISH_ZONE' : live <= pair.bullish.high ? 'IN_BULLISH_ZONE' : live < pair.bearish.low ? 'BETWEEN_ACTIVE_ZONES' : live <= pair.bearish.high ? 'IN_BEARISH_ZONE' : 'ABOVE_BEARISH_ZONE' : 'PAIR_UNAVAILABLE';
  const locked = !!pair && !event && !['IN_BULLISH_ZONE','IN_BEARISH_ZONE'].includes(position) && live >= pair.bullish.high && live <= pair.bearish.low;
  const state = { symbol: String(symbol).toUpperCase(), pair, locked, status: locked ? 'ACTIVE ZONES LOCKED — NO INTERACTION YET' : pair ? position : 'NO_VALID_4H_ZONE_PAIR', position, currentPrice: live, lastEvent: event || prior?.lastEvent || null, updatedAt: now,
    history: [...(prior?.history || []), ...(event ? [event] : [])].slice(-50) };
  await persistSet(key, state);
  return state;
}
