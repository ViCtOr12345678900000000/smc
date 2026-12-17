# PTI V0.7 — Gemini Intelligence

## Responsibility
Gemini is an independent contextual analyst. It interprets supplied deterministic evidence, develops bullish and bearish theses, challenges the proposed direction, reviews supplied reaction-zone evidence, and identifies missing information and invalidation conditions.

## Explicit authority boundaries
- Gemini does not calculate or publish win probabilities.
- Gemini does not create entry, stop-loss, or take-profit prices.
- Gemini does not invent candle data, market structure, zones, or news.
- Gemini does not authorize, publish, or execute trades.
- A successful Gemini response is an analytical report only.

## API
- `GET /api/gemini/status` — reports configuration state without exposing credentials.
- `POST /api/gemini/analyse` — accepts a JSON object containing instrument, timeframe context, verified market facts, candidate details, evidence references, and known limitations.

Example request body:
```json
{
  "instrument": "XAUUSD",
  "timeframe_context": "4H, 1H, 15M",
  "market_facts": {"last_completed_candle": "2026-12-17T12:00:00Z"},
  "structure": {},
  "regime": {},
  "opportunity_candidates": [],
  "reaction_zones": {"bullish": [], "bearish": []},
  "probability_research": {"status": "NOT_ESTIMABLE"},
  "evidence_references": [],
  "known_data_limitations": []
}
```

## Configuration
Set `GEMINI_API_KEY` and optionally `GEMINI_MODEL` in the backend environment. The default model is `gemini-2.5-flash`. Never commit `.env` or API credentials. Without a key, the endpoint returns `NOT_CONFIGURED`; it does not silently substitute a fallback analysis.

## Failure handling
Provider errors, empty responses, malformed JSON, and schema failures are returned as explicit failures. Callers must not treat these as completed analysis. Do not retry in a tight loop; use bounded retries with backoff at the scanner layer.

## Validation status
Unit tests use mocked provider responses. They validate request/response handling and authority boundaries, not live Gemini availability, market-analysis quality, or trading profitability. Live integration requires a configured key and end-to-end verification.
