import { useEffect, useRef, useState } from 'react';

// Parses numbers such as 28, "+6.39R", "56%" or "-1.05R". Anything else is shown as given.
function parse(value) {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return { signed: value, plus: false, suffix: '', dec: Number.isInteger(value) ? 0 : 2 };
  }
  const m = typeof value === 'string' ? value.match(/^([+-]?)(\d+(?:\.\d+)?)(.*)$/) : null;
  if (!m) return null;
  const num = parseFloat(m[2]);
  return { signed: m[1] === '-' ? -num : num, plus: m[1] === '+', suffix: m[3], dec: (m[2].split('.')[1] || '').length };
}

function format(p, v) {
  return `${p.plus && v >= 0 ? '+' : ''}${v.toFixed(p.dec)}${p.suffix}`;
}

// Renders a stat value and rolls it from the previous value to the new one, like a counter landing on its number.
export function RollingValue({ value, duration = 700 }) {
  const parsed = parse(value);
  const last = useRef(0);
  const [shown, setShown] = useState(() => (parsed ? format(parsed, 0) : String(value ?? '—')));

  useEffect(() => {
    if (!parsed) { setShown(String(value ?? '—')); return undefined; }
    const reduce = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (reduce) { last.current = parsed.signed; setShown(String(value)); return undefined; }
    const from = last.current;
    const to = parsed.signed;
    const start = performance.now();
    let raf;
    const tick = now => {
      const t = Math.min(1, (now - start) / duration);
      const eased = 1 - Math.pow(1 - t, 3);
      if (t >= 1) { last.current = to; setShown(String(value)); return; }
      setShown(format(parsed, from + (to - from) * eased));
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value, duration]);

  return shown;
}
