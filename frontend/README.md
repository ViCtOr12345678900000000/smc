# PTI Frontend

React/Vite dashboard for Probability Trading Intelligence V2.3.

## Development

1. Start the backend on port 4000.
2. In this directory run `npm install` then `npm run dev`.
3. Vite proxies `/api` requests to `http://localhost:4000` by default.
4. Override the development API target with `VITE_DEV_API_TARGET` if required.

## Production

Build with `npm run build`. When frontend and backend share an origin, the dashboard uses relative `/api` routes and requires no API URL variable. If hosted separately, set `VITE_API_BASE_URL` at build time to the backend origin.

The dashboard is signal-only. Scanner controls operate the backend scanner; no live broker execution is exposed. It does not synthesize market prices, probabilities, or opportunity records.
