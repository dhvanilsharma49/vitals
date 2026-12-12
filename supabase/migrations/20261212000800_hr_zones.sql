-- Per-day heart-rate histogram for strain: minutes spent in each 5-bpm band (key = band's lower bpm),
-- from Google's 5-minute averages, plus the day's highest reading (used to learn max heart rate).
alter table public.daily_metrics add column if not exists hr_zones jsonb;
alter table public.daily_metrics add column if not exists hr_peak integer;
-- Re-import the past year once so older days get their histogram too.
update public.google_connections set backfilled_to = null;
