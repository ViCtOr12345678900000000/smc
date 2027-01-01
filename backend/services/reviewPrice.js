// Chooses the price an open-trade review should use, and says where it came from.
// Priority: fresh broker price → fresh live feed → recent live feed → last closed candle → no price.
// A stale feed or candle is still returned, but flagged, so the review can say so.
const BROKER_MAX_AGE_MS = 120000;     // broker quote posted by the app within 2 minutes
const FEED_FRESH_MS = 30000;          // live tick within 30 seconds
const FEED_RECENT_MS = 600000;        // any live tick within 10 minutes (still better than a closed candle)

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

export function pickReviewPrice({ broker, feed, candleClose, candleTime = null, now = Date.now() } = {}) {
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
  if (validPrice(candleClose)) {
    return { price: Number(candleClose), source: 'last closed 1H candle', stale: true, ageSec: candleTime ? ageSec(new Date(candleTime).getTime()) : null };
  }
  return { price: null, source: 'no price available', stale: true, ageSec: null };
}
