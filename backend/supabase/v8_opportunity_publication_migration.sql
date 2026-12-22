-- V8: cross-origin opportunity deduplication and durable delivery recovery.
-- Safe to run more than once. Existing V7 publication rows are preserved.

alter table public.smc_signal_publications
  add column if not exists opportunity_id text,
  add column if not exists timeframe text,
  add column if not exists payload jsonb,
  add column if not exists publication_state text not null default 'CLAIMED',
  add column if not exists telegram_state text not null default 'PENDING',
  add column if not exists website_state text not null default 'PENDING',
  add column if not exists last_error text,
  add column if not exists updated_at timestamptz not null default now(),
  add column if not exists published_at timestamptz,
  add column if not exists delivered_at timestamptz;

-- Keep legacy rows and give each a unique, deterministic identity. New ENGINE/GEMINI
-- rows use the shared opportunity fingerprint calculated by the backend.
update public.smc_signal_publications
set opportunity_id = coalesce(opportunity_id, 'LEGACY-' || md5(signal_origin || '|' || signal_id))
where opportunity_id is null;

alter table public.smc_signal_publications alter column opportunity_id set not null;
create unique index if not exists smc_signal_publications_opportunity_uidx
  on public.smc_signal_publications (opportunity_id);
create index if not exists smc_signal_publications_recovery_idx
  on public.smc_signal_publications (publication_state, telegram_state, website_state, claimed_at);

alter table public.smc_signal_publications enable row level security;
revoke all on table public.smc_signal_publications from anon, authenticated;
grant select, insert, update on table public.smc_signal_publications to service_role;
