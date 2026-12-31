// Contrast guard: any text that would be hard to read against the colour behind it is switched to
// black or white, whichever reads better. Works on every screen, including legacy light surfaces.
const WCAG_MIN = 4.5;
const BLACK = { r: 0, g: 0, b: 0, a: 1 };
const WHITE = { r: 255, g: 255, b: 255, a: 1 };

function parse(color) {
  const m = String(color || '').match(/rgba?\(([^)]+)\)/);
  if (!m) return null;
  const p = m[1].split(/[\s,\/]+/).filter(Boolean).map(Number);
  return { r: p[0], g: p[1], b: p[2], a: p.length > 3 ? p[3] : 1 };
}
function luminance({ r, g, b }) {
  const f = v => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
}
function contrast(a, b) {
  const l1 = luminance(a), l2 = luminance(b);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}
function isDark() { return document.documentElement.classList.contains('smc-dark'); }
function backgroundBehind(el) {
  let node = el;
  while (node && node.nodeType === 1) {
    const c = parse(getComputedStyle(node).backgroundColor);
    if (c && c.a > 0.5) return c;
    node = node.parentElement;
  }
  return isDark() ? BLACK : WHITE;
}
function readableOn(bg) { return contrast(BLACK, bg) >= contrast(WHITE, bg) ? '#000000' : '#ffffff'; }
function hasOwnText(el) {
  for (const n of el.childNodes) if (n.nodeType === 3 && n.textContent.trim()) return true;
  return false;
}

function pass() {
  const els = document.body ? document.body.querySelectorAll('*') : [];
  for (const el of els) {
    // Put back any colour this guard changed last time, then re-check against the current background.
    if (el.dataset.cgOrig !== undefined) {
      el.style.color = el.dataset.cgOrig;
      delete el.dataset.cgOrig;
    }
    if (!hasOwnText(el) || el.closest('svg')) continue;
    const cs = getComputedStyle(el);
    if (cs.backgroundClip === 'text' || cs.webkitBackgroundClip === 'text') continue; // gradient text is intentional
    const fg = parse(cs.color);
    if (!fg) continue;
    const bg = backgroundBehind(el);
    if (contrast(fg, bg) >= WCAG_MIN) continue;
    el.dataset.cgOrig = el.style.color || '';
    el.style.setProperty('color', readableOn(bg), 'important');
  }
}

let timer = null;
function schedule() {
  clearTimeout(timer);
  timer = setTimeout(() => requestAnimationFrame(pass), 150);
}

export function startContrastGuard() {
  schedule();
  new MutationObserver(schedule).observe(document.body, { childList: true, subtree: true, characterData: true });
  new MutationObserver(schedule).observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
  window.addEventListener('resize', schedule);
}
