
function normalizeSymbol(value) { const symbol = String(value || '').toUpperCase().replace(/[^A-Z]/g, ''); return symbol === 'GOLD' || symbol === 'XAU' || symbol === 'XAUUSDM' ? 'XAUUSD' : symbol.endsWith('M') && symbol.length > 3 ? symbol.slice(0, -1) : symbol; }
function fmt(symbol, price) { if (!Number.isFinite(Number(price))) return '—'; const decimals = ({ XAUUSD: 2, XAGUSD: 2, BTCUSD: 0, ETHUSD: 2, EURUSD: 5, GBPUSD: 5, AUDUSD: 5, USDJPY: 3 })[symbol] ?? 2; return Number(price).toFixed(decimals); }

const DEFAULT_TOLERANCE = { XAUUSD: 0.15, XAGUSD: 0.02, BTCUSD: 10, ETHUSD: 1, USDJPY: 0.02 };
const FX_TOLERANCE = 0.0002;
const UPPER = value => String(value || '').toUpperCase();
const finite = value => value !== null && value !== undefined && value !== '' && Number.isFinite(Number(value));

function boundsFor(zone, symbol) {
  const low = finite(zone.low) ? Number(zone.low) : null;
  const high = finite(zone.high) ? Number(zone.high) : null;
  if (low !== null && high !== null) return { low: Math.min(low, high), high: Math.max(low, high) };
  const level = finite(zone.price) ? Number(zone.price) : finite(zone.level) ? Number(zone.level) : null;
  if (level === null) return null;
  const tolerance = DEFAULT_TOLERANCE[symbol] ?? FX_TOLERANCE;
  return { low: level - tolerance, high: level + tolerance };
}

function classifyZone(zone, fallback = '') {
  const text = UPPER(`${zone.category || ''} ${zone.type || ''} ${zone.name || ''} ${fallback}`);
  if (text.includes('REACTION') || text.includes('DEMAND') || text.includes('SUPPLY')) return 'REACTION ZONE';
  if (text.includes('SUPPORT') || text.includes('RESISTANCE') || text.includes('S/R')) return 'SUPPORT / RESISTANCE';
  return null;
}

function collectSystemZones(row, systemName) {
  const system = systemName === 'ENGINE'
    ? (row.systems?.engine || row.systemResults?.ENGINE || row.engineSignal || {})
    : (row.systems?.gemini || row.systemResults?.GEMINI || {});
  const sources = [];
  const add = (zones, fallback = '') => {
    if (Array.isArray(zones)) for (const zone of zones) if (zone && typeof zone === 'object') sources.push({ zone, fallback });
  };
  add(system.reactionZones, 'REACTION');
  add(system.geminiSR, 'SUPPORT_RESISTANCE');
  add(system.marketLocations?.reactionZones, 'REACTION');
  add(system.marketLocations?.supportResistance, 'SUPPORT_RESISTANCE');
  add(system.staticSR?.h4, 'SUPPORT_RESISTANCE');
  for (const tf of ['weekly', 'daily', 'h4', 'h1']) add(system.staticSR?.[tf], 'SUPPORT_RESISTANCE');
  if (systemName === 'GEMINI') { add(row.reactionZones, 'REACTION'); add(row.geminiSR, 'SUPPORT_RESISTANCE'); }
  if (systemName === 'ENGINE') {
    add(row.staticSR?.weekly, 'SUPPORT_RESISTANCE');
    add(row.staticSR?.daily, 'SUPPORT_RESISTANCE');
    add(row.staticSR?.h1, 'SUPPORT_RESISTANCE');
    add(row.staticSR?.h4, 'SUPPORT_RESISTANCE');
  }
  const pair = system.geminiZonePair?.pair || row.geminiZonePair?.pair || system.dailyGeminiMarketMap?.pair || row.dailyGeminiMarketMap?.pair;
  if (pair) { if (pair.bullish) sources.push({ zone: pair.bullish, fallback: 'REACTION' }); if (pair.bearish) sources.push({ zone: pair.bearish, fallback: 'REACTION' }); }

  const result = new Map();
  for (const { zone, fallback } of sources) {
    const category = classifyZone(zone, fallback);
    if (!category) continue;
    const bounds = boundsFor(zone, normalizeSymbol(row.symbol));
    if (!bounds || !Number.isFinite(bounds.low) || !Number.isFinite(bounds.high) || bounds.high < bounds.low) continue;
    const tf = String(zone.tf || zone.timeframe || zone.sourceTf || zone.sourceTimeframe || '—').toUpperCase();
    const type = UPPER(zone.type || zone.direction || zone.side || (category === 'SUPPORT / RESISTANCE' ? (zone.price && Number(zone.price) > Number(row.price) ? 'RESISTANCE' : 'SUPPORT') : 'REACTION'));
    const id = String(zone.id || `${category}:${type}:${tf}:${bounds.low}:${bounds.high}`);
    const key = `${systemName}:${normalizeSymbol(row.symbol)}:${id}:${bounds.low.toPrecision(12)}:${bounds.high.toPrecision(12)}`;
    if (!result.has(key)) result.set(key, { key, system: systemName, symbol: normalizeSymbol(row.symbol), category, type, tf, low: bounds.low, high: bounds.high, name: zone.name || zone.label || type, strength: zone.strength || zone.classification || null });
  }
  return [...result.values()];
}

