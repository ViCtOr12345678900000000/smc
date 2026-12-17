export const THEME_KEY = 'smc-v7-theme';
export const THEME_IDS = [
  'aurora', 'ivory', 'arctic', 'sage', 'rose', 'classic-white', 'classic-black',
  'carbon-slate', 'crimson-circuit', 'copper-dusk', 'solar-flare', 'ocean-depth', 'violet-nebula', 'sandstone-pro',
];

function lagosDateKey(date = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Lagos', year: 'numeric', month: '2-digit', day: '2-digit' }).format(date);
}
function hash(value) {
  let h = 2166136261;
  for (let i = 0; i < value.length; i += 1) { h ^= value.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}
export function getDailyThemeId(date = new Date()) {
  const key = lagosDateKey(date);
  const previous = new Date(`${key}T12:00:00+01:00`);
  previous.setDate(previous.getDate() - 1);
  const previousKey = lagosDateKey(previous);
  const todayIndex = hash(`smc-theme:${key}`) % THEME_IDS.length;
  const previousIndex = hash(`smc-theme:${previousKey}`) % THEME_IDS.length;
  return THEME_IDS[todayIndex === previousIndex ? (todayIndex + 1) % THEME_IDS.length : todayIndex];
}
