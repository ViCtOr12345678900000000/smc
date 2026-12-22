-- Durable candle cache. Safe to run repeatedly; does not modify smc_kv or trades.
create table if not exists public.smc_candles (
  symbol text not null,
  timeframe text not null,
  candle_time timestamptz not null,
  open double precision not null,
  high double precision not null,
  low double precision not null,
  close double precision not null,
  volume double precision not null default 0,
  complete boolean not null default true,
  updated_at timestamptz not null default now(),
  constraint smc_candles_symbol_tf_time_pk primary key (symbol, timeframe, candle_time)
);
create index if not exists smc_candles_lookup_idx
  on public.smc_candles (symbol, timeframe, candle_time desc);

alter table public.smc_candles enable row level security;
revoke all on table public.smc_candles from anon, authenticated;
grant usage on schema public to service_role;
grant select, insert, update, delete on table public.smc_candles to service_role;

-- Batch upsert forming/new candles and prune older rows atomically per symbol/timeframe.
create or replace function public.upsert_smc_candles(p_rows jsonb, p_keep integer default 1000)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  inserted_count integer := 0;
begin
  insert into public.smc_candles
    (symbol, timeframe, candle_time, open, high, low, close, volume, complete, updated_at)
  select upper(x.symbol), lower(x.timeframe), x.candle_time::timestamptz,
         x.open, x.high, x.low, x.close, coalesce(x.volume, 0), coalesce(x.complete, true), now()
  from jsonb_to_recordset(p_rows) as x(
    symbol text, timeframe text, candle_time text, open double precision,
    high double precision, low double precision, close double precision,
    volume double precision, complete boolean, updated_at timestamptz
  )
  where x.symbol is not null and x.timeframe is not null and x.candle_time is not null
  on conflict (symbol, timeframe, candle_time) do update set
    open = excluded.open, high = excluded.high, low = excluded.low,
    close = excluded.close, volume = excluded.volume, complete = excluded.complete,
    updated_at = now();

  get diagnostics inserted_count = row_count;

  with ranked as (
    select symbol, timeframe, candle_time,
           row_number() over (partition by symbol, timeframe order by candle_time desc) as rn
    from public.smc_candles
    where (symbol, timeframe) in (
      select distinct upper(x.symbol), lower(x.timeframe)
      from jsonb_to_recordset(p_rows) as x(symbol text, timeframe text)
    )
  )
  delete from public.smc_candles c
  using ranked r
  where c.symbol = r.symbol and c.timeframe = r.timeframe
    and c.candle_time = r.candle_time and r.rn > greatest(1, least(coalesce(p_keep, 1000), 1000));

  return inserted_count;
end;
$$;
revoke all on function public.upsert_smc_candles(jsonb, integer) from public, anon, authenticated;
grant execute on function public.upsert_smc_candles(jsonb, integer) to service_role;
