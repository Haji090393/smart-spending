-- The balance a person read in their bank's own app, for when a notification
-- never came, and accounts that send none, such as savings or an e-wallet.
create table public.balance_entries (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  app text check (char_length(app) <= 40), -- an account that has notifications
  account text check (char_length(account) <= 4),
  name text check (char_length(name) between 1 and 40), -- an account that has none
  amount bigint not null check (amount between 0 and 100000000000),
  created_at timestamptz not null default now(),
  check ((app is null) <> (name is null))
);
create index balance_entries_by_user on public.balance_entries (user_id, created_at desc);
alter table public.balance_entries enable row level security;
revoke all on public.balance_entries from anon, authenticated;
grant select, insert, delete on public.balance_entries to authenticated;
grant select, insert, update, delete on public.balance_entries to service_role;
create policy "own rows" on public.balance_entries for all to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

-- As in 0007, and what the person entered counts until a newer notification.
create or replace view public.balances with (security_invoker = true) as
  select n.user_id, n.app, n.account, coalesce(e.amount, n.balance) as balance, n.placed_at,
    coalesce(e.created_at, n.created_at) as created_at, null::text as name, e.id is not null as entered
  from (
    select distinct on (user_id, app, account) user_id, app, account, balance, placed_at, created_at
    from public.payments where balance is not null order by user_id, app, account, placed_at desc
  ) n
  left join lateral (
    select b.id, b.amount, b.created_at from public.balance_entries b
    where b.user_id = n.user_id and b.app = n.app and b.account is not distinct from n.account and b.created_at > n.created_at
    order by b.created_at desc limit 1
  ) e on true
  union all
  (select distinct on (b.user_id, b.name) b.user_id, b.name, null, b.amount, b.created_at, b.created_at, b.name, true
    from public.balance_entries b where b.name is not null order by b.user_id, b.name, b.created_at desc);
