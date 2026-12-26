-- Sends the evening message at 20:00 in Vietnam (13:00 UTC). The address is
-- this project's own function.
create extension if not exists pg_cron;
create extension if not exists pg_net;

create function private.call_telegram(route text) returns bigint language sql set search_path = '' as $$
  select net.http_post(
    url := 'https://lpczohppzuscxbogtqql.supabase.co/functions/v1/telegram/' || route,
    headers := jsonb_build_object('content-type', 'application/json',
      'x-cron-secret', (select value from private.config where key = 'cron_secret')),
    body := '{}'::jsonb,
    timeout_milliseconds := 60000)
$$;

select cron.schedule('telegram-evening', '0 13 * * *', $$ select private.call_telegram('evening') $$);
