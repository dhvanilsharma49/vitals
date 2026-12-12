-- Remember when Google says the refresh token expires (Testing-mode apps: 7 days; published apps: no expiry).
alter table public.google_connections add column if not exists refresh_expires_at timestamptz;

drop function if exists public.google_status();
create function public.google_status()
returns table (connected boolean, connected_at timestamptz, last_sync_at timestamptz, last_error text, backfilled_to date, refresh_expires_at timestamptz)
language sql security definer set search_path = public as $$
  select true, connected_at, last_sync_at, last_error, backfilled_to, refresh_expires_at
  from public.google_connections where user_id = auth.uid();
$$;
revoke all on function public.google_status() from public, anon;
grant execute on function public.google_status() to authenticated;
