# SMC-MAIN White Screen & React Router Fix

## Changes
- Confirmed the app already uses `react-router-dom` v6.30.1 and `BrowserRouter` in `src/main.jsx`.
- Kept `BrowserRouter` as the single router provider; `App.jsx` uses `useLocation` and `useNavigate` for URL-driven navigation.
- Added legacy route aliases `/analysis` and `/live-analysis` that open the Live Analysis page. The canonical route remains `/workbench`.
- Added a React error boundary so render-time errors show a diagnostic screen instead of an unexplained blank page.
- Added startup error reporting in `index.html` for uncaught boot errors and rejected promises while the React root is still empty.
- Added a theme-color meta tag.
- Preserved the existing Vercel SPA rewrite (`vercel.json`) so direct URL refreshes resolve to `index.html`.

## Verification
- Confirmed `react-router-dom` is in `package.json` and `package-lock.json`.
- Confirmed `BrowserRouter` wraps `<App />` exactly once.
- Confirmed Vercel has a catch-all rewrite to `/index.html`.
- JSON parsing checks passed for `package.json` and `vercel.json`.
- A full Vite production build could not be run in this environment because dependencies were not installed (`vite: not found`). Run `npm ci && npm run build` before deployment.
- No live Vercel browser test or mobile-device test has been performed.

## Deployment
Deploy the full ZIP to the same Vercel project. If the blank page persists, the new diagnostic screen should expose the actual frontend error instead of showing an empty page.
