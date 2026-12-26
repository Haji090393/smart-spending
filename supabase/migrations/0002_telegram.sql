-- Telegram: which alerts a person wants, their linked chat, and the one-time
-- codes that link it.

alter table public.settings
  add column alert_evening boolean not null default true,
  add column alert_limits boolean not null default true,
  add column alert_supplies boolean not null default true,
  add column alert_weekly boolean not null default true;

-- Written only by the telegram function. The person can see and remove theirs.
create table public.telegram_accounts (
  user_id uuid primary key references auth.users on delete cascade,
  chat_id bigint not null unique,
  last_evening date,
  created_at timestamptz not null default now()
);

create table public.telegram_codes (
  code text primary key default replace(gen_random_uuid()::text, '-', ''),
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  expires_at timestamptz not null default now() + interval '15 minutes'
);
create index telegram_codes_by_user on public.telegram_codes (user_id);

alter table public.telegram_accounts enable row level security;
alter table public.telegram_codes enable row level security;
revoke all on public.telegram_accounts, public.telegram_codes from anon, authenticated;
grant select, delete on public.telegram_accounts to authenticated;
grant select, insert (user_id) on public.telegram_codes to authenticated;
create policy "see own" on public.telegram_accounts for select to authenticated using ((select auth.uid()) = user_id);
create policy "remove own" on public.telegram_accounts for delete to authenticated using ((select auth.uid()) = user_id);
create policy "see own" on public.telegram_codes for select to authenticated using ((select auth.uid()) = user_id);
create policy "create own" on public.telegram_codes for insert to authenticated with check ((select auth.uid()) = user_id);

grant select, insert, update, delete on
  public.settings, public.labels, public.spendings, public.favourites, public.supplies,
  public.telegram_accounts, public.telegram_codes to service_role;

-- A random secret that proves a request to the function comes from this
-- database's own schedule.
create schema private;
create table private.config (key text primary key, value text not null);
insert into private.config values ('cron_secret', gen_random_uuid()::text || gen_random_uuid()::text);

create function public.is_cron_secret(candidate text) returns boolean
  language sql stable security definer set search_path = ''
  as $$ select exists (select from private.config where key = 'cron_secret' and value = candidate) $$;
revoke execute on function public.is_cron_secret from public, anon, authenticated;
grant execute on function public.is_cron_secret to service_role;
