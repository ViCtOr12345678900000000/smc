// PURE JS chart renderer — NO 'canvas' package needed.
// Old version used `canvas` (native C++). That breaks on Windows + Render.
// This version draws pixels in memory + encodes PNG with Node's built-in zlib.
// Gemini accepts PNG fine. No npm install needed.

import zlib from 'node:zlib';

// --- PNG encoder (pure JS) ---
function encodePNG(width, height, rgb) {
  // rgb = Uint8Array(width*height*3)
  const raw = Buffer.alloc((width * 3 + 1) * height);
  for (let y = 0; y < height; y++) {
    const dst = y * (width * 3 + 1);
    raw[dst] = 0; // filter: none
    rgb.copy(raw, dst + 1, y * width * 3, (y + 1) * width * 3);
  }
  const compressed = zlib.deflateSync(raw);
  const chunk = (type, data) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length, 0);
    const typeBuf = Buffer.from(type);
    const crcData = Buffer.concat([typeBuf, data]);
    // CRC32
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

function hexToRgb(hex) {
  const h = hex.replace('#', '');
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
}

export function renderChartImage({ candles, zones = [], srZones = [], symbol = '', tf = '', livePrice = null }) {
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
    for (let y = Math.max(0, Math.floor(y0)); y < Math.min(H, Math.ceil(y1)); y++)
      for (let x = Math.max(0, Math.floor(x0)); x < Math.min(W, Math.ceil(x1)); x++) setPx(x, y, color);
  };
  const hLine = (y, x0, x1, color, dash = false) => {
    for (let x = Math.floor(x0); x < Math.ceil(x1); x++) {
      if (dash && Math.floor(x / 6) % 2 === 1) continue;
      setPx(x, y, color);
    }
  };
  const vLine = (x, y0, y1, color) => {
    for (let y = Math.floor(y0); y < Math.ceil(y1); y++) setPx(x, y, color);
  };

  const data = (candles || []).slice(-100);
  if (!data.length) return encodePNG(W, H, rgb);

  let lo = Infinity, hi = -Infinity;
  for (const c of data) { lo = Math.min(lo, c.low); hi = Math.max(hi, c.high); }
  const lastClose = livePrice ?? data[data.length - 1]?.close;
  if (lastClose) { lo = Math.min(lo, lastClose); hi = Math.max(hi, lastClose); }
  const pad = (hi - lo) * 0.08 || 1; lo -= pad; hi += pad;
  const x = (i) => PAD_L + (i / Math.max(data.length - 1, 1)) * (W - PAD_L - PAD_R);
  const y = (p) => PAD_T + (1 - (p - lo) / (hi - lo)) * (H - PAD_T - PAD_B);

  // Zones (OB) — light fills
  for (const z of zones) {
    if (!z.low || !z.high) continue;
    const col = z.type === 'Bullish' ? '#D6E8D6' : '#F0D6D6';
    fillRect(PAD_L, y(z.high), W - PAD_R, y(z.low), col);
  }
  // SR lines
  for (const z of srZones) {
    if (!z.price) continue;
    hLine(y(z.price), PAD_L, W - PAD_R, z.type === 'RESISTANCE' ? '#C27A7A' : '#7AA87A', true);
  }
  // Grid
  for (let g = 0; g <= 4; g++) hLine(PAD_T + g * ((H - PAD_T - PAD_B) / 4), PAD_L, W - PAD_R, '#E8E0D3');

  // Candles
  const cw = Math.max(2, (W - PAD_L - PAD_R) / data.length * 0.6);
  data.forEach((c, i) => {
    const up = c.close >= c.open;
    const col = up ? '#5A7A5A' : '#8E3B3B';
    vLine(x(i), y(c.high), y(c.low), col);
    fillRect(x(i) - cw / 2, y(Math.max(c.open, c.close)), x(i) + cw / 2, Math.max(y(Math.min(c.open, c.close)) + 1, y(Math.max(c.open, c.close)) + 1), col);
  });

  // Live price line
  if (lastClose) {
    hLine(y(lastClose), PAD_L, W - PAD_R, '#1A1815', true);
    // Live price marker block on right
    fillRect(W - PAD_R - 2, y(lastClose) - 8, W - 2, y(lastClose) + 8, '#1A1815');
  }

  // NOTE: No text rendering in pure-JS PNG (would need a font lib).
  // Gemini doesn't need the title text — it reads price action + zones + live line.
  // Symbol / TF are already in the text prompt, so nothing is lost.
  return encodePNG(W, H, rgb);
}