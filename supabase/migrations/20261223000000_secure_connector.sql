-- 1. Google connect: the PKCE secret for each attempt, so a code only works with the attempt that started it.
delete from public.oauth_states;
alter table public.oauth_states add column if not exists code_verifier text;

-- 2. New health data: workouts, meals, drinks, ECG results, rhythm alerts and body measurements.
create table if not exists public.health_records (
  user_id    uuid not null references auth.users (id) on delete cascade,
  kind       text not null check (kind in ('workout','meal','drink','ecg','rhythm_alert','spo2','breathing_rate','skin_temp','vo2_max','weight','body_fat','blood_glucose','body_temp')),
  id         text not null,
  ts         timestamptz not null,
  end_ts     timestamptz,
  data       jsonb not null default '{}',
  updated_at timestamptz not null default now(),
  primary key (user_id, kind, id)
);
create index if not exists health_records_recent on public.health_records (user_id, kind, ts desc);
alter table public.health_records enable row level security;
-- Owner only, on purpose: people you share the dashboard with do NOT get this data.
drop policy if exists "owner only" on public.health_records;
create policy "owner only" on public.health_records for select to authenticated using ((select auth.uid()) = user_id);
revoke all on public.health_records from anon, authenticated;
grant select on public.health_records to authenticated;
grant select, insert, update, delete on public.health_records to service_role;

-- 3. A connector sign-in (it carries a client_id) can only be used through the connector. It can't read or change
--    tables directly. "restrictive" means this must pass in addition to every other rule.
do $$
declare t text;
begin
  foreach t in array array['daily_metrics','samples','sleep_sessions','user_settings','shares','health_records'] loop
    execute format('drop policy if exists "no connector tokens" on public.%I', t);
    execute format('create policy "no connector tokens" on public.%I as restrictive for all to authenticated
      using ((select auth.jwt() ->> ''client_id'') is null) with check ((select auth.jwt() ->> ''client_id'') is null)', t);
  end loop;
end $$;
