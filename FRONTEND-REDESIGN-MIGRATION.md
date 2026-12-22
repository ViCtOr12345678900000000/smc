# SMC Frontend UI Reconstruction

## Scope and preserved contracts
- Rebuilt the visual foundation with a token-driven design system while retaining the existing React page components, API client, hooks, state flows, event names, route identifiers, and backend data contracts.
- No trading-engine, signal scoring, risk-gate, persistence, or API behavior was intentionally changed.
- Existing routes retained: `/overview`, `/scanner`, `/workbench` (plus `/analysis` and `/live-analysis` aliases), `/signals`, `/dual-lab`, `/news`, `/backtest`, `/history`, `/tracker`, `/analytics`, and `/settings`.
- Exposed the already-present `OptimizationPage` at `/optimization` and added it to Intelligence navigation.

## Refactored UI surfaces
- Application shell: desktop navigation rail, responsive mobile drawer/navigation, sticky header, search field, session/feed indicators, alert entry point, and content frame (`src/App.jsx`).
- Overview: KPI tiles, signal summary, scanner shortlist, quick-pick controls, and empty states.
- Opportunity Scanner (`src/components/Scanner.jsx`): search, refresh, status tabs, independent Engine/Gemini cards, and no-results/error states.
- Market Workbench (`src/components/ChartPanel.jsx`): chart controls, timeframe controls, analysis panels, and signal detail presentation retain their existing data behavior.
- Signal Desk and signal-detail modal: cards, status badges, metrics, explanation and action treatment.
- Engine-vs-Gemini comparison (`src/pages/DualSystemDashboard.jsx`) and score panels (`src/components/QualityScore.jsx`).
- Macro & News (`src/pages/NewsPage.jsx`), Strategy Replay (`src/pages/BacktestPage.jsx`), Optimization Lab (`src/pages/OptimizationPage.jsx`), Trade Journal (`src/pages/HistoryPage.jsx`), Position Tracker (`src/pages/TradeTracker.jsx`), Performance (`src/components/Analytics.jsx`), and System Settings (`src/pages/SettingsPage.jsx`).
- Alert entry point (`src/components/AlertBell.jsx`) and global error boundary (`src/main.jsx`).

## Design tokens and behavior
- Replaced legacy stylesheet with `src/index.css` and centralized semantic tokens: `--smc-page`, `--smc-surface`, `--smc-border`, `--smc-text`, `--smc-muted`, `--smc-accent`, `--smc-soft`, radius and shadow tokens.
- Added 14 curated gradient tokens (`--gradient-1` through `--gradient-14`) plus semantic aliases (`--gradient-primary`, `--gradient-warm`, `--gradient-cool`, `--gradient-success`, `--gradient-editorial`). Settings includes a 14-swatch preview.
- Typography: Inter body/UI, Space Grotesk headings, JetBrains Mono metrics and tabular numbers.
- Added Light, Dark, System, and Therese modes; selected mode and gradient accent persist in localStorage.
- A deterministic pseudo-random palette selection is made once per local calendar day from the 14-palette library; the selected daily palette persists for that day. A head bootstrap applies it before React mounts to reduce FOUC.
- Added keyboard focus-visible treatments, reduced-motion handling, responsive table overflow, safe mobile spacing, and high-contrast semantic text/surface tokens.

## Breaking markup changes
- No public component props, route identifiers (existing routes), API contracts, or business-state structures were intentionally changed.
- Global appearance is no longer driven by the prior legacy palette utility overrides; components should use semantic `--smc-*` tokens and the gradient tokens for future styling.
- Added `/optimization` route for a page that existed in the source tree but was not previously reachable from the application navigation.

## Validation status
- Source tree and route/page inventory inspected; package installation did not complete within the available execution window, so `vite build`, browser visual QA, and automated accessibility/contrast measurement could not be run here. Please run `npm ci` and `npm run build` before deployment.
