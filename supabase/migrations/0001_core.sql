-- Smart Spending: core tables. Every row belongs to one person, and row level
-- security lets each person reach only their own rows. Amounts are whole đồng.

create table public.settings (
  user_id uuid primary key default auth.uid() references auth.users on delete cascade,
  monthly_budget bigint check (monthly_budget >= 0),
  weekly_goal bigint check (weekly_goal >= 0)
);

create table public.labels (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  name text not null check (char_length(name) between 1 and 40),
  icon text not null default '🏷️' check (char_length(icon) <= 8),
  monthly_limit bigint check (monthly_limit >= 0),
  position int not null default 0,
  created_at timestamptz not null default now(),
  unique (user_id, name),
  unique (user_id, id)
);

-- The label reference includes user_id so nobody can point at another person's
-- label. Deleting a label keeps its spending, without a label.
create table public.spendings (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  label_id uuid,
  amount bigint not null check (amount > 0 and amount <= 100000000000),
  spent_on date not null,
  shop text not null default '' check (char_length(shop) <= 120),
  note text not null default '' check (char_length(note) <= 500),
  source text not null default 'manual' check (source in ('manual', 'quick', 'image')),
  created_at timestamptz not null default now(),
  foreign key (user_id, label_id) references public.labels (user_id, id) on delete set null (label_id)
);
create index spendings_by_day on public.spendings (user_id, spent_on desc, created_at desc);
create index spendings_by_label on public.spendings (user_id, label_id);

create table public.favourites (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  label_id uuid,
  name text not null check (char_length(name) between 1 and 40),
  amount bigint not null check (amount > 0 and amount <= 100000000000),
  created_at timestamptz not null default now(),
  foreign key (user_id, label_id) references public.labels (user_id, id) on delete set null (label_id)
);
create index favourites_by_label on public.favourites (user_id, label_id);

create table public.supplies (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  name text not null check (char_length(name) between 1 and 60),
  every_days int not null check (every_days between 1 and 365),
  last_bought date not null,
  created_at timestamptz not null default now()
);
create index supplies_by_user on public.supplies (user_id);

do $$
declare t text;
begin
  foreach t in array array['settings', 'labels', 'spendings', 'favourites', 'supplies'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select, insert, update, delete on public.%I to authenticated', t);
    execute format(
      'create policy "own rows" on public.%I for all to authenticated
         using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id)', t);
  end loop;
end $$;
