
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

function collectSystemZones(row) {
  // Only the Engine branch is read. Legacy Gemini payloads are deliberately ignored.
  const system = row.engineIntelligence || row.systems?.engine || row.marketLocations || row;
  const sources = [];
  const add = (zones, fallback = '') => {
    if (Array.isArray(zones)) for (const zone of zones) if (zone && typeof zone === 'object') sources.push({ zone, fallback });
  };
  add(system.reactionZones, 'REACTION');
  add(system.marketLocations?.reactionZones, 'REACTION');
  add(system.marketLocations?.supportResistance, 'SUPPORT_RESISTANCE');
  add(system.marketLocations?.srZones, 'SUPPORT_RESISTANCE');
  add(system.htfMarketMap?.marketLocations?.reactionZones, 'REACTION');
  add(system.htfMarketMap?.marketLocations?.supportResistance, 'SUPPORT_RESISTANCE');
  add(system.htfMarketMap?.reactionZones, 'REACTION');
  add(system.htfMarketMap?.supportResistance, 'SUPPORT_RESISTANCE');
  add(system.srLevels, 'SUPPORT_RESISTANCE');
  add(system.supportResistance, 'SUPPORT_RESISTANCE');
  add(system.supportZones, 'SUPPORT');
  add(system.resistanceZones, 'RESISTANCE');
  add(system.staticSR?.h4, 'SUPPORT_RESISTANCE');
  for (const tf of ['weekly', 'daily', 'h4', 'h1']) add(system.staticSR?.[tf], 'SUPPORT_RESISTANCE');

  // Scanner/API payloads may also expose canonical Engine fields at the row root.
  if (system !== row) {
    add(row.engineReactionZones, 'REACTION');
    add(row.engineSupportResistance, 'SUPPORT_RESISTANCE');
    add(row.htfMarketMap?.marketLocations?.reactionZones, 'REACTION');
    add(row.htfMarketMap?.marketLocations?.supportResistance, 'SUPPORT_RESISTANCE');
  }

  const result = new Map();
  for (const { zone, fallback } of sources) {
    const category = classifyZone(zone, fallback);
    if (!category) continue;
    const bounds = boundsFor(zone, normalizeSymbol(row.symbol));
    if (!bounds || !Number.isFinite(bounds.low) || !Number.isFinite(bounds.high) || bounds.high < bounds.low) continue;
    const tf = String(zone.tf || zone.timeframe || zone.sourceTf || zone.sourceTimeframe || '—').toUpperCase();
    const type = UPPER(zone.type || zone.direction || zone.side || (category === 'SUPPORT / RESISTANCE' ? (zone.price && Number(zone.price) > Number(row.price) ? 'RESISTANCE' : 'SUPPORT') : 'REACTION'));
    const id = String(zone.id || `${category}:${type}:${tf}:${bounds.low}:${bounds.high}`);
    const key = `HYBRID:${normalizeSymbol(row.symbol)}:${id}:${bounds.low.toPrecision(12)}:${bounds.high.toPrecision(12)}`;
    if (!result.has(key)) result.set(key, { key, system: 'HYBRID', symbol: normalizeSymbol(row.symbol), category, type, tf, low: bounds.low, high: bounds.high, name: zone.name || zone.label || type, strength: zone.strength || zone.classification || null });
  }
  return [...result.values()];
}

export function collectTouchZones(row) {
  if (!row?.symbol) return [];
  // One authoritative map: only Engine-owned zones and S/R levels can trigger location alerts.
  return collectSystemZones(row);
}

export function zoneContainsPrice(zone, price) {
  return Number.isFinite(Number(price)) && Number(price) >= zone.low && Number(price) <= zone.high;
}

