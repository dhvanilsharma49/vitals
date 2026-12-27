-- Run this once in Supabase: SQL Editor → New query → paste → Run.

-- One row per day of totals and daily readings.
create table if not exists public.daily_metrics (
  user_id     uuid not null references auth.users (id) on delete cascade,
  date        date not null,
  steps       integer,
  active_kcal integer,
  active_min  integer,
  resting_hr  integer,
  hrv         integer,          -- ms (RMSSD)
  hr_zones    jsonb,            -- minutes per 5-bpm band, e.g. {"60": 410, "65": 220}
  hr_peak     integer,          -- highest heart rate of the day
  source      text,
  updated_at  timestamptz not null default now(),
  primary key (user_id, date)
);

-- Intraday samples: 'steps' (count in the interval) and 'heart_rate' (bpm).
create table if not exists public.samples (
  user_id uuid not null references auth.users (id) on delete cascade,
  metric  text not null check (metric in ('steps', 'heart_rate')),
  ts      timestamptz not null,
  value   numeric not null,
  source  text,
  primary key (user_id, metric, ts)
);
create index if not exists samples_recent on public.samples (user_id, ts desc);

-- One row per sleep session; stages = [{stage: awake|rem|light|deep, start, end}].
create table if not exists public.sleep_sessions (
  user_id  uuid not null references auth.users (id) on delete cascade,
  id       text not null,
  start_ts timestamptz not null,
  end_ts   timestamptz not null,
  stages   jsonb not null default '[]',
  source   text,
  primary key (user_id, id)
);

-- Private by default: each signed-in user can read only their own rows.
-- Writes come from the ingest/sync functions, which use the service role and bypass RLS.
alter table public.daily_metrics  enable row level security;
alter table public.samples        enable row level security;
alter table public.sleep_sessions enable row level security;

drop policy if exists "own rows" on public.daily_metrics;
drop policy if exists "own rows" on public.samples;
drop policy if exists "own rows" on public.sleep_sessions;
create policy "own rows" on public.daily_metrics  for select using (auth.uid() = user_id);
create policy "own rows" on public.samples        for select using (auth.uid() = user_id);
create policy "own rows" on public.sleep_sessions for select using (auth.uid() = user_id);

-- Turn on live updates for the dashboard.
alter publication supabase_realtime add table public.daily_metrics, public.samples, public.sleep_sessions;

-- Keep intraday samples (5-minute heart rate, hourly steps) for about 13 months.
create or replace function public.prune_samples() returns void language sql as $$
  delete from public.samples where ts < now() - interval '400 days';
$$;

-- Signed-in users may read (RLS limits them to their own rows); anonymous visitors get nothing.
grant usage on schema public to authenticated;
grant select on public.daily_metrics, public.samples, public.sleep_sessions to authenticated;
revoke all on public.daily_metrics, public.samples, public.sleep_sessions from anon;
-- The ingest/sync functions write with the service role.
grant usage on schema public to service_role;
grant select, insert, update, delete on public.daily_metrics, public.samples, public.sleep_sessions to service_role;

-- Each person's time zone, saved by their own dashboard. The sync uses it for their dates, and
-- people they share with see their data on that clock. Covered by the existing row-level policies.
alter table public.user_settings add column if not exists timezone text;
