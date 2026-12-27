-- Each person's time zone, saved by their own dashboard. The sync uses it for their dates, and
-- people they share with see their data on that clock. Covered by the existing row-level policies.
alter table public.user_settings add column if not exists timezone text;
