-- ArcherBot research library: official DLSU pages, chunked for full-text search.
-- Loaded with tools/dlsu-sources.mjs (dlsu.edu.ph blocks automated fetching, so
-- pages are collected by hand/agent and uploaded). Only the archerbot function
-- (service role) can read them.

create table if not exists public.dlsu_sources (
  id integer generated always as identity primary key,
  url text not null unique,
  title text not null,
  as_of text not null default '',
  loaded_at timestamptz not null default now()
);

create table if not exists public.dlsu_chunks (
  id integer generated always as identity primary key,
  source_id integer not null references public.dlsu_sources(id) on delete cascade,
  ord integer not null,
  heading text not null default '',
  body text not null,
  tsv tsvector generated always as (setweight(to_tsvector('english', heading), 'A') || to_tsvector('english', body)) stored
);
create index if not exists dlsu_chunks_tsv on public.dlsu_chunks using gin (tsv);
create index if not exists dlsu_chunks_source on public.dlsu_chunks (source_id, ord);

alter table public.dlsu_sources enable row level security;
alter table public.dlsu_chunks enable row level security;
revoke all on public.dlsu_sources from anon, authenticated;
revoke all on public.dlsu_chunks from anon, authenticated;

-- Ranked chunks for a plain-language query (any word may match; headings weigh more).
create or replace function public.dlsu_search(p_query text, p_limit integer default 6)
returns table (id integer, heading text, body text, url text, title text, as_of text, rank real)
language sql
stable
security definer
set search_path = public
as $$
  with q as (
    select to_tsquery('english', string_agg(quote_literal(lexeme) || ':*', ' | ')) as query
    from unnest(to_tsvector('english', left(p_query, 200))) as t(lexeme, positions, weights)
  )
  select c.id, c.heading, c.body, s.url, s.title, s.as_of, ts_rank_cd(c.tsv, q.query) as rank
  from dlsu_chunks c join dlsu_sources s on s.id = c.source_id, q
  where q.query is not null and c.tsv @@ q.query
  order by rank desc
  limit least(greatest(p_limit, 1), 12);
$$;

revoke execute on function public.dlsu_search(text, integer) from public, anon, authenticated;
grant execute on function public.dlsu_search(text, integer) to service_role;
grant select on public.dlsu_sources, public.dlsu_chunks to service_role;
