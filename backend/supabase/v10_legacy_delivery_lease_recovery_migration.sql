-- V10: make legacy V8/V9 SENDING deliveries reclaimable after V9 lease columns exist.
-- Additive and idempotent. V7, V8 and V9 are intentionally left unchanged.
-- A non-NULL lease is preserved (it may belong to a currently active worker).

alter table public.smc_signal_publications
  add column if not exists telegram_lease_owner text,
  add column if not exists telegram_lease_token bigint not null default 0,
  add column if not exists telegram_lease_until timestamptz,
  add column if not exists website_lease_owner text,
  add column if not exists website_lease_token bigint not null default 0,
  add column if not exists website_lease_until timestamptz;

-- Legacy SENDING rows predate channel lease-expiry fields. Mark only NULL leases
-- expired so claim_smc_delivery can safely reclaim them. Preserve owner, token,
-- last_error and all existing delivery/publication history fields.
update public.smc_signal_publications
set telegram_lease_until = now() - interval '1 second',
    updated_at = now()
where telegram_state = 'SENDING'
  and telegram_lease_until is null;

update public.smc_signal_publications
set website_lease_until = now() - interval '1 second',
    updated_at = now()
where website_state = 'SENDING'
  and website_lease_until is null;

create index if not exists smc_signal_publications_legacy_lease_recovery_v10_idx
  on public.smc_signal_publications (telegram_state, telegram_lease_until, website_state, website_lease_until);
