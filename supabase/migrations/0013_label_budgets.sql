-- A budget for each label and month, next to the one of each wallet. labels
-- holds an amount, or null, by label id. A label that isn't named there has the
-- amount in labels.monthly_limit, as before.
alter table public.month_budgets
  add column labels jsonb not null default '{}'
  check (jsonb_typeof(labels) = 'object' and pg_column_size(labels) < 20000);

-- Fashion in Personal and Family, and Investment in Family, for people who
-- already have the suggested wallets. Left out where the objective has the label.
insert into public.labels (user_id, wallet_id, name, position)
  select w.user_id, w.id, n.label,
    (select coalesce(max(l.position), -1) + 1 from public.labels l where l.user_id = w.user_id and l.wallet_id = w.id)
  from (values ('personal', 'Joy', 'spend', 'Fashion'), ('family', 'Joy', 'spend', 'Fashion'), ('family', 'Future', 'save', 'Investment'))
    as n (objective, wallet, kind, label)
  join public.objectives o on o.kind = n.objective
  join public.wallets w on w.user_id = o.user_id and w.objective_id = o.id and w.name = n.wallet and w.kind = n.kind
  where not exists (
    select 1 from public.labels l
    join public.wallets lw on lw.user_id = l.user_id and lw.id = l.wallet_id
    where lw.user_id = o.user_id and lw.objective_id = o.id and l.name = n.label)
  on conflict (user_id, wallet_id, name) do nothing;
