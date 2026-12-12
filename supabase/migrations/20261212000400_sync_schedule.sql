-- Run the Google sync every 10 minutes.
-- The key the scheduler sends is generated here, inside the database's encrypted Vault: it never appears in files or git.
create extension if not exists pg_cron;
create extension if not exists pg_net;

do $$
begin
  if not exists (select 1 from vault.secrets where name = 'sync_key') then
    perform vault.create_secret(encode(extensions.gen_random_bytes(32), 'hex'), 'sync_key', 'Key the scheduler uses to call google-sync');
  end if;
end $$;

-- Lets the sync function check the key. Only the server role may call it.
create or replace function public.sync_key() returns text
language sql security definer set search_path = public as $$
  select decrypted_secret from vault.decrypted_secrets where name = 'sync_key';
$$;
revoke all on function public.sync_key() from public, anon, authenticated;
grant execute on function public.sync_key() to service_role;

select cron.unschedule('google-sync') where exists (select 1 from cron.job where jobname = 'google-sync');
select cron.schedule('google-sync', '*/10 * * * *', $job$
  select net.http_post(
    url := 'https://jxyttggtqcafavixsrqz.supabase.co/functions/v1/google-sync',
    headers := jsonb_build_object('content-type', 'application/json',
                                  'x-sync-key', (select decrypted_secret from vault.decrypted_secrets where name = 'sync_key')),
    body := '{}'::jsonb,
    timeout_milliseconds := 150000
  );
$job$);

-- Daily cleanup of intraday samples older than about 13 months.
select cron.unschedule('prune-samples') where exists (select 1 from cron.job where jobname = 'prune-samples');
select cron.schedule('prune-samples', '17 4 * * *', 'select public.prune_samples()');
