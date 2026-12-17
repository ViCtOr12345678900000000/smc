const upper = value => String(value ?? '').toUpperCase();
const finite = value => value !== null && value !== undefined && value !== '' && Number.isFinite(Number(value));
const keyFor = signal => `${upper(signal.symbol)}:${upper(signal.side || signal.direction)}:${Number(signal.entry).toPrecision(12)}`;

function crossed(previous, current, level, direction) {
  if (![previous, current, level].every(finite) || Number(previous) === Number(current)) return false;
  return direction === 'UP'
    ? Number(previous) < Number(level) && Number(current) >= Number(level)
    : Number(previous) > Number(level) && Number(current) <= Number(level);
}

export function formatHybridLifecycleMessage(signal, eventType, price, at = new Date()) {
  const symbol = upper(signal.symbol);
  const side = upper(signal.side || signal.direction);
  const zone = signal.entryZone || signal.activeZone || {};
  const scoring = signal.hybridDecision?.scoring || signal.hybridScoring || {};
  const labels = {
    ENTRY_ZONE_TOUCHED: 'ENTRY ZONE TOUCHED',
    ENTRY_LEVEL_REACHED: 'ENTRY LEVEL REACHED',
    TP1_REACHED: 'TP1 LEVEL REACHED',
    TP2_REACHED: 'TP2 LEVEL REACHED',
    TP3_REACHED: 'TP3 LEVEL REACHED',
    SL_LEVEL_REACHED: 'STOP-LOSS LEVEL REACHED',
    SETUP_INVALIDATED: 'SETUP INVALIDATED — REASSESS BEFORE ANY ENTRY',
  };
  const level = eventType === 'ENTRY_ZONE_TOUCHED' ? `${zone.low ?? '—'}–${zone.high ?? '—'}`
    : eventType === 'ENTRY_LEVEL_REACHED' ? signal.entry
      : eventType === 'TP1_REACHED' ? signal.tp1
        : eventType === 'TP2_REACHED' ? signal.tp2
          : eventType === 'TP3_REACHED' ? signal.tp3
            : signal.sl;
  const score = scoring.finalHybrid?.total ?? signal.hybridSetupScore;
  return [
    `🔔 <b>${symbol} — HYBRID LIFECYCLE UPDATE</b>`,
    `<b>Event:</b> ${labels[eventType] || eventType}`,
    `<b>Direction:</b> ${side}`,
    `<b>Reference level:</b> ${level ?? '—'}`,
    `<b>Live price:</b> ${price}`,
    `<b>Engine location:</b> ${zone.type || zone.name || 'Engine map'} · ${zone.low ?? '—'}–${zone.high ?? '—'} (${zone.timeframe || zone.tf || '4H'})`,
    `<b>Final Hybrid Score:</b> ${score == null ? 'UNRATED' : `${score}/100`}`,
    `<b>Time:</b> ${at.toISOString()}`,
    '',
    '<b>Important:</b> Price reaching a level is a market-price event, not proof that your manual order was filled. Verify execution in your broker account.',
    '<i>Analysis and notifications only. No order placement, partial close, stop change or account action is performed.</i>',
  ].join('\n');
}

export function createHybridLifecycleMonitor({ send, broadcast = () => {}, now = () => new Date() } = {}) {
  let signals = [];
  const previousPrices = new Map();
  const sentEvents = new Set();

  function setSnapshot(rows = []) {
    signals = (Array.isArray(rows) ? rows : []).filter(signal => {
      const status = upper(signal?.validatedStatus || signal?.status);
      const hybrid = upper(signal?.system || signal?.signalOrigin) === 'HYBRID';
      return hybrid && status === 'CONFIRMED' && finite(signal.entry) && finite(signal.sl)
        && finite(signal.tp1) && signal.hybridDecision?.technicalValidation?.passed === true
        && (signal.hybridDecision?.scoring?.selectedZoneId || signal.hybridDecision?.scoring?.selectedOpportunityId);
    });
    const activeKeys = new Set(signals.map(keyFor));
    for (const key of previousPrices.keys()) if (!activeKeys.has(key)) previousPrices.delete(key);
    for (const key of sentEvents) { const signalKey = key.split(':').slice(0, 3).join(':'); if (!activeKeys.has(signalKey)) sentEvents.delete(key); }
    return signals.length;
  }

  async function emit(signal, eventType, price) {
    const key = `${keyFor(signal)}:${eventType}`;
    if (sentEvents.has(key)) return false;
    sentEvents.add(key);
    const at = now();
    const message = formatHybridLifecycleMessage(signal, eventType, price, at);
    const event = { type: 'hybrid-lifecycle', eventType, symbol: upper(signal.symbol), side: upper(signal.side || signal.direction), price: Number(price), time: at.toISOString(), message };
    broadcast(event);
    if (typeof send === 'function') await send(message, event);
    return true;
  }

  async function onPriceTick({ symbol, price } = {}) {
    const sym = upper(symbol);
    if (!sym || !finite(price)) return [];
    const current = Number(price);
    const events = [];
    for (const signal of signals.filter(item => upper(item.symbol) === sym)) {
      const key = keyFor(signal);
      const previous = previousPrices.has(key) ? previousPrices.get(key) : finite(signal.price ?? signal.livePrice) ? Number(signal.price ?? signal.livePrice) : null;
      previousPrices.set(key, current);
      if (!finite(previous)) continue;
      const buy = ['BUY', 'BULLISH', 'LONG'].includes(upper(signal.side || signal.direction));
      const direction = buy ? 'UP' : 'DOWN';
      const zone = signal.entryZone || {};
      if (finite(zone.low) && finite(zone.high)) {
        const low = Math.min(Number(zone.low), Number(zone.high)), high = Math.max(Number(zone.low), Number(zone.high));
        const entered = (previous < low && current >= low && current <= high) || (previous > high && current <= high && current >= low)
          || (Math.min(previous, current) <= high && Math.max(previous, current) >= low && (previous < low && current > high || previous > high && current < low));
        if (entered && await emit(signal, 'ENTRY_ZONE_TOUCHED', current)) events.push('ENTRY_ZONE_TOUCHED');
      }
      if (crossed(previous, current, Number(signal.entry), direction) && await emit(signal, 'ENTRY_LEVEL_REACHED', current)) events.push('ENTRY_LEVEL_REACHED');
      for (const [field, eventType] of [['tp1','TP1_REACHED'],['tp2','TP2_REACHED'],['tp3','TP3_REACHED']]) {
        if (finite(signal[field]) && crossed(previous, current, Number(signal[field]), direction) && await emit(signal, eventType, current)) events.push(eventType);
      }
      const stopDirection = buy ? 'DOWN' : 'UP';
      if (crossed(previous, current, Number(signal.sl), stopDirection) && await emit(signal, 'SL_LEVEL_REACHED', current)) events.push('SL_LEVEL_REACHED');
      const invalidation = signal.invalidationPrice ?? signal.invalidationLevel;
      const invalidationDirection = buy ? 'DOWN' : 'UP';
      if (finite(invalidation) && crossed(previous, current, Number(invalidation), invalidationDirection)
        && await emit(signal, 'SETUP_INVALIDATED', current)) events.push('SETUP_INVALIDATED');
    }
    return events;
  }

  return { setSnapshot, onPriceTick, getDiagnostics: () => ({ activeSignals: signals.length, previousPriceBaselines: previousPrices.size, sentLifecycleEvents: sentEvents.size }) };
}
