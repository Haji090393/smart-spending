-- Business had no label for food, so "lunch for business" had nowhere to go.
-- Adds one to Operations, for people who already have that wallet.
insert into public.labels (user_id, wallet_id, name, position)
  select w.user_id, w.id, 'Meals',
    (select coalesce(max(l.position), -1) + 1 from public.labels l where l.user_id = w.user_id and l.wallet_id = w.id)
  from public.wallets w
  join public.objectives o on o.user_id = w.user_id and o.id = w.objective_id
  where o.kind = 'business' and w.name = 'Operations' and w.kind = 'spend'
  on conflict (user_id, wallet_id, name) do nothing;