export function collectTouchZones(row) {
  if (!row?.symbol) return [];
  return [...collectSystemZones(row, 'ENGINE'), ...collectSystemZones(row, 'GEMINI')];
}

export function zoneContainsPrice(zone, price) {
  return Number.isFinite(Number(price)) && Number(price) >= zone.low && Number(price) <= zone.high;
}

export function formatZoneTouchMessage(zone, price, at = new Date()) {
  const level = zone.low === zone.high ? fmt(zone.symbol, zone.low) : `${fmt(zone.symbol, zone.low)} – ${fmt(zone.symbol, zone.high)}`;
  return [
    `🔔 <b>${zone.symbol} PRICE-LOCATION TOUCH</b>`,
    `<b>System:</b> ${zone.system}`,
    `<b>Location:</b> ${zone.category} · ${zone.type}`,
    `<b>Zone:</b> ${level}${zone.tf && zone.tf !== '—' ? ` (${zone.tf})` : ''}`,
    `<b>Live price:</b> ${fmt(zone.symbol, price)}`,
    zone.strength ? `<b>Strength:</b> ${String(zone.strength)}` : null,
    `<b>Time:</b> ${at.toISOString()}`,
    '',
    'Price has entered this mapped area. Open the chart and assess the reaction yourself.',
    '<i>This is a location-touch notification, not a BUY/SELL signal or trade confirmation.</i>',
  ].filter(Boolean).join('\n');
}

export function createZoneTouchMonitor({ send, cooldownMs = 10 * 60 * 1000, now = () => Date.now() } = {}) {
  const lastPrices = new Map();
  const zoneStates = new Map();
  const lastSent = new Map();
  let snapshot = [];

  function setSnapshot(rows = []) {
    snapshot = Array.isArray(rows) ? rows : [];
    // Seed current occupancy on map refresh so a zone discovered around price
    // does not create a false touch notification.
    for (const row of snapshot) {
      const symbol = normalizeSymbol(row.symbol);
      const price = Number(lastPrices.get(symbol));
      if (!Number.isFinite(price)) continue;
      for (const zone of collectTouchZones(row)) zoneStates.set(zone.key, zoneContainsPrice(zone, price));
    }
  }

  async function onPriceTick({ symbol: rawSymbol, price }) {
    const symbol = normalizeSymbol(rawSymbol);
    const current = Number(price);
    if (!symbol || !Number.isFinite(current)) return [];
    const previous = lastPrices.get(symbol);
    lastPrices.set(symbol, current);
    if (!Number.isFinite(previous)) {
      for (const row of snapshot) {
        if (normalizeSymbol(row.symbol) !== symbol) continue;
        for (const zone of collectTouchZones(row)) zoneStates.set(zone.key, zoneContainsPrice(zone, current));
      }
      return [];
    }
    const sent = [];
    for (const row of snapshot) {
      if (normalizeSymbol(row.symbol) !== symbol) continue;
      for (const zone of collectTouchZones(row)) {
        const inside = zoneContainsPrice(zone, current);
        const wasInside = zoneStates.get(zone.key) === true;
        const crossed = previous < zone.low && current > zone.high || previous > zone.high && current < zone.low;
        zoneStates.set(zone.key, inside);
        if ((!inside && !crossed) || wasInside) continue;
        const last = lastSent.get(zone.key) || 0;
        if (now() - last < cooldownMs) continue;
        lastSent.set(zone.key, now());
        const message = formatZoneTouchMessage(zone, current, new Date(now()));
        if (typeof send === 'function') {
          try { const ok = await send(message, zone); if (ok) sent.push(zone); }
          catch (error) { console.warn(`[Zone touch Telegram] ${symbol} ${zone.system}: ${error.message}`); }
        }
      }
    }
    return sent;
  }
  return { setSnapshot, onPriceTick, getSnapshot: () => snapshot };
}
