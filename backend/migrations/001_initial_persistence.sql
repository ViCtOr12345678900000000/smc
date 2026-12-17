CREATE TABLE IF NOT EXISTS pti_schema_migrations (
  version text PRIMARY KEY,
  applied_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS pti_opportunities (
  id text PRIMARY KEY,
  state text NOT NULL,
  candidate jsonb NOT NULL,
  lifecycle jsonb NOT NULL DEFAULT '{}'::jsonb,
  first_seen_at timestamptz NOT NULL,
  last_seen_at timestamptz NOT NULL,
  observations integer NOT NULL DEFAULT 1,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  last_metadata jsonb
);
CREATE INDEX IF NOT EXISTS pti_opportunities_state_last_seen_idx ON pti_opportunities (state, last_seen_at DESC);
CREATE TABLE IF NOT EXISTS pti_opportunity_events (
  event_id bigserial PRIMARY KEY,
  opportunity_id text NOT NULL REFERENCES pti_opportunities(id) ON DELETE CASCADE,
  event_type text NOT NULL,
  occurred_at timestamptz NOT NULL DEFAULT now(),
  payload jsonb NOT NULL DEFAULT '{}'::jsonb
);
CREATE INDEX IF NOT EXISTS pti_opportunity_events_opportunity_idx ON pti_opportunity_events (opportunity_id, event_id DESC);
CREATE INDEX IF NOT EXISTS pti_opportunity_events_time_idx ON pti_opportunity_events (occurred_at DESC);
