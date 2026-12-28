-- Clearer types, spending on other people, and a budget for each month.

-- Paid for someone else: it counts in the Giving wallet and keeps its label.
alter table public.spendings add column given boolean not null default false;
alter table public.wallets add column giving boolean not null default false;
update public.wallets w set giving = true from public.objectives o
  where o.id = w.objective_id and o.kind = 'personal' and w.name = 'Giving' and w.kind = 'spend';

-- The names people see. Spending, favourites and limits follow the label's id.
create function pg_temp.rename_label(old_name text, new_name text, kinds text[]) returns void language sql as $$
  update public.labels l set name = new_name
    from public.wallets w join public.objectives o on o.id = w.objective_id
    where w.id = l.wallet_id and l.name = old_name and o.kind = any (kinds)
      and not exists (select from public.labels x where x.wallet_id = l.wallet_id and x.name = new_name)
$$;
create function pg_temp.add_label(wallet_name text, new_name text, is_fixed boolean, kinds text[]) returns void language sql as $$
  insert into public.labels (user_id, wallet_id, name, fixed, position)
    select w.user_id, w.id, new_name, is_fixed, (select coalesce(max(l.position), -1) + 1 from public.labels l where l.user_id = w.user_id)
    from public.wallets w join public.objectives o on o.id = w.objective_id
    where w.name = wallet_name and w.kind = 'spend' and o.kind = any (kinds)
    on conflict (user_id, wallet_id, name) do nothing
$$;

-- Personal gets a Food wallet after Essentials, as Family already has.
update public.wallets w set position = w.position + 1
  from public.wallets e join public.objectives o on o.id = e.objective_id
  where o.kind = 'personal' and e.name = 'Essentials' and e.kind = 'spend' and w.objective_id = o.id and w.position > e.position
    and not exists (select from public.wallets f where f.objective_id = o.id and f.name = 'Food');
insert into public.wallets (user_id, objective_id, name, position)
  select e.user_id, e.objective_id, 'Food', e.position + 1
  from public.wallets e join public.objectives o on o.id = e.objective_id
  where o.kind = 'personal' and e.name = 'Essentials' and e.kind = 'spend'
    and not exists (select from public.wallets f where f.objective_id = o.id and f.name = 'Food');
update public.labels l set wallet_id = f.id
  from public.wallets e join public.objectives o on o.id = e.objective_id
    join public.wallets f on f.objective_id = o.id and f.name = 'Food' and f.kind = 'spend'
  where o.kind = 'personal' and e.name = 'Essentials' and l.wallet_id = e.id and l.name in ('Food & drink', 'Groceries')
    and not exists (select from public.labels x where x.wallet_id = f.id and x.name = l.name);

update public.wallets w set name = 'Wellbeing' from public.objectives o
  where o.id = w.objective_id and o.kind in ('personal', 'family') and w.name = 'Health' and w.kind = 'spend'
    and not exists (select from public.wallets x where x.objective_id = o.id and x.name = 'Wellbeing');

select pg_temp.rename_label('Food & drink', 'Eating out', '{personal,family}');
select pg_temp.rename_label('Laundry & home', 'Home supplies', '{personal,family}');
select pg_temp.rename_label('Bills', 'Home bills', '{personal,family}');
select pg_temp.rename_label('Medicine', 'Medical', '{personal,family}');
select pg_temp.rename_label('Health', 'Medical', '{personal,family}');
select pg_temp.rename_label('Gym', 'Fitness', '{personal,family}');
select pg_temp.add_label('Food', 'Cafés & bars', false, '{personal,family}');
select pg_temp.add_label('Wellbeing', 'Self-care', false, '{personal,family}');
select pg_temp.add_label('Wellbeing', 'Medical', false, '{personal,family}');
select pg_temp.add_label('Wellbeing', 'Fitness', false, '{personal,family}');
select pg_temp.add_label('Essentials', 'Phone', true, '{personal}');
select pg_temp.add_label('Essentials', 'Subscriptions', true, '{personal}');
select pg_temp.add_label('Home', 'Phone', true, '{family}');
select pg_temp.add_label('Home', 'Subscriptions', true, '{family}');
-- A check-up label that was never used is now part of Medical.
delete from public.labels l using public.wallets w
  where w.id = l.wallet_id and w.name = 'Wellbeing' and l.name = 'Check-ups' and l.monthly_limit is null
    and not exists (select from public.spendings s where s.label_id = l.id)
    and not exists (select from public.favourites f where f.label_id = l.id);

-- What each objective may use in one month. A month without a row goes on with
-- the newest row before it. wallets holds an amount, or null, by wallet id.
-- monthly_amount in objectives and wallets is only the start, before any row.
create table public.month_budgets (
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  objective_id uuid not null,
  month date not null check (extract(day from month) = 1),
  monthly_amount bigint check (monthly_amount between 0 and 100000000000),
  weekly_goal bigint check (weekly_goal between 0 and 100000000000),
  wallets jsonb not null default '{}' check (jsonb_typeof(wallets) = 'object' and pg_column_size(wallets) < 20000),
  created_at timestamptz not null default now(),
  primary key (objective_id, month),
  foreign key (user_id, objective_id) references public.objectives (user_id, id) on delete cascade
);
create index month_budgets_by_user on public.month_budgets (user_id, month);
alter table public.month_budgets enable row level security;
revoke all on public.month_budgets from anon, authenticated;
grant select, insert, update, delete on public.month_budgets to authenticated, service_role;
create policy "own rows" on public.month_budgets for all to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

-- This month keeps the amounts it has now, whatever is chosen for the next one.
insert into public.month_budgets (user_id, objective_id, month, monthly_amount, weekly_goal, wallets)
  select o.user_id, o.id, date_trunc('month', now() at time zone 'Asia/Ho_Chi_Minh')::date, o.monthly_amount, o.weekly_goal,
    coalesce((select jsonb_object_agg(w.id, w.monthly_amount) from public.wallets w where w.objective_id = o.id), '{}')
  from public.objectives o;

-- The reminder to set next month's budget, at 22:00 in Vietnam (15:00 UTC) on
-- the last day of a month and the first three days of the next.
alter table public.settings add column alert_budget boolean not null default true;
alter table public.telegram_accounts add column last_budget date;
do $$ begin
  if exists (select from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('telegram-budget', '0 15 28-31,1-3 * *', $job$ select private.call_telegram('budget') $job$);
  end if;
end $$;
