# SMC Frontend Reconstruction V4–V6 (combined delivery)

## Scope delivered

This combined pass applies the V4, V5 and V6 work in one package rather than asking the user to install three sequential archives.

### Changed files
- `index.html` — adds Google Fonts preconnects and the Manrope, DM Sans, IBM Plex Mono and Playfair Display font families.
- `src/App.jsx` — adds route-specific page class names to the main workspace so each route can be targeted by the new design system; existing route logic and data flows remain intact.
- `src/index.css` — adds the dark institutional-terminal design layer, spacing/surface/typography treatments, 14 named gradients, responsive behaviour, focus treatment, reduced-motion support, redesigned overview hero styling, global table/form treatment and News page styles.
- `src/components/NewsProtectionBanner.jsx` — replaces the previous simple banner logic with a live event countdown, 10-minute event warning, configured protection-window countdown, active-window state, and explicit unknown state when calendar/settings cannot be verified.
- `src/pages/NewsPage.jsx` — reconstructs the News page as a macro-event monitor with next-event hero/countdown, event summary, Gemini impact cards, event ledger and per-event countdowns. Refreshes calendar data every five minutes and ticks countdowns every second.
- `UI-RECONSTRUCTION-MIGRATION-V4-V6.md` — this migration note.

## News timer behaviour
- All event timestamps are interpreted by JavaScript `Date` and displayed in West Africa Time (WAT).
- The News page shows a live countdown for the next scheduled event and each event in the calendar.
- A 10-minute warning state is shown when a future high-impact event is ten minutes or less away.
- The global banner uses `blockNewsMinutes` (defaulting to 30 when absent) as the configured before/after event window. During that window it displays a countdown until the configured window ends.
- If the calendar or settings cannot be loaded, the banner displays `STATUS UNKNOWN`; it does not claim protection is clear.

## Important safety/logic boundary
The countdown and banner are frontend visibility features. The code still does not prove that the backend rejects new signal/trade entries during a news window. The banner explicitly communicates this boundary. Backend enforcement must be implemented and verified separately before describing this as an operational trade lockout. Instrument/currency mapping is currently the existing frontend mapping and should be reviewed against the broker's full symbol universe and calendar currency semantics.

## Pages / components
- Overview: existing command-centre structure retained; hero and shared visual language restyled.
- Scanner, Live Analysis, Signals, Engine vs Gemini, Backtesting, Optimization, Trade History, Trade Tracker, Analytics, Settings: receive the new shared terminal surface, typography, table, form, responsive and route-specific styling layer. Their existing page-specific data logic and markup are retained in this pass; not every internal chart/form/widget has been rewritten from scratch.
- News: page markup rebuilt in this pass.
- Global navigation/header and global news banner: restyled through shared shell selectors and updated banner component.

## Tokens introduced
`--gradient-1` through `--gradient-14`, `--gradient-primary`, `--gradient-calm`, `--font-display`, `--font-body`, `--font-mono`, `--ink`, `--muted`, `--line`, `--surface`, `--surface-2`, `--canvas`, `--accent`.

## Breaking markup changes
- Main workspace now includes `page-{route}` class names.
- News page uses new `.news-*` component classes and new page structure.
- News protection banner adds `.news-countdown` and imminent/pre-lockdown visual states.
- Existing page component exports and API function contracts are unchanged.

## Verification
- ZIP integrity is checked after packaging.
- Production build could not be run in this environment because dependency installation timed out and Vite is not available in the working directory. Run `npm install` followed by `npm run build` before deployment.