export function formatZoneTouchMessage(zone, price, at = new Date()) {
  const level = zone.low === zone.high ? fmt(zone.symbol, zone.low) : `${fmt(zone.symbol, zone.low)} – ${fmt(zone.symbol, zone.high)}`;
  return [
    `🔔 <b>${zone.symbol} PRICE-LOCATION TOUCH</b>`,
    `<b>Map authority:</b> SMC Engine · Hybrid Intelligence`,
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

export function createZoneTouchMonitor({ send, cooldownMs = 10 * 60 * 1000, now = () => Date.now(), logEveryMs = 30 * 1000 } = {}) {
  const lastPrices = new Map();
  const zoneStates = new Map();
  const lastSent = new Map();
  const lastTickLog = new Map();
  const lastNoSnapshotLog = new Map();
  let snapshot = [];

  function setSnapshot(rows = []) {
    snapshot = Array.isArray(rows) ? rows : [];
    const activeKeys = new Set();
    let hybridZones = 0;
    for (const row of snapshot) {
      const symbol = normalizeSymbol(row.symbol);
      const live = Number(lastPrices.get(symbol));
      const baseline = Number.isFinite(live) ? live : Number(row.price);
      for (const zone of collectTouchZones(row)) {
        activeKeys.add(zone.key);
        hybridZones++;
        if (Number.isFinite(baseline)) zoneStates.set(zone.key, zoneContainsPrice(zone, baseline));
      }
    }
    // Drop state for zones no longer present in the scanner snapshot.
    for (const key of zoneStates.keys()) if (!activeKeys.has(key)) zoneStates.delete(key);
    return { rows: snapshot.length, zones: activeKeys.size, hybridZones,
      symbols: [...new Set(snapshot.map(row => normalizeSymbol(row.symbol)).filter(Boolean))] };
  }

  async function onPriceTick({ symbol: rawSymbol, price, source = 'unknown' }) {
    const symbol = normalizeSymbol(rawSymbol);
    const current = Number(price);
    if (!symbol || !Number.isFinite(current)) {
      console.warn(`[Zone touch monitor] Ignored invalid price tick: symbol=${rawSymbol || '—'} price=${price}`);
      return [];
    }
    const previous = lastPrices.get(symbol);
    lastPrices.set(symbol, current);
    const matchingRows = snapshot.filter(row => normalizeSymbol(row.symbol) === symbol);
    const zonesForSymbol = matchingRows.flatMap(collectTouchZones);
    const time = now();
    if (time - (lastTickLog.get(symbol) || 0) >= logEveryMs) {
      console.info(`[Zone touch monitor] Price tick: ${symbol}=${current} source=${source} matchingRows=${matchingRows.length} monitoredZones=${zonesForSymbol.length}`);
      lastTickLog.set(symbol, time);
    }
    if (!matchingRows.length) {
      if (time - (lastNoSnapshotLog.get(symbol) || 0) >= logEveryMs) {
        console.warn(`[Zone touch monitor] No scanner snapshot row for live symbol ${symbol}; available=${[...new Set(snapshot.map(row => normalizeSymbol(row.symbol)))].join(',') || 'none'}`);
        lastNoSnapshotLog.set(symbol, time);
      }
      return [];
    }

    const sent = [];
    for (const zone of zonesForSymbol) {
      const inside = zoneContainsPrice(zone, current);
      const knownState = zoneStates.has(zone.key);
      const baseline = Number.isFinite(previous) ? previous : Number(matchingRows.find(row => normalizeSymbol(row.symbol) === symbol)?.price);
      const hasBaseline = Number.isFinite(baseline);
      const wasInside = knownState ? zoneStates.get(zone.key) === true : (hasBaseline && zoneContainsPrice(zone, baseline));
      const crossed = hasBaseline && ((baseline < zone.low && current > zone.high) || (baseline > zone.high && current < zone.low));
      const entered = hasBaseline && !wasInside && (inside || crossed);
      zoneStates.set(zone.key, inside);

      if (!hasBaseline) {
        console.info(`[Zone touch monitor] Baseline unavailable; establishing occupancy: ${symbol} ${zone.system} ${zone.category} ${zone.type} zone=${zone.key}`);
        continue;
      }
      if (!entered) continue;

      console.info(`[Zone touch monitor] TOUCH DETECTED: ${symbol} ${zone.system} ${zone.category} ${zone.type} zone=${zone.low}-${zone.high} price=${current} source=${source} crossing=${crossed}`);
      const last = lastSent.get(zone.key) || 0;
      if (time - last < cooldownMs) {
        console.info(`[Zone touch monitor] Telegram cooldown active: ${symbol} ${zone.system} remainingMs=${cooldownMs - (time - last)}`);
        continue;
      }
      if (typeof send !== 'function') {
        console.warn(`[Zone touch Telegram] No Telegram sender configured for ${symbol} ${zone.system}`);
        continue;
      }
      const message = formatZoneTouchMessage(zone, current, new Date(time));
      console.info(`[Zone touch Telegram] Sending: ${symbol} ${zone.system} ${zone.category} ${zone.type}`);
      try {
        const ok = await send(message, { ...zone, currentPrice: current });
        console.info(`[Zone touch Telegram] Delivery result: ${ok ? 'SUCCESS' : 'FAILED/RETURNED_FALSE'} for ${symbol} ${zone.system} ${zone.category} ${zone.type}`);
        if (ok) { lastSent.set(zone.key, time); sent.push(zone); }
      } catch (error) {
        console.error(`[Zone touch Telegram] Delivery exception for ${symbol} ${zone.system} ${zone.category} ${zone.type}: ${error?.stack || error?.message || error}`);
      }
    }
    return sent;
  }

  return { setSnapshot, onPriceTick, getSnapshot: () => snapshot,
    getDiagnostics: () => ({
      symbols: [...new Set(snapshot.map(row => normalizeSymbol(row.symbol)))],
      rows: snapshot.length,
      zones: snapshot.reduce((n, row) => n + collectTouchZones(row).length, 0),
      hybridZones: snapshot.reduce((n, row) => n + collectTouchZones(row).length, 0),
      lastPrices: Object.fromEntries(lastPrices), activeCooldowns: lastSent.size,
    })
  };
}
