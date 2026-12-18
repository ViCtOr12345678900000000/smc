# Institutional reaction-zone shortlist update

## What changed
- The 4H institutional reaction detector still evaluates its complete historical scan window and all qualifying bullish/bearish candidates.
- It now publishes up to the two strongest qualifying institutional origins per direction, ranked by confluence evidence (close-confirmed BOS, premium/discount alignment, fresh/unmitigated origin, adjacent FVG, displacement strength/efficiency). Recency breaks ties.
- Each published zone carries `confluenceScore` and `confluenceFactors`. This is an evidence-ranking aid, not a reversal probability or a trade signal.
- The Engine chart now draws only the selected institutional reaction zones: at most two bullish and two bearish. Duplicate generic reaction-registry overlays are no longer stacked on top.
- Each selected zone retains its upper boundary, midpoint, and lower boundary. Bullish remains blue; bearish remains red.
- The reaction-zone cards use the same selected institutional shortlist.
- Generic Engine zones, detection logic for other categories, Gemini's broader Engine zone map, Engine scoring, and the 15/20 threshold are not changed by this chart presentation update.

## Verification
- Backend regression suite: 27/27 passed.
- Backend Node test suite: 32/32 passed after adding the shortlist assertion.
- JSX/Vite production build and live Render/Vercel behaviour were not verified in this environment. This ZIP is not deployed.
