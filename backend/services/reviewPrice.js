// Chooses the price an open-trade review should use, and says where it came from.
// Priority: fresh broker price → fresh live feed → recent live feed → last closed 1m candle → last closed 1H candle → none.
// Stale values are still returned but flagged, so the review can say so.
const BROKER_MAX_AGE_MS = 120000;     // broker quote posted by the app within 2 minutes
const FEED_FRESH_MS = 30000;          // live tick within 30 seconds
const FEED_RECENT_MS = 600000;        // any live tick within 10 minutes
const MINUTE_FRESH_MS = 180000;       // a 1m candle that opened within the last 3 minutes is current enough

const brokerPrices = new Map();

export function setBrokerPrice(symbol, price, time = Date.now()) {
  const sym = String(symbol || '').toUpperCase();
  const p = Number(price);
  if (!sym || !Number.isFinite(p) || p <= 0) return false;
  brokerPrices.set(sym, { price: p, time });
  return true;
}

export function getBrokerPrice(symbol) {
  return brokerPrices.get(String(symbol || '').toUpperCase()) || null;
}

const validPrice = p => Number.isFinite(Number(p)) && Number(p) > 0;
const timeMs = t => (typeof t === 'number' ? t : new Date(t).getTime());

// minuteCandle / hourCandle: { close, time } for the last closed candle, where time is the candle's open time.
export function pickReviewPrice({ broker, feed, minuteCandle = null, hourCandle = null, now = Date.now() } = {}) {
  const ageSec = t => Math.max(0, Math.round((now - t) / 1000));
  const feedName = feed?.source ? `${String(feed.source).toLowerCase()} feed` : 'live feed';

  if (broker && validPrice(broker.price) && now - broker.time <= BROKER_MAX_AGE_MS) {
    return { price: Number(broker.price), source: 'broker', stale: false, ageSec: ageSec(broker.time) };
  }
  if (feed && validPrice(feed.price) && now - feed.time <= FEED_FRESH_MS) {
    return { price: Number(feed.price), source: feedName, stale: false, ageSec: ageSec(feed.time) };
  }
  if (feed && validPrice(feed.price) && now - feed.time <= FEED_RECENT_MS) {
    return { price: Number(feed.price), source: `${feedName}, ${ageSec(feed.time)}s old`, stale: true, ageSec: ageSec(feed.time) };
  }
  if (minuteCandle && validPrice(minuteCandle.close)) {
    const t = timeMs(minuteCandle.time);
    const age = now - t;
    const stale = age > MINUTE_FRESH_MS;
    return { price: Number(minuteCandle.close), source: `last closed 1m candle, ${ageSec(t)}s old`, stale, ageSec: ageSec(t) };
  }
  if (hourCandle && validPrice(hourCandle.close)) {
    const t = timeMs(hourCandle.time);
    return { price: Number(hourCandle.close), source: 'last closed 1H candle', stale: true, ageSec: ageSec(t) };
  }
  return { price: null, source: 'no price available', stale: true, ageSec: null };
}
