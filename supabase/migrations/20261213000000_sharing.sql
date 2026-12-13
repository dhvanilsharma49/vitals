-- Sharing: an account owner can let another person (by email) view their health data, read-only.
-- Only the owner creates a share; either side can end it. Access is checked in the database (RLS),
-- so a viewer can read the owner's rows only while the share exists.

create table if not exists public.shares (
  owner_id    uuid not null references auth.users (id) on delete cascade,
  viewer_email text not null check (viewer_email = lower(viewer_email) and viewer_email like '%_@_%'),
  owner_email text not null default lower(auth.jwt() ->> 'email'),
  owner_name  text check (char_length(owner_name) <= 40),   -- how the owner appears to the viewer
  created_at  timestamptz not null default now(),
  primary key (owner_id, viewer_email)
);
alter table public.shares enable row level security;

-- The owner manages their own shares.
drop policy if exists "owner manages shares" on public.shares;
create policy "owner manages shares" on public.shares for all
  using (owner_id = (select auth.uid()))
  -- owner_email must be the owner's real email, so a viewer always knows who is sharing
  with check (owner_id = (select auth.uid()) and owner_email = lower((select auth.jwt()) ->> 'email'));

-- A viewer sees, and may remove, shares addressed to their confirmed email.
create or replace function public.my_confirmed_email()
returns text language sql stable security definer set search_path = '' as $$
  select lower(email) from auth.users where id = auth.uid() and email_confirmed_at is not null;
$$;
revoke all on function public.my_confirmed_email() from public, anon;
grant execute on function public.my_confirmed_email() to authenticated;

drop policy if exists "viewer sees shares" on public.shares;
create policy "viewer sees shares" on public.shares for select
  using (viewer_email = (select public.my_confirmed_email()));
drop policy if exists "viewer leaves shares" on public.shares;
create policy "viewer leaves shares" on public.shares for delete
  using (viewer_email = (select public.my_confirmed_email()));

grant select, insert, update, delete on public.shares to authenticated;
grant select, insert, update, delete on public.shares to service_role;
revoke all on public.shares from anon;

-- True for your own data, or for data someone has shared with your confirmed email.
create or replace function public.can_view(owner uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select owner = auth.uid() or exists (
    select 1 from public.shares s
    where s.owner_id = owner and s.viewer_email = public.my_confirmed_email());
$$;
revoke all on function public.can_view(uuid) from public, anon;
grant execute on function public.can_view(uuid) to authenticated;

-- Health data: readable by the owner and the people they share with (still never writable by either:
-- only the server sync writes).
drop policy if exists "own rows" on public.daily_metrics;
drop policy if exists "own rows" on public.samples;
drop policy if exists "own rows" on public.sleep_sessions;
drop policy if exists "owner or shared" on public.daily_metrics;
drop policy if exists "owner or shared" on public.samples;
drop policy if exists "owner or shared" on public.sleep_sessions;
create policy "owner or shared" on public.daily_metrics  for select using (public.can_view(user_id));
create policy "owner or shared" on public.samples        for select using (public.can_view(user_id));
create policy "owner or shared" on public.sleep_sessions for select using (public.can_view(user_id));

-- Viewers can read the owner's goals (scores like sleep and strain use them), not change them.
drop policy if exists "shared settings read" on public.user_settings;
create policy "shared settings read" on public.user_settings for select using (public.can_view(user_id));

-- Sync status of a profile you can view (connection health only, never tokens).
create or replace function public.profile_status(owner uuid)
returns table (connected boolean, last_sync_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select true, last_sync_at from public.google_connections
  where user_id = owner and public.can_view(owner);
$$;
revoke all on function public.profile_status(uuid) from public, anon;
grant execute on function public.profile_status(uuid) to authenticated;
