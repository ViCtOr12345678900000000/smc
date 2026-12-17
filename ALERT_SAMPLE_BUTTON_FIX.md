# Alert Bell — Send Sample Setup fix

## Changes
- `src/components/AlertBell.jsx`: replaced the obsolete unauthenticated `GET /api/test-setup` call with the shared `fetchTestSetup()` API helper; added a disabled/loading state, duplicate-click protection, and visible success/error feedback.
- `src/lib/api.js`: made local settings parsing resilient to malformed localStorage JSON and surfaced backend error messages; verifies the response explicitly reports `ok: true`.

## Verification
- `node --check src/lib/api.js` passed.
- Confirmed the backend route `POST /api/settings/sample-setup` exists in `backend/routes/settings.js` and accepts Telegram credentials from the request body or saved settings/environment.
- Frontend production build was not run because dependencies are not installed in this environment. Live Telegram delivery was not tested because it requires the user's configured bot token/chat ID and a running backend.
