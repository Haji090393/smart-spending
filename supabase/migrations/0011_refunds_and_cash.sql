-- Refunds are taken off the spending they belong to, cashback is not income,
-- and the cash a person has follows what they take out and spend.

-- What was paid is now amount + owed + refunded, and amount is still the only
-- part that counts. cash says how a spending without a bank record was paid.
alter table public.spendings
  add column refunded bigint not null default 0,
  add column cash boolean not null default true,
  drop constraint spendings_amount_check,
  add constraint spendings_amount_check check (amount >= 0 and owed >= 0 and refunded >= 0 and amount + owed + refunded between 1 and 100000000000);

alter table public.payments
  add column returned text check (returned in ('refund', 'cashback')), -- money that came back, which is not income
  add column settled boolean not null default false; -- the person, or an exact match, said what it was
grant select (returned, settled) on public.payments to authenticated;

create table public.refunds (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users on delete cascade,
  spending_id uuid not null references public.spendings on delete cascade,
  payment_id uuid not null references public.payments on delete cascade,
  amount bigint not null check (amount > 0),
  own bigint not null check (own between 0 and amount), -- the part taken off the own share, the rest off what friends owe
  created_at timestamptz not null default now()
);
create index refunds_by_spending on public.refunds (spending_id);
create index refunds_by_payment on public.refunds (payment_id);
create index refunds_by_user on public.refunds (user_id, created_at desc);
alter table public.refunds enable row level security;
revoke all on public.refunds from anon, authenticated;
grant select, insert, update, delete on public.refunds to service_role;
-- Written only by the functions below.
grant select on public.refunds to authenticated;
create policy "see own" on public.refunds for select to authenticated using ((select auth.uid()) = user_id);

-- As in 0009, with what was refunded.
create or replace view public.movements with (security_invoker = true) as
  select p.id, p.user_id, p.app, p.state, p.amount, p.note, p.balance, p.account, p.placed_at, p.gap, p.gap_spending, p.incoming, p.bank, p.twin, p.created_at,
    to_jsonb(s) as spending, p.cash, b.paid_back, b.paid_for, p.returned, p.settled, r.refunded, r.refund_for
  from public.payments p
  left join public.spendings s on s.user_id = p.user_id
    and s.id = case when p.state in ('in', 'transfer') then null when p.state = 'same' then p.twin when p.state = 'skipped' then p.twin else p.id end
  left join lateral (
    select sum(k.amount)::bigint as paid_back, string_agg(coalesce(nullif(o.note, ''), nullif(o.shop, ''), 'a bill'), ', ') as paid_for
    from public.paybacks k join public.spendings o on o.id = k.spending_id where k.payment_id = p.id
  ) b on true
  left join lateral (
    select sum(k.amount)::bigint as refunded, string_agg(coalesce(nullif(o.note, ''), nullif(o.shop, ''), 'a spending'), ', ') as refund_for
    from public.refunds k join public.spendings o on o.id = k.spending_id where k.payment_id = p.id
  ) r on true;

