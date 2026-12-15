-- ArcherBot backend tables. Only the archerbot Edge Function (service role)
-- touches these: RLS is on with no policies, and anon/authenticated have no grants.

create table if not exists public.archerbot_usage (
  bucket text not null,
  window_start timestamptz not null,
  hits integer not null default 0,
  primary key (bucket, window_start)
);
alter table public.archerbot_usage enable row level security;
revoke all on public.archerbot_usage from anon, authenticated;

-- One row per model call, for watching usage and spend (no message content).
create table if not exists public.archerbot_calls (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  tier text not null,
  model text,
  ms integer,
  ok boolean not null,
  cost numeric,
  error text
);
alter table public.archerbot_calls enable row level security;
revoke all on public.archerbot_calls from anon, authenticated;
create index if not exists archerbot_calls_at on public.archerbot_calls (at desc);

-- Counts one request against every limit; returns '' when allowed, otherwise
-- the name of the limit that was hit.
create or replace function public.archerbot_take(p_install text, p_ip text)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  t timestamptz := now();
  burst timestamptz := date_bin('10 minutes', t, timestamptz '2000-01-01');
  day timestamptz := date_trunc('day', t);
  n integer;
begin
  insert into archerbot_usage as u (bucket, window_start, hits) values ('install10:' || left(p_install, 64), burst, 1)
    on conflict (bucket, window_start) do update set hits = u.hits + 1 returning hits into n;
  if n > 20 then return 'burst'; end if;

  insert into archerbot_usage as u (bucket, window_start, hits) values ('install:' || left(p_install, 64), day, 1)
    on conflict (bucket, window_start) do update set hits = u.hits + 1 returning hits into n;
  if n > 150 then return 'daily'; end if;

  insert into archerbot_usage as u (bucket, window_start, hits) values ('ip:' || left(p_ip, 64), day, 1)
    on conflict (bucket, window_start) do update set hits = u.hits + 1 returning hits into n;
  if n > 400 then return 'daily'; end if;

  if random() < 0.02 then delete from archerbot_usage where window_start < t - interval '3 days'; end if;
  return '';
end $$;

-- Global daily cap on PAID model calls (keeps spend predictable). True = allowed.
create or replace function public.archerbot_take_paid(p_limit integer)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare n integer;
begin
  insert into archerbot_usage as u (bucket, window_start, hits) values ('paid', date_trunc('day', now()), 1)
    on conflict (bucket, window_start) do update set hits = u.hits + 1 returning hits into n;
  return n <= p_limit;
end $$;

revoke execute on function public.archerbot_take(text, text) from public, anon, authenticated;
revoke execute on function public.archerbot_take_paid(integer) from public, anon, authenticated;
grant execute on function public.archerbot_take(text, text) to service_role;
grant execute on function public.archerbot_take_paid(integer) to service_role;
