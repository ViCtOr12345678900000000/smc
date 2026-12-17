// backend/services/chartImage.js
// PURE JS chart renderer — NO 'canvas' package needed.
// INTEGRATED v3: + CONFIRMED-only Entry / SL / TP1 / TP2
// TESTING / PENDING / WAITING draw zones + candles only — NO entry lines.
// Entry comes from OANDA candles + Gemini ONLY. Binance fallback only moves live price dot.

import zlib from 'node:zlib';

function encodePNG(width, height, rgb) {
  const raw = Buffer.alloc((width * 3 + 1) * height);
  for (let y = 0; y < height; y++) {
    const dst = y * (width * 3 + 1);
    raw[dst] = 0;
    raw.set(rgb.subarray(y * width * 3, (y + 1) * width * 3), dst + 1);
  }
  const compressed = zlib.deflateSync(raw);
  const chunk = (type, data) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length, 0);
    const typeBuf = Buffer.from(type);
    const crcData = Buffer.concat([typeBuf, data]);
    let crc = 0xffffffff;
    for (const b of crcData) { crc ^= b; for (let k = 0; k < 8; k++) crc = (crc & 1) ? (0xedb88320 ^ (crc >>> 1)) : (crc >>> 1); }
    crc = (crc ^ 0xffffffff) >>> 0;
    const crcBuf = Buffer.alloc(4); crcBuf.writeUInt32BE(crc, 0);
    return Buffer.concat([len, typeBuf, data, crcBuf]);
  };
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; ihdr[9] = 2; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  return Buffer.concat([sig, chunk('IHDR', ihdr), chunk('IDAT', compressed), chunk('IEND', Buffer.alloc(0))]);
}

