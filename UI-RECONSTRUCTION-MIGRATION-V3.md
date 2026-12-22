# SMC Frontend Reconstruction V3 — Page-by-page redesign

## Scope
This iteration applies a consistent workspace architecture to every non-overview route, while retaining the existing data hooks, API calls, state, permissions, and trading contracts. The overview's V2 command-center layout is retained.

## Refactored routes
- Overview — retains the V2 Command Center composition.
- Opportunity Scanner — new workspace masthead and consistent scanner canvas.
- Market Workbench — new workspace masthead around chart, reaction zones, MTF, S/R and independent SMC breakdown panels.
- Signal Desk — new workspace masthead around live/testing/resolved signal views.
- Macro & News — new macro workspace masthead; existing event calendar and impact analysis retained.
- Engine vs Gemini — new comparison workspace masthead; independent ledgers and comparison calculations retained.
- Strategy Replay — new validation workspace masthead; replay controls, equity curve, grade breakdown and trade table retained.
- Optimization Lab — new research workspace masthead; robustness and scenario analysis retained.
- Trade Journal — new journal workspace masthead; existing history filters, resolution and record handling retained.
- Position Tracker — new position-management workspace masthead; existing manual restore and tracking workflows retained.
- Performance — new analytics workspace masthead; existing analytics calculations and charts retained.
- Settings — new configuration workspace masthead; existing settings, theme picker, risk and alert controls retained.

## Shared component changes
- Added `src/components/WorkspacePage.jsx`, a route-aware workspace frame with a unique eyebrow, title, description, responsive header and page content region.
- Applied the frame to Scanner, Workbench, Signal Desk, News, Dual System, Backtest, Optimization, History, Tracker, Analytics and Settings routes.
- Kept the persistent `NewsProtectionBanner` at the application shell level so it is visible across routes rather than only inside News.
- Restyled the persistent news status panel into distinct active, upcoming, clear and unknown states.

## Design tokens and styling
- Extended `src/index.css` with workspace surface, border, ink, muted, accent and responsive layout tokens.
- Added consistent masthead, content grid, card, table, form, focus, hover and mobile treatments.
- Added route-specific masthead surface treatments for News, Engine vs Gemini, Backtest/Optimization, Tracker/History, Settings and Signals.
- Existing 14 gradient tokens, theme presets, typography tokens and daily theme logic are retained.

## Business logic and limitations
- No API endpoint, signal calculation, scanner data contract, trade lifecycle, settings persistence, or permission logic was intentionally changed.
- News banner remains a frontend status indicator based on the calendar and saved `blockNewsMinutes` setting. It does not prove backend trade rejection; backend enforcement must be implemented and verified separately.
- Dependency installation timed out in this environment, so a Vite production build could not be completed. Run `npm ci` and `npm run build` in the deployment environment before release.

## Breaking markup changes
- Added a semantic `<section class="smc-page smc-page-{route}">` wrapper around each routed workspace and a nested heading/content structure.
- Existing page component markup remains nested inside the new wrapper; existing selectors and component props are preserved.
