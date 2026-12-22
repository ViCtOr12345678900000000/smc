# SMC UI reconstruction — follow-up implementation

## This delivery changes
- Rebuilt the Overview / Command Center composition into a new editorial dashboard hierarchy: operational hero, metric rail, attention queue, market radar, and watchlist.
- Rebuilt the application shell styling: dark navigation rail, refined sticky command header, workspace spacing, card language, focus treatment, and responsive breakpoints.
- Added `src/components/NewsProtectionBanner.jsx`, mounted globally above every route so the news state is visible without opening the News page or manually refreshing.
- The banner refreshes the economic calendar and server settings every 60 seconds, evaluates the configured `blockNewsMinutes` window, displays active/upcoming/clear/unknown states, lists mapped instruments, and provides an explicit retry path.
- If calendar/settings retrieval fails, it displays **STATUS UNKNOWN** rather than incorrectly showing a green/clear state.
- Added `news-protection-*` and `overview-*` design classes and retained the existing 14 gradient tokens and runtime theme preferences.

## Existing route modules retained
The following route modules remain the source of their existing data and business logic; their common visual surfaces inherit the new global shell and token styling. They have not all received individual markup-level redesigns in this delivery and must not be described as fully reconstructed yet:
- `src/pages/NewsPage.jsx`
- `src/pages/Scanner` (shared component)
- `src/pages/BacktestPage.jsx`
- `src/pages/OptimizationPage.jsx`
- `src/pages/DualSystemDashboard.jsx`
- `src/pages/HistoryPage.jsx`
- `src/pages/TradeTracker.jsx`
- `src/pages/SettingsPage.jsx`
- `src/components/Analytics.jsx`
- `src/components/ChartPanel.jsx`
- Signal desk and live workbench sections in `src/App.jsx`

## Important safety distinction
The global banner is a frontend visibility/awareness layer. It does not prove that the backend blocks new trade entries. The banner explicitly labels this limitation. A backend-enforced news gate, instrument/currency impact resolution, and Telegram lockdown notifications require a separate backend implementation and verification.

## Build verification
The project build could not be run in this environment because the ZIP's `node_modules` entries are empty and `vite` is not installed (`npm run build` exits with `vite: not found`). Install dependencies with `npm ci` in the project directory, then run `npm run build` before deployment.