// INTEGRATED FIX: was hexToRgb() called per pixel (720k parses / image). Now cached once.
const _rgbCache = new Map();
function hexToRgb(hex) {
  if (_rgbCache.has(hex)) return _rgbCache.get(hex);
  const h = hex.replace('#', '');
  const c = [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
  _rgbCache.set(hex, c);
  return c;
}

export function getPrimaryZoneChartCandles(candles = {}) {
  // Never substitute a lower timeframe for the primary 4H reaction-zone map.
  return Array.isArray(candles?.['4H']) ? candles['4H'].slice(-100) : [];
}

export function renderChartImage({ candles, zones = [], srZones = [], symbol = '', tf = '', livePrice = null, entryLines = null }) {
  const W = 1200, H = 600, PAD_L = 70, PAD_R = 20, PAD_T = 40, PAD_B = 30;
  const rgb = new Uint8Array(W * H * 3);
  const bg = hexToRgb('#FAF7F2');
  for (let i = 0; i < W * H; i++) { rgb[i * 3] = bg[0]; rgb[i * 3 + 1] = bg[1]; rgb[i * 3 + 2] = bg[2]; }

  const setPx = (x, y, color) => {
    x = Math.round(x); y = Math.round(y);
    if (x < 0 || x >= W || y < 0 || y >= H) return;
    const idx = (y * W + x) * 3;
    const c = hexToRgb(color);
    rgb[idx] = c[0]; rgb[idx + 1] = c[1]; rgb[idx + 2] = c[2];
  };
  const fillRect = (x0, y0, x1, y1, color) => {
    const c = hexToRgb(color);
    for (let y = Math.max(0, Math.floor(y0)); y < Math.min(H, Math.ceil(y1)); y++)
      for (let x = Math.max(0, Math.floor(x0)); x < Math.min(W, Math.ceil(x1)); x++) {
        const idx = (y * W + x) * 3;
        rgb[idx] = c[0]; rgb[idx + 1] = c[1]; rgb[idx + 2] = c[2];
      }
  };
  const hLine = (y, x0, x1, color, dash = false, thick = 1) => {
    for (let x = Math.floor(x0); x < Math.ceil(x1); x++) {
      if (dash && Math.floor(x / 6) % 2 === 1) continue;
      for (let t = 0; t < thick; t++) setPx(x, y + t, color);
    }
  };
  const vLine = (x, y0, y1, color) => {
    for (let y = Math.floor(y0); y < Math.ceil(y1); y++) setPx(x, y, color);
  };

  // INTEGRATED FIX: was entryLines drawn for any status (TESTING ideas looked like trades to Gemini).
  // Now CONFIRMED only. TESTING / PENDING / WAITING = zones + candles only.
  // Callers MUST pass entryLines.status — see note at bottom.
  const isConfirmed = String(entryLines?.status || '').toUpperCase() === 'CONFIRMED';
  const tradeLines = isConfirmed ? entryLines : null;

  // A fixed rolling window provides balanced structural context: enough 4H candles
  // to show the preceding impulse and latest swing without compressing the chart.
  const data = (candles || []).slice(-100);
  if (!data.length) return encodePNG(W, H, rgb);

  let lo = Infinity, hi = -Infinity;
  for (const c of data) { lo = Math.min(lo, Number(c.low)); hi = Math.max(hi, Number(c.high)); }
  // Keep every supplied Engine location visible even when it sits outside the candle window.
  for (const z of [...(Array.isArray(zones) ? zones : []), ...(Array.isArray(srZones) ? srZones : [])]) {
    if (Number.isFinite(Number(z?.low))) lo = Math.min(lo, Number(z.low));
    if (Number.isFinite(Number(z?.high))) hi = Math.max(hi, Number(z.high));
    if (Number.isFinite(Number(z?.price))) { lo = Math.min(lo, Number(z.price)); hi = Math.max(hi, Number(z.price)); }
  }
  const lastClose = livePrice ?? data[data.length - 1]?.close;
  if (lastClose) { lo = Math.min(lo, lastClose); hi = Math.max(hi, lastClose); }
  // Expand range to include Entry/SL/TP so they are never cut off — CONFIRMED only
  if (tradeLines) {
    for (const v of [tradeLines.entry, tradeLines.sl, tradeLines.tp1, tradeLines.tp2, tradeLines.entryZone?.low, tradeLines.entryZone?.high]) {
      if (Number.isFinite(Number(v))) { lo = Math.min(lo, Number(v)); hi = Math.max(hi, Number(v)); }
    }
  }
  const pad = (hi - lo) * 0.08 || 1; lo -= pad; hi += pad;
  const x = (i) => PAD_L + (i / Math.max(data.length - 1, 1)) * (W - PAD_L - PAD_R);
  const y = (p) => PAD_T + (1 - (p - lo) / (hi - lo)) * (H - PAD_T - PAD_B);

  // Primary mapped reaction zones — separate from OB/BB confluence zones.
  for (const z of zones) {
    if (!Number.isFinite(Number(z?.low)) || !Number.isFinite(Number(z?.high)) || Number(z.high) <= Number(z.low)) continue;
    const descriptor = `${z.direction || ''} ${z.side || ''} ${z.type || ''}`.toUpperCase();
    const bullish = /BULL|DEMAND|SUPPORT/.test(descriptor);
    const col = bullish ? '#D6E8D6' : '#F0D6D6';
    fillRect(PAD_L, y(Number(z.high)), W - PAD_R, y(Number(z.low)), col);
    hLine(y(Number(z.high)), PAD_L, W - PAD_R, bullish ? '#579657' : '#B96A6A', true, 2);
    hLine(y(Number(z.low)), PAD_L, W - PAD_R, bullish ? '#579657' : '#B96A6A', true, 2);
  }
  // Engine S/R lines and bands
  for (const z of srZones) {
    const level = Number.isFinite(Number(z?.price)) ? Number(z.price) : null;
    if (level !== null) hLine(y(level), PAD_L, W - PAD_R, /RESISTANCE/i.test(String(z.type)) ? '#C27A7A' : '#7AA87A', true, 2);
    else if (Number.isFinite(Number(z?.low)) && Number.isFinite(Number(z?.high))) {
      const resistance = /RESISTANCE|BEAR|SUPPLY/i.test(String(z.type || z.direction || ''));
      fillRect(PAD_L, y(Number(z.high)), W - PAD_R, y(Number(z.low)), resistance ? '#F7E7E7' : '#E8F2E8');
      hLine(y(Number(z.high)), PAD_L, W - PAD_R, resistance ? '#C27A7A' : '#7AA87A', true);
      hLine(y(Number(z.low)), PAD_L, W - PAD_R, resistance ? '#C27A7A' : '#7AA87A', true);
    }
  }
  // Grid
  for (let g = 0; g <= 4; g++) hLine(PAD_T + g * ((H - PAD_T - PAD_B) / 4), PAD_L, W - PAD_R, '#E8E0D3');

  // ENTRY ZONE BAND — CONFIRMED only, drawn UNDER candles
  if (tradeLines?.entryZone?.low && tradeLines?.entryZone?.high) {
    const isBuy = String(tradeLines.side || '').toUpperCase() === 'BUY';
    const zoneCol = isBuy ? '#B8E6B8' : '#F5C6C6';
    fillRect(PAD_L, y(tradeLines.entryZone.high), W - PAD_R, y(tradeLines.entryZone.low), zoneCol);
  }

  // Candles
  const cw = Math.max(2, (W - PAD_L - PAD_R) / data.length * 0.6);
  data.forEach((c, i) => {
    const up = c.close >= c.open;
    const col = up ? '#5A7A5A' : '#8E3B3B';
    vLine(x(i), y(c.high), y(c.low), col);
    const top = y(Math.max(c.open, c.close));
    const bot = y(Math.min(c.open, c.close));
    fillRect(x(i) - cw / 2, top, x(i) + cw / 2, Math.max(bot, top + 1), col);
  });

  // ENTRY / SL / TP LINES — CONFIRMED only, drawn ON TOP, thick
  if (tradeLines?.entry != null) {
    const isBuy = String(tradeLines.side || '').toUpperCase() === 'BUY';
    hLine(y(tradeLines.entry), PAD_L, W - PAD_R, isBuy ? '#1E7A1E' : '#D97A00', false, 3);
    if (tradeLines.sl != null) hLine(y(tradeLines.sl), PAD_L, W - PAD_R, '#C00000', false, 3);
    if (tradeLines.tp1 != null) hLine(y(tradeLines.tp1), PAD_L, W - PAD_R, '#1A4FD6', true, 2);
    if (tradeLines.tp2 != null) hLine(y(tradeLines.tp2), PAD_L, W - PAD_R, '#1A4FD6', true, 2);
    // INTEGRATED FIX: was no labels — Gemini had to guess which line was which.
    // Now right-edge tags, distinct shapes: ENTRY = wide block, SL = tall block, TP = small block.
    // Pure-JS renderer has no font, so shape + colour is the label. Prompt must say: green/orange thick = ENTRY, red thick = SL, blue dashed = TP.
    fillRect(W - PAD_R - 22, y(tradeLines.entry) - 6, W - PAD_R, y(tradeLines.entry) + 6, isBuy ? '#1E7A1E' : '#D97A00');
    if (tradeLines.sl != null) fillRect(W - PAD_R - 14, y(tradeLines.sl) - 10, W - PAD_R, y(tradeLines.sl) + 10, '#C00000');
    if (tradeLines.tp1 != null) fillRect(W - PAD_R - 10, y(tradeLines.tp1) - 4, W - PAD_R, y(tradeLines.tp1) + 4, '#1A4FD6');
    if (tradeLines.tp2 != null) fillRect(W - PAD_R - 10, y(tradeLines.tp2) - 4, W - PAD_R, y(tradeLines.tp2) + 4, '#1A4FD6');
  }

  // Live price line
  if (lastClose) {
    const isFallback = tradeLines?.priceSource === 'BINANCE-FALLBACK' || tradeLines?.priceSource === 'BINANCE FALLBACK' || entryLines?.priceSource === 'BINANCE-FALLBACK' || entryLines?.priceSource === 'BINANCE FALLBACK';
    hLine(y(lastClose), PAD_L, W - PAD_R, isFallback ? '#E67E00' : '#1A1815', true, 2);
    fillRect(W - PAD_R - 2, y(lastClose) - 8, W - 2, y(lastClose) + 8, isFallback ? '#E67E00' : '#1A1815');
  }

  // INTEGRATED FIX: legend blocks top-left, so Gemini can map colours without text.
  // Order top→bottom: ENTRY (green/orange), SL (red), TP (blue), LIVE (black/orange)
  if (tradeLines?.entry != null) {
    const isBuy = String(tradeLines.side || '').toUpperCase() === 'BUY';
    fillRect(PAD_L + 8, PAD_T + 4, PAD_L + 28, PAD_T + 14, isBuy ? '#1E7A1E' : '#D97A00');
    fillRect(PAD_L + 8, PAD_T + 18, PAD_L + 28, PAD_T + 28, '#C00000');
    fillRect(PAD_L + 8, PAD_T + 32, PAD_L + 28, PAD_T + 42, '#1A4FD6');
    fillRect(PAD_L + 8, PAD_T + 46, PAD_L + 28, PAD_T + 56, '#1A1815');
  }

  return encodePNG(W, H, rgb);
}
