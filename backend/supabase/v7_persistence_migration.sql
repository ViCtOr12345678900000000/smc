-- V7 persistence foundation. Safe to run more than once.
-- Keeps the existing public.trades table and its imported rows untouched.

create table if not exists public.smc_kv (
  key text primary key,
  value jsonb not null,
  updated_at timestamptz not null default now()
);

create index if not exists smc_kv_updated_at_idx
  on public.smc_kv (updated_at desc);

-- The backend uses the Supabase secret/service-role key only on the server.
-- service_role bypasses RLS; explicit grants make REST access predictable.
grant usage on schema public to service_role;
grant select, insert, update, delete on table public.smc_kv to service_role;

-- Enable RLS to prevent anon/authenticated clients from reading application state.
alter table public.smc_kv enable row level security;
revoke all on table public.smc_kv from anon, authenticated;

-- Existing trades table is deliberately not altered by this migration.
-- Existing imported trade records remain intact.
