-- Per-user settings (daily goals). Each signed-in user can read and change only their own row.
create table if not exists public.user_settings (
  user_id    uuid primary key references auth.users (id) on delete cascade default auth.uid(),
  goals      jsonb not null default '{}',
  updated_at timestamptz not null default now()
);
alter table public.user_settings enable row level security;
drop policy if exists "own settings" on public.user_settings;
create policy "own settings" on public.user_settings for all
  using (auth.uid() = user_id) with check (auth.uid() = user_id);
grant select, insert, update on public.user_settings to authenticated;
grant select, insert, update, delete on public.user_settings to service_role;
revoke all on public.user_settings from anon;
