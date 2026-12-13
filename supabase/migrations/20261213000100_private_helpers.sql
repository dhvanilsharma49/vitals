-- Keep the sharing helpers out of the public API (security advisor): policies use them, clients never call them.
create schema if not exists private;
revoke all on schema private from public, anon;
grant usage on schema private to authenticated, service_role;

create or replace function private.my_confirmed_email()
returns text language sql stable security definer set search_path = '' as $$
  select lower(email) from auth.users where id = auth.uid() and email_confirmed_at is not null;
$$;
create or replace function private.can_view(owner uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select owner = auth.uid() or exists (
    select 1 from public.shares s where s.owner_id = owner and s.viewer_email = private.my_confirmed_email());
$$;
revoke all on function private.my_confirmed_email() from public, anon;
revoke all on function private.can_view(uuid) from public, anon;
grant execute on function private.my_confirmed_email() to authenticated;
grant execute on function private.can_view(uuid) to authenticated;

drop policy if exists "viewer sees shares" on public.shares;
create policy "viewer sees shares" on public.shares for select using (viewer_email = (select private.my_confirmed_email()));
drop policy if exists "viewer leaves shares" on public.shares;
create policy "viewer leaves shares" on public.shares for delete using (viewer_email = (select private.my_confirmed_email()));

drop policy if exists "owner or shared" on public.daily_metrics;
drop policy if exists "owner or shared" on public.samples;
drop policy if exists "owner or shared" on public.sleep_sessions;
drop policy if exists "shared settings read" on public.user_settings;
create policy "owner or shared" on public.daily_metrics  for select using (private.can_view(user_id));
create policy "owner or shared" on public.samples        for select using (private.can_view(user_id));
create policy "owner or shared" on public.sleep_sessions for select using (private.can_view(user_id));
create policy "shared settings read" on public.user_settings for select using (private.can_view(user_id));

create or replace function public.profile_status(owner uuid)
returns table (connected boolean, last_sync_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select true, last_sync_at from public.google_connections where user_id = owner and private.can_view(owner);
$$;

drop function if exists public.can_view(uuid);
drop function if exists public.my_confirmed_email();
