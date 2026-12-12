-- The ingest/sync functions write with the service role.
grant usage on schema public to service_role;
grant select, insert, update, delete on public.daily_metrics, public.samples, public.sleep_sessions to service_role;
