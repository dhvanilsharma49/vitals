-- Signed-in users may read the tables; row-level security still limits them to their own rows.
-- Anonymous visitors get nothing. Writes happen only through the ingest/sync functions (service role).
grant usage on schema public to authenticated;
grant select on public.daily_metrics, public.samples, public.sleep_sessions to authenticated;
revoke all on public.daily_metrics, public.samples, public.sleep_sessions from anon;
