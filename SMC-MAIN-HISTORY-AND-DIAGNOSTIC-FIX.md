# SMC-MAIN — History Journal & Frontend Diagnostic Update

## Changes
- Reworked `src/pages/HistoryPage.jsx` into a responsive trading journal with consistent typography, compact performance metrics, a date-filtering calendar, clear outcome distribution, status/result filters, and individual trade cards.
- Preserved the existing history API operations: refresh, mark win/loss, move to break-even, cancel, delete, and duplicate cleanup.
- Preserved pending-trade warnings and the existing risk-multiple calculation approach.
- Hardened history response normalization so null or unexpected API payload shapes do not crash the page.
- Updated `src/main.jsx` error boundary to display the actual error message separately from the JavaScript stack and React component stack, and added a copy-diagnostic action including route and browser details.
- React Router remains in place and unchanged; `BrowserRouter` still wraps the application exactly once.

## Important diagnostic limitation
The supplied screenshot contains a minified JavaScript stack but does not show the underlying exception message or a source map. It proves that a React render error is being caught; it does not identify the exact failing component. This update makes the next failure report actionable, but the original runtime exception cannot honestly be declared fixed from that screenshot alone.

## Validation
- Full Vite production build was not completed in this environment because dependency installation did not finish.
- Live Vercel deployment and browser runtime testing remain outstanding.