-- Takes money that came back off a spending: first off the person's own share,
-- then off what friends still owe. More than was paid is not income either.
create function public.refund_spending(p_spending uuid, p_payment uuid, p_user uuid default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_user uuid := coalesce(auth.uid(), p_user);
  bill public.spendings;
  free bigint;
  v_own bigint;
  v_owed bigint;
begin
  perform pg_advisory_xact_lock(hashtextextended(v_user::text, 6));
  select * into bill from public.spendings where id = p_spending and user_id = v_user for update;
  select p.amount - coalesce((select sum(b.amount) from public.paybacks b where b.payment_id = p.id), 0)
      - coalesce((select sum(r.amount) from public.refunds r where r.payment_id = p.id), 0) into free
    from public.payments p where p.id = p_payment and p.user_id = v_user and p.state = 'in';
  if bill.id is null or free is null then return null; end if;
  v_own := least(free, bill.amount);
  v_owed := least(free - v_own, bill.owed - (select coalesce(sum(b.amount), 0) from public.paybacks b where b.spending_id = bill.id));
  if v_own + v_owed <= 0 then return null; end if;
  update public.spendings set amount = amount - v_own, owed = owed - v_owed, refunded = refunded + v_own + v_owed where id = bill.id;
  insert into public.refunds (user_id, spending_id, payment_id, amount, own) values (v_user, bill.id, p_payment, v_own + v_owed, v_own);
  update public.payments set returned = 'refund', settled = true where id = p_payment;
  return jsonb_build_object('amount', v_own + v_owed, 'rest', free - v_own - v_owed, 'name', coalesce(nullif(bill.note, ''), nullif(bill.shop, ''), 'a spending'));
end $$;

-- However a refund goes away, the spending is as it was before it.
create function private.refund_gone() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  update public.spendings set amount = amount + old.own, owed = owed + old.amount - old.own, refunded = refunded - old.amount
    where id = old.spending_id and refunded >= old.amount;
  -- The money has to be looked at again, unless it was told apart just now.
  update public.payments set settled = false where id = old.payment_id and returned = 'refund';
  return null;
end $$;
create trigger refund_gone after delete on public.refunds for each row execute function private.refund_gone();

-- Says what money that came in was: 'refund', 'cashback' or, without p_as,
-- real money in. A refund it was linked to is taken back.
create function public.mark_returned(p_id uuid, p_as text default null, p_user uuid default null) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  v_user uuid := coalesce(auth.uid(), p_user);
begin
  perform pg_advisory_xact_lock(hashtextextended(v_user::text, 6));
  if not exists (select from public.payments where id = p_id and user_id = v_user and state = 'in') then return false; end if;
  delete from public.refunds where payment_id = p_id;
  update public.payments set returned = p_as, settled = true where id = p_id;
  return true;
end $$;

-- Money whose text says that it came back. The same refund told by the shop's
-- app and by the bank counts once. It is linked by itself only when it is
-- exactly what was paid, and there is no doubt about which spending.
-- p_names are the apps the text names.
create function public.settle_returned(p_id uuid, p_user uuid, p_as text, p_names text[] default '{}') returns jsonb
language plpgsql set search_path = '' as $$
declare
  one public.payments;
  other public.payments;
  pick uuid;
  kinds int;
begin
  perform pg_advisory_xact_lock(hashtextextended(p_user::text, 6));
  select * into one from public.payments where id = p_id and user_id = p_user and state = 'in';
  if one.id is null then return '{}'::jsonb; end if;
  if p_as = 'refund' then
    select * into other from public.payments p
      where p.user_id = p_user and p.id <> one.id and p.state = 'in' and p.returned = 'refund' and p.amount = one.amount
        and p.bank <> one.bank and p.created_at > now() - interval '7 days'
        and not exists (select from public.payments m where m.user_id = p_user and m.twin = p.id and m.state = 'same')
      order by p.created_at limit 1;
    if other.id is not null then
      update public.payments set state = 'same', twin = other.id, returned = 'refund', settled = true where id = one.id;
      return jsonb_build_object('result', 'same');
    end if;
  end if;
  update public.payments set returned = p_as, settled = p_as = 'cashback' where id = one.id;
  if p_as = 'cashback' then return jsonb_build_object('result', 'cashback'); end if;

  select count(distinct (s.note, s.shop, s.label_id)), (array_agg(s.id order by s.created_at desc))[1] into kinds, pick
    from public.spendings s
    where s.user_id = p_user and s.refunded = 0 and s.amount > 0 and s.amount + s.owed = one.amount and s.created_at > now() - interval '60 days'
      and exists (select from public.payments p where p.user_id = p_user and (p.id = s.id or (p.twin = s.id and p.state in ('same', 'skipped')))
        and (cardinality(p_names) = 0 or p.app = any (p_names) or p.names && p_names)
        and (not p.bank or not one.bank or (p.app = one.app and p.account is not distinct from one.account)));
  if kinds = 1 then
    return coalesce(jsonb_build_object('result', 'refunded') || public.refund_spending(pick, one.id, p_user), jsonb_build_object('result', 'refund'));
  end if;
  return jsonb_build_object('result', 'refund');
end $$;

-- As in 0009, and what was refunded can't be paid back as well. Money from a
-- friend is not a refund.
create or replace function public.pay_back(p_spending uuid, p_payment uuid default null, p_amount bigint default null, p_user uuid default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_user uuid := coalesce(auth.uid(), p_user);
  bill public.spendings;
  free bigint := p_amount;
  remaining bigint;
  v_amount bigint;
  v_added bigint := 0;
  v_id uuid;
begin
  perform pg_advisory_xact_lock(hashtextextended(v_user::text, 6));
  select * into bill from public.spendings where id = p_spending and user_id = v_user for update;
  if bill.id is null then return null; end if;
  if p_payment is not null then
    select p.amount - coalesce((select sum(b.amount) from public.paybacks b where b.payment_id = p.id), 0)
        - coalesce((select sum(r.amount) from public.refunds r where r.payment_id = p.id), 0) into free
      from public.payments p where p.id = p_payment and p.user_id = v_user and p.state = 'in';
  end if;
  remaining := bill.owed - (select coalesce(sum(b.amount), 0) from public.paybacks b where b.spending_id = bill.id);
  if remaining > 0 then
    v_amount := least(coalesce(free, case when p_payment is null then remaining end), remaining);
  else
    v_amount := least(free, bill.amount);
    v_added := v_amount;
  end if;
  if coalesce(v_amount, 0) <= 0 then return null; end if;
  if v_added > 0 then
    update public.spendings set amount = amount - v_added, owed = owed + v_added where id = bill.id;
  end if;
  insert into public.paybacks (user_id, spending_id, payment_id, amount, added) values (v_user, bill.id, p_payment, v_amount, v_added) returning id into v_id;
  update public.payments set returned = null, settled = true where id = p_payment and not exists (select from public.refunds r where r.payment_id = p_payment);
  return jsonb_build_object('id', v_id, 'amount', v_amount, 'remaining', greatest(remaining - v_amount, 0), 'name', coalesce(nullif(bill.note, ''), nullif(bill.shop, ''), 'the bill'));
end $$;

-- As in 0009. An own transfer is not a refund either.
create or replace function private.transfer_pays_nothing() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  delete from public.paybacks where payment_id = new.id;
  delete from public.refunds where payment_id = new.id;
  update public.payments set returned = null, settled = false where id = new.id and returned is not null;
  return null;
end $$;

-- As in 0009, and also for cash put into the bank.
create or replace function public.mark_cash(p_id uuid, p_user uuid) returns boolean
language plpgsql set search_path = '' as $$
begin
  update public.payments set state = 'transfer', cash = true, twin = id where id = p_id and user_id = p_user and state in ('saved', 'asked', 'in');
  if not found then return false; end if;
  delete from public.spendings where id = p_id and user_id = p_user;
  return true;
end $$;

revoke execute on function public.refund_spending, public.mark_returned, public.settle_returned from public, anon, authenticated;
grant execute on function public.refund_spending, public.mark_returned to authenticated, service_role;
grant execute on function public.settle_returned to service_role;

-- How much cash there should be now: the last count, or nothing before the
-- first withdrawal, then what was taken out, put into the bank, paid back in
-- cash and spent since. A spending with a bank record was not paid in cash,
-- and one from an earlier day was already gone when the cash was counted.
create view public.cash_now with (security_invoker = true) as
  select u.user_id, u.since, u.counted,
    greatest(0, u.amount
      + coalesce((select sum(case when p.incoming then -p.amount else p.amount end) from public.payments p
          where p.user_id = u.user_id and p.cash and p.state = 'transfer' and (p.created_at > u.since or (not u.counted and p.created_at = u.since))), 0)
      + coalesce((select sum(b.amount) from public.paybacks b where b.user_id = u.user_id and b.payment_id is null and b.created_at > u.since), 0)
      - coalesce((select sum(s.amount + s.owed + s.refunded) from public.spendings s
          where s.user_id = u.user_id and s.cash and s.created_at > u.since and s.spent_on >= (u.since at time zone 'Asia/Ho_Chi_Minh')::date
            and not exists (select from public.payments p where p.user_id = s.user_id
              and (p.id = s.id or p.gap_spending = s.id or (p.twin = s.id and p.state in ('same', 'skipped'))))), 0))::bigint as amount
  from (
    (select distinct on (c.user_id) c.user_id, c.created_at as since, true as counted, c.amount from public.cash_counts c order by c.user_id, c.created_at desc)
    union all
    (select p.user_id, min(p.created_at), false, 0 from public.payments p
      where p.cash and p.state = 'transfer' and not p.incoming and not exists (select from public.cash_counts c where c.user_id = p.user_id) group by p.user_id)
  ) u;
revoke all on public.cash_now from anon, authenticated;
grant select on public.cash_now to authenticated, service_role;

-- What is there already. Withdrawals from before 0009 were kept as transfers.
update public.payments set cash = true, twin = id
  where state = 'transfer' and not incoming and twin is null and not cash and note ~* '\mrut tien\M|\matm\M';
update public.spendings s set cash = false
  where s.note || ' ' || s.shop ~* '\m(momo|zalopay|shopeepay|vnpay|chuyen khoan|chuyển khoản|ck|card|visa|mastercard)\M'
    or s.note = 'Cash spending'
    or exists (select from public.labels l join public.wallets w on w.id = l.wallet_id where l.id = s.label_id and w.kind = 'save');
update public.payments p set returned = 'cashback', settled = true
  where p.state = 'in' and p.note ~* 'shopback|cash ?back' and not exists (select from public.paybacks b where b.payment_id = p.id);
update public.payments p set returned = 'refund'
  where p.state = 'in' and p.returned is null and p.note ~* '\mho[aà]n (tr[aả]|ti[eề]n|l[aạ]i)\M|\mrefund' and not exists (select from public.paybacks b where b.payment_id = p.id);
-- twin is the spending of the same amount that the bot pointed at.
select public.refund_spending(p.twin, p.id, p.user_id) from public.payments p
  where p.state = 'in' and p.returned = 'refund' and p.twin is not null;
