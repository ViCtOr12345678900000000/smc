# SMC UI reconstruction — migration summary

## Scope and architecture
- Replaced the former theme initialization with a single runtime theme bootstrap in `src/theme.js`, retaining the existing `data-smc-*` contract consumed by the application.
- Added a pre-paint theme bootstrap in `index.html` so the selected daily palette is applied before React mounts.
- Reworked the shared visual layer in `src/index.css` around centralized typography, spacing, radius, elevation, surface, semantic color, and 14-gradient tokens. Existing page components continue to consume the same API/state contracts.
- Rebuilt the appearance control as a native, keyboard-operable disclosure (`details/summary`) so the theme section stays compact until expanded.

## Pages and shared components covered by the shared design layer
- Overview / dual-system dashboard (`src/App.jsx`, `src/pages/DualSystemDashboard.jsx`)
- Live analysis and chart workspace (`src/App.jsx`, `src/components/ChartPanel.jsx`)
- Scanner and signal cards (`src/App.jsx`, `src/components/Scanner.jsx`, `src/components/QualityScore.jsx`)
- Alerts and notification center (`src/components/AlertBell.jsx`)
- Analytics (`src/components/Analytics.jsx`)
- History (`src/pages/HistoryPage.jsx`)
- Trade tracker (`src/pages/TradeTracker.jsx`)
- Backtesting (`src/pages/BacktestPage.jsx`)
- Optimization (`src/pages/OptimizationPage.jsx`)
- News (`src/pages/NewsPage.jsx`)
- Settings and appearance (`src/pages/SettingsPage.jsx`)
- Global shell: navigation, sidebar, mobile drawer, header, search, tables, inputs, buttons, badges, and responsive containers (`src/App.jsx`, `src/index.css`)

## Tokens created / standardized
- Typography: `--font-display`, `--font-body`, `--font-data`; Manrope, DM Sans, IBM Plex Mono, plus Playfair Display available for editorial accents.
- Spacing: `--space-1` through `--space-8`.
- Radii: `--radius-sm`, `--radius-md`, `--radius-lg`, `--radius-xl`.
- Elevation: `--elevation-1`, `--elevation-2`, `--elevation-3`.
- Gradients: `--gradient-1` through `--gradient-14`; semantic aliases `--gradient-primary`, `--gradient-warm`, `--gradient-cool`, `--gradient-success`, `--gradient-editorial`.
- Existing semantic surface tokens remain supported: `--smc-page`, `--smc-page-2`, `--smc-surface`, `--smc-surface-solid`, `--smc-border`, `--smc-text`, `--smc-muted`, `--smc-accent`, `--smc-accent-2`, `--smc-soft`, and `--smc-shadow`.

## Theme behavior
- A cryptographically randomized palette is chosen once per local calendar day and persisted in `localStorage` (`smc-v7-theme`, `smc-theme-day`).
- Light, Dark, System, and Therese appearance modes remain runtime-selectable and persisted (`smc-theme-mode`). Therese is an editorial palette preset.
- The active gradient is persisted (`smc-gradient-preset`); if no gradient exists, a random gradient is selected at bootstrap.

## Breaking markup changes
- The appearance panel now uses a `<details class="theme-disclosure">` wrapper and a `<summary>` trigger. No API or application data contract changes were made.
- Existing page markup and component APIs are intentionally retained to avoid disrupting business logic, route behavior, chart state, permissions, and API integrations.

## Verification
- A production build was attempted, but dependencies were not installed in the execution environment. `npm ci` timed out, so a successful Vite build could not be confirmed here. Run `npm ci && npm run build` in the project environment before deployment.
