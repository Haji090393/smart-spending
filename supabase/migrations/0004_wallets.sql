-- Two layers above labels: an objective (personal, family or business) has
-- wallets, and a wallet has labels. A 'spend' wallet has a limit. A 'save'
-- wallet is money set aside, which never counts as spending.

create table public.objectives (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  kind text not null check (kind in ('personal', 'family', 'business')),
  monthly_amount bigint check (monthly_amount between 0 and 100000000000),
  weekly_goal bigint check (weekly_goal between 0 and 100000000000),
  position int not null default 0, -- the lowest is the main objective
  created_at timestamptz not null default now(),
  unique (user_id, kind),
  unique (user_id, id)
);

create table public.wallets (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  objective_id uuid not null,
  name text not null check (char_length(name) between 1 and 40),
  kind text not null default 'spend' check (kind in ('spend', 'save')),
  monthly_amount bigint check (monthly_amount between 0 and 100000000000),
  position int not null default 0,
  created_at timestamptz not null default now(),
  unique (user_id, id),
  foreign key (user_id, objective_id) references public.objectives (user_id, id) on delete cascade
);
create index wallets_by_objective on public.wallets (user_id, objective_id);

-- Deleting a wallet keeps its labels, outside any wallet.
alter table public.labels
  add column wallet_id uuid,
  add column fixed boolean not null default false, -- rent and bills: outside the weekly goal
  add column target_amount bigint check (target_amount between 1 and 100000000000),
  add column target_start bigint not null default 0 check (target_start between 0 and 100000000000),
  add foreign key (user_id, wallet_id) references public.wallets (user_id, id) on delete set null (wallet_id),
  drop constraint labels_user_id_name_key,
  add unique (user_id, wallet_id, name);

-- Only decides where a spending belongs while it has no label in a wallet.
alter table public.spendings
  add column objective_id uuid,
  add foreign key (user_id, objective_id) references public.objectives (user_id, id) on delete set null (objective_id);
create index spendings_by_objective on public.spendings (user_id, objective_id);

-- The answers of a first-time setup that isn't finished.
alter table public.settings
  add column setup jsonb check (pg_column_size(setup) < 30000);

alter table public.objectives enable row level security;
alter table public.wallets enable row level security;
revoke all on public.objectives, public.wallets from anon, authenticated;
grant select, insert, update, delete on public.objectives, public.wallets to authenticated, service_role;
create policy "own rows" on public.objectives for all to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "own rows" on public.wallets for all to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

-- Everything ever logged with a label that has a target.
create view public.target_totals with (security_invoker = true) as
  select s.user_id, s.label_id, sum(s.amount)::bigint as total
  from public.spendings s
  join public.labels l on l.user_id = s.user_id and l.id = s.label_id
  where l.target_amount is not null
  group by s.user_id, s.label_id;
revoke all on public.target_totals from anon, authenticated;
grant select on public.target_totals to authenticated, service_role;

-- People who already use the app get a personal objective with the 7 wallets.
-- Their budget, goal, labels, limits and spending stay as they are.
insert into public.objectives (user_id, kind, monthly_amount, weekly_goal)
  select user_id, 'personal', monthly_budget, weekly_goal from public.settings;

insert into public.wallets (user_id, objective_id, name, kind, position)
  select o.user_id, o.id, w.name, w.kind, w.position
  from public.objectives o
  cross join (values
    ('Essentials', 'spend', 0), ('Health', 'spend', 1), ('Joy', 'spend', 2), ('Growth', 'spend', 3),
    ('Giving', 'spend', 4), ('Safety', 'save', 5), ('Future', 'save', 6)) as w (name, kind, position);

update public.labels l
  set wallet_id = w.id, fixed = l.name = 'Bills'
  from public.wallets w
  where w.user_id = l.user_id and w.name = case
    when l.name in ('Food & drink', 'Groceries', 'Laundry & home', 'Bills', 'Transport') then 'Essentials'
    when l.name = 'Health' then 'Health'
    when l.name in ('Shopping', 'Fun') then 'Joy'
  end;

update public.spendings s set objective_id = o.id from public.objectives o where o.user_id = s.user_id;
