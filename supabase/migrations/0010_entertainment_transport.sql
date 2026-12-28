-- Brings the suggested labels up to date for people who already have the
-- wallets: Entertainment in Personal and Family, Transport in Family, and no
-- School fees in Family.

-- Fun becomes Entertainment, with its spending, limit and favourites.
update public.labels l
  set name = 'Entertainment'
  from public.wallets w
  join public.objectives o on o.user_id = w.user_id and o.id = w.objective_id
  where l.user_id = w.user_id and l.wallet_id = w.id and l.name = 'Fun'
    and o.kind = 'personal' and w.name = 'Joy' and w.kind = 'spend'
    and not exists (select 1 from public.labels x where x.user_id = w.user_id and x.wallet_id = w.id and x.name = 'Entertainment');

-- Adds what is missing, unless another wallet of the same objective has it.
insert into public.labels (user_id, wallet_id, name, position)
  select w.user_id, w.id, n.label,
    (select coalesce(max(l.position), -1) + 1 from public.labels l where l.user_id = w.user_id and l.wallet_id = w.id)
  from (values ('personal', 'Joy', 'Entertainment'), ('family', 'Joy', 'Entertainment'), ('family', 'Home', 'Transport')) as n (kind, wallet, label)
  join public.objectives o on o.kind = n.kind
  join public.wallets w on w.user_id = o.user_id and w.objective_id = o.id and w.name = n.wallet and w.kind = 'spend'
  where not exists (
    select 1 from public.labels l
    join public.wallets lw on lw.user_id = l.user_id and lw.id = l.wallet_id
    where lw.user_id = o.user_id and lw.objective_id = o.id and l.name = n.label)
  on conflict (user_id, wallet_id, name) do nothing;

-- Only where nothing uses it, so no spending, favourite or target loses its label.
delete from public.labels l
  using public.wallets w, public.objectives o
  where w.user_id = l.user_id and w.id = l.wallet_id
    and o.user_id = w.user_id and o.id = w.objective_id
    and o.kind = 'family' and l.name = 'School fees' and l.target_amount is null
    and not exists (select 1 from public.spendings s where s.user_id = l.user_id and s.label_id = l.id)
    and not exists (select 1 from public.favourites f where f.user_id = l.user_id and f.label_id = l.id);
