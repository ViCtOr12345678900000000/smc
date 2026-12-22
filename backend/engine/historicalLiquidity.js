function toMillis(value) {
  if (typeof value === 'number') return value < 1e12 ? value * 1000 : value;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : NaN;
}
function utcDayKey(value) {
  const ms = toMillis(value);
  return Number.isFinite(ms) ? new Date(ms).toISOString().slice(0,10) : null;
}
function utcWeekKey(value) {
  const ms = toMillis(value);
  if (!Number.isFinite(ms)) return null;
  const date = new Date(ms);
  date.setUTCHours(0,0,0,0);
  date.setUTCDate(date.getUTCDate() - ((date.getUTCDay() + 6) % 7));
  return date.toISOString().slice(0,10);
}
function makeGroups(candles, keyFn) {
  const groups = [];
  const groupIndexByKey = new Map();
  candles.forEach((c, index) => {
    const key = keyFn(c.time);
    if (!key) return;
    let groupIndex = groupIndexByKey.get(key);
    if (groupIndex == null) {
      groupIndex = groups.length;
      groupIndexByKey.set(key, groupIndex);
      groups.push({ key, high: c.high, low: c.low, indices: [index] });
    } else {
      const group = groups[groupIndex];
      group.high = Math.max(group.high, c.high);
      group.low = Math.min(group.low, c.low);
      group.indices.push(index);
    }
  });
  return { groups, groupIndexByKey };
}

/** Builds only prior completed UTC day/week levels for each historical candle.
 * The current day/week is deliberately excluded to prevent lookahead leakage. */
export function buildHistoricalLiquidityContexts(candles = []) {
  const days = makeGroups(candles, utcDayKey);
  const weeks = makeGroups(candles, utcWeekKey);
  return candles.map(c => {
    const dayIndex = days.groupIndexByKey.get(utcDayKey(c.time));
    const weekIndex = weeks.groupIndexByKey.get(utcWeekKey(c.time));
    const previousDay = dayIndex > 0 ? days.groups[dayIndex - 1] : null;
    const previousWeek = weekIndex > 0 ? weeks.groups[weekIndex - 1] : null;
    return {
      pdh: previousDay?.high ?? null,
      pdl: previousDay?.low ?? null,
      pwh: previousWeek?.high ?? null,
      pwl: previousWeek?.low ?? null,
    };
  });
}

const TF_MILLIS = { '1H': 60*60*1000, '4H': 4*60*60*1000, '1D': 24*60*60*1000, '1W': 7*24*60*60*1000 };
function bucketStart(ms, targetTf) {
  if (targetTf === '1W') {
    const date = new Date(ms); date.setUTCHours(0,0,0,0);
    date.setUTCDate(date.getUTCDate() - ((date.getUTCDay()+6)%7));
    return date.getTime();
  }
  const span = TF_MILLIS[targetTf];
  return span ? Math.floor(ms/span)*span : ms;
}

/** Returns only fully closed higher-timeframe bars available at the end of the
 * specified source candle. It is safe to call with the complete history array. */
export function completedHigherTimeframeCandles(candles = [], sourceTf = '1H', targetTf = '4H', currentIndex = candles.length - 1) {
  const sourceSpan = TF_MILLIS[sourceTf];
  const targetSpan = TF_MILLIS[targetTf];
  if (!sourceSpan || !targetSpan || targetSpan <= sourceSpan || currentIndex < 0) return [];
  const currentStart = toMillis(candles[currentIndex]?.time);
  if (!Number.isFinite(currentStart)) return [];
  const availableThrough = currentStart + sourceSpan;
  const grouped = new Map();
  for (const candle of candles) {
    const ms = toMillis(candle.time);
    if (!Number.isFinite(ms)) continue;
    const start = bucketStart(ms, targetTf);
    const end = start + targetSpan;
    if (end > availableThrough) continue;
    let group = grouped.get(start);
    if (!group) grouped.set(start, group = { time:start, open:candle.open, high:candle.high, low:candle.low, close:candle.close, volume:Number(candle.volume||0), complete:true });
    else { group.high=Math.max(group.high,candle.high); group.low=Math.min(group.low,candle.low); group.close=candle.close; group.volume+=Number(candle.volume||0); }
  }
  return [...grouped.values()].sort((a,b)=>a.time-b.time);
}
