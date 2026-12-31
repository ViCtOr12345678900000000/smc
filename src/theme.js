// Two appearances only: Light and Dark. Auto switches to dark from 18:00 to 06:00 device time.
const isEvening = () => { const h = new Date().getHours(); return h >= 18 || h < 6; };
let autoTimer = null;
export function applyTheme() {
  try {
    const stored = localStorage.getItem('smc-theme-mode');
    const mode = ['light', 'dark', 'auto'].includes(stored) ? stored : 'auto';
    const root = document.documentElement;
    root.dataset.smcTheme = 'light';
    root.dataset.smcMode = mode;
    const sync = () => {
      const dark = mode === 'dark' || (mode === 'auto' && isEvening());
      root.classList.toggle('smc-dark', dark);
      syncTone();
    };
    sync();
    clearInterval(autoTimer);
    autoTimer = mode === 'auto' ? setInterval(sync, 60000) : null;
  } catch {}
}
export function syncTone() {
  try { const root = document.documentElement; root.dataset.smcTone = root.classList.contains('smc-dark') ? 'dark' : 'light'; } catch {}
}
