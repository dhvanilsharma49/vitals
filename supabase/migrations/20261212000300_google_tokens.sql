-- Google OAuth connection for the sync job. Server-only: no client role can read these tables.
create table if not exists public.google_connections (
  user_id        uuid primary key references auth.users (id) on delete cascade,
  refresh_token  text not null,
  scopes         text,
  connected_at   timestamptz not null default now(),
  last_sync_at   timestamptz,
  last_error     text,
  backfilled_to  date            -- oldest date already imported
);
alter table public.google_connections enable row level security;

-- One-time "state" values that tie a Google sign-in back to the dashboard user who started it.
create table if not exists public.oauth_states (
  state      text primary key,
  user_id    uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now()
);
alter table public.oauth_states enable row level security;

revoke all on public.google_connections, public.oauth_states from anon, authenticated;
grant select, insert, update, delete on public.google_connections, public.oauth_states to service_role;

-- What the dashboard may know about the connection (no tokens): exposed through a function.
create or replace function public.google_status()
returns table (connected boolean, connected_at timestamptz, last_sync_at timestamptz, last_error text, backfilled_to date)
language sql security definer set search_path = public as $$
  select true, connected_at, last_sync_at, last_error, backfilled_to
  from public.google_connections where user_id = auth.uid();
$$;
revoke all on function public.google_status() from public, anon;
grant execute on function public.google_status() to authenticated;
