-- V9: recoverable publication phases and fencing-token protected workers.
-- Additive migration: never edits V7/V8 so already-applied migrations remain valid.
alter table public.smc_signal_publications
  add column if not exists history_state text not null default 'PENDING',
  add column if not exists lease_owner text,
  add column if not exists lease_token bigint not null default 0,
  add column if not exists lease_until timestamptz,
  add column if not exists telegram_lease_owner text,
  add column if not exists telegram_lease_token bigint not null default 0,
  add column if not exists telegram_lease_until timestamptz,
  add column if not exists website_lease_owner text,
  add column if not exists website_lease_token bigint not null default 0,
  add column if not exists website_lease_until timestamptz;

update public.smc_signal_publications
set history_state = case when publication_state in ('PUBLISHED','DELIVERY_PENDING','DELIVERY_COMPLETE') then 'RECORDED' else history_state end
where history_state = 'PENDING';

create index if not exists smc_signal_publications_recovery_v9_idx
  on public.smc_signal_publications (publication_state, lease_until, claimed_at);

create or replace function public.claim_smc_publication_recovery(p_opportunity_id text, p_lease_seconds integer default 120)
returns setof public.smc_signal_publications
language sql security definer set search_path = public
as $$
  update public.smc_signal_publications
  set lease_owner = gen_random_uuid()::text,
      lease_token = lease_token + 1,
      lease_until = now() + make_interval(secs => greatest(10, least(900, p_lease_seconds))),
      updated_at = now()
  where opportunity_id = p_opportunity_id
    and publication_state in ('CLAIMED','HISTORY_FAILED','PUBLISHED','DELIVERY_PENDING')
    and (lease_until is null or lease_until < now())
  returning *;
$$;

create or replace function public.claim_smc_delivery(
  p_opportunity_id text, p_channel text, p_stale_after_seconds integer default 120
) returns table(lease_owner text, lease_token bigint)
language plpgsql security definer set search_path = public
as $$
declare v_owner text := gen_random_uuid()::text; v_token bigint;
begin
  if p_channel = 'telegram' then
    update public.smc_signal_publications
    set telegram_state = 'SENDING', telegram_lease_owner = v_owner,
        telegram_lease_token = telegram_lease_token + 1,
        telegram_lease_until = now() + make_interval(secs => greatest(10, least(900, p_stale_after_seconds))), updated_at = now()
    where opportunity_id = p_opportunity_id
      and (telegram_state in ('PENDING','FAILED') or (telegram_state = 'SENDING' and telegram_lease_until < now()))
    returning telegram_lease_token into v_token;
  elsif p_channel = 'website' then
    update public.smc_signal_publications
    set website_state = 'SENDING', website_lease_owner = v_owner,
        website_lease_token = website_lease_token + 1,
        website_lease_until = now() + make_interval(secs => greatest(10, least(900, p_stale_after_seconds))), updated_at = now()
    where opportunity_id = p_opportunity_id
      and (website_state in ('PENDING','FAILED') or (website_state = 'SENDING' and website_lease_until < now()))
    returning website_lease_token into v_token;
  else
    raise exception 'Unsupported publication channel: %', p_channel;
  end if;
  if v_token is not null then return query select v_owner, v_token; end if;
end;
$$;

create or replace function public.update_smc_publication_fenced(
  p_opportunity_id text, p_lease_kind text, p_lease_owner text,
  p_lease_token bigint, p_patch jsonb
) returns boolean
language plpgsql security definer set search_path = public
as $$
declare v_count integer;
begin
  if p_lease_kind = 'publication' then
    update public.smc_signal_publications set
      publication_state = coalesce(p_patch->>'publication_state', publication_state),
      history_state = coalesce(p_patch->>'history_state', history_state),
      published_at = coalesce((p_patch->>'published_at')::timestamptz, published_at),
      delivered_at = coalesce((p_patch->>'delivered_at')::timestamptz, delivered_at),
      last_error = case when p_patch ? 'last_error' then p_patch->>'last_error' else last_error end,
      updated_at = now()
    where opportunity_id = p_opportunity_id and lease_owner = p_lease_owner
      and lease_token = p_lease_token and lease_until > now();
  elsif p_lease_kind = 'telegram' then
    update public.smc_signal_publications set
      telegram_state = coalesce(p_patch->>'telegram_state', telegram_state),
      last_error = case when p_patch ? 'last_error' then p_patch->>'last_error' else last_error end,
      updated_at = now()
    where opportunity_id = p_opportunity_id and telegram_lease_owner = p_lease_owner
      and telegram_lease_token = p_lease_token and telegram_lease_until > now();
  elsif p_lease_kind = 'website' then
    update public.smc_signal_publications set
      website_state = coalesce(p_patch->>'website_state', website_state),
      last_error = case when p_patch ? 'last_error' then p_patch->>'last_error' else last_error end,
      updated_at = now()
    where opportunity_id = p_opportunity_id and website_lease_owner = p_lease_owner
      and website_lease_token = p_lease_token and website_lease_until > now();
  else
    raise exception 'Unsupported lease kind: %', p_lease_kind;
  end if;
  get diagnostics v_count = row_count;
  return v_count = 1;
end;
$$;

revoke all on function public.claim_smc_publication_recovery(text, integer) from public, anon, authenticated;
revoke all on function public.claim_smc_delivery(text, text, integer) from public, anon, authenticated;
revoke all on function public.update_smc_publication_fenced(text, text, text, bigint, jsonb) from public, anon, authenticated;
grant execute on function public.claim_smc_publication_recovery(text, integer) to service_role;
grant execute on function public.claim_smc_delivery(text, text, integer) to service_role;
grant execute on function public.update_smc_publication_fenced(text, text, text, bigint, jsonb) to service_role;
