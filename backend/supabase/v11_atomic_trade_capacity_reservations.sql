-- V11: atomic, cross-instance publication capacity reservations.
create table if not exists public.smc_trade_capacity_reservations (
  reservation_id uuid primary key default gen_random_uuid(),
  opportunity_id text not null unique,
  trading_day date not null default (now() at time zone 'utc')::date,
  state text not null default 'RESERVED' check (state in ('RESERVED','RELEASED')),
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);
create index if not exists smc_trade_capacity_reservations_active_idx
  on public.smc_trade_capacity_reservations (trading_day, state, expires_at);
alter table public.smc_trade_capacity_reservations enable row level security;
revoke all on public.smc_trade_capacity_reservations from anon, authenticated;
grant select, insert, update on public.smc_trade_capacity_reservations to service_role;

create or replace function public.reserve_smc_trade_capacity(
  p_opportunity_id text, p_trades_today integer, p_open_positions integer,
  p_realized_loss_r numeric, p_max_daily_trades integer,
  p_max_open_positions integer, p_max_daily_loss_r numeric,
  p_lease_seconds integer default 180
) returns table(reservation_id uuid)
language plpgsql security definer set search_path = public
as $$
declare v_id uuid; v_pending integer; v_pending_open integer; v_day date := (now() at time zone 'utc')::date;
  v_db_trades integer := 0; v_db_open integer := 0; v_db_loss numeric := 0;
begin
  if coalesce(p_opportunity_id,'') = '' then raise exception 'Opportunity identity required'; end if;
  perform pg_advisory_xact_lock(hashtext('smc-trade-capacity:' || v_day::text));
  delete from public.smc_trade_capacity_reservations
   where state='RESERVED' and expires_at <= now();
  if exists(select 1 from public.smc_trade_capacity_reservations where opportunity_id=p_opportunity_id and state='RESERVED' and expires_at>now()) then
    return;
  end if;
  select count(*) into v_pending from public.smc_trade_capacity_reservations
   where trading_day=v_day and state='RESERVED' and expires_at>now();
  select count(*) into v_pending_open from public.smc_trade_capacity_reservations
   where state='RESERVED' and expires_at>now();
  select count(*) filter (where (created_at at time zone 'UTC')::date=v_day and upper(coalesce(result,status,'OPEN')) <> 'CANCELLED'),
         count(*) filter (where upper(coalesce(result,status,'OPEN'))='OPEN'),
         coalesce(abs(sum(case when (created_at at time zone 'UTC')::date=v_day and coalesce(pnl_r,0)<0 then pnl_r else 0 end)),0)
    into v_db_trades,v_db_open,v_db_loss from public.trades;
  if greatest(coalesce(p_trades_today,0),v_db_trades)+v_pending >= greatest(0,p_max_daily_trades)
     or greatest(coalesce(p_open_positions,0),v_db_open)+v_pending_open >= greatest(0,p_max_open_positions)
     or greatest(coalesce(p_realized_loss_r,0),v_db_loss) >= greatest(0,p_max_daily_loss_r) then
    return;
  end if;
  insert into public.smc_trade_capacity_reservations(opportunity_id,trading_day,state,expires_at)
   values(p_opportunity_id,v_day,'RESERVED',now()+make_interval(secs=>greatest(15,least(600,p_lease_seconds))))
   on conflict(opportunity_id) do update set trading_day=excluded.trading_day,state='RESERVED',expires_at=excluded.expires_at,created_at=now()
   where smc_trade_capacity_reservations.state='RELEASED' or smc_trade_capacity_reservations.expires_at<=now()
   returning smc_trade_capacity_reservations.reservation_id into v_id;
  if v_id is not null then return query select v_id; end if;
end;
$$;


create or replace function public.reserve_smc_trade_recovery_capacity(
  p_opportunity_id text, p_trades_today integer, p_open_positions integer,
  p_realized_loss_r numeric, p_max_daily_trades integer,
  p_max_open_positions integer, p_max_daily_loss_r numeric,
  p_lease_seconds integer default 180
) returns table(reservation_id uuid)
language plpgsql security definer set search_path=public as $$
declare v_id uuid;
begin
  perform pg_advisory_xact_lock(hashtext('smc-trade-capacity:' || ((now() at time zone 'utc')::date)::text));
  select r.reservation_id into v_id from public.smc_trade_capacity_reservations r
   where r.opportunity_id=p_opportunity_id and r.state='RESERVED' and r.expires_at>now();
  if v_id is not null then return query select v_id; return; end if;
  return query select * from public.reserve_smc_trade_capacity(p_opportunity_id,p_trades_today,p_open_positions,p_realized_loss_r,p_max_daily_trades,p_max_open_positions,p_max_daily_loss_r,p_lease_seconds);
end; $$;

create or replace function public.release_smc_trade_capacity(p_reservation_id uuid)
returns boolean language plpgsql security definer set search_path=public as $$
declare v_count integer;
begin
  update public.smc_trade_capacity_reservations set state='RELEASED'
   where reservation_id=p_reservation_id and state='RESERVED';
  get diagnostics v_count=row_count;
  return v_count=1;
end; $$;
revoke all on function public.reserve_smc_trade_capacity(text,integer,integer,numeric,integer,integer,numeric,integer) from public,anon,authenticated;
revoke all on function public.reserve_smc_trade_recovery_capacity(text,integer,integer,numeric,integer,integer,numeric,integer) from public,anon,authenticated;
grant execute on function public.reserve_smc_trade_recovery_capacity(text,integer,integer,numeric,integer,integer,numeric,integer) to service_role;
revoke all on function public.release_smc_trade_capacity(uuid) from public,anon,authenticated;
grant execute on function public.reserve_smc_trade_capacity(text,integer,integer,numeric,integer,integer,numeric,integer) to service_role;
grant execute on function public.release_smc_trade_capacity(uuid) to service_role;
