-- Friends who pay back their part of a bill, labels to look at, payments that
-- come back every month, and the weekly cash check.

-- amount stays the person's own share, so every total keeps counting only that.
-- owed is the part that friends pay back. What was paid is the two together.
alter table public.spendings
  add column owed bigint not null default 0,
  add column guessed boolean not null default false, -- the label came from a keyword, and nobody looked yet
  add column checked boolean not null default false, -- the person said it is right as it is
  drop constraint spendings_amount_check,
  add constraint spendings_amount_check check (amount >= 0 and owed >= 0 and amount + owed between 1 and 100000000000);

create table public.paybacks (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users on delete cascade,
  spending_id uuid not null references public.spendings on delete cascade,
  payment_id uuid references public.payments on delete cascade, -- none: paid back in cash
  amount bigint not null check (amount > 0),
  added bigint not null default 0, -- how much owed grew, for a bill that wasn't marked before
  created_at timestamptz not null default now()
);
create index paybacks_by_spending on public.paybacks (spending_id);
create index paybacks_by_payment on public.paybacks (payment_id);
create index paybacks_by_user on public.paybacks (user_id, created_at desc);

-- Money taken out as cash is neither spending nor a transfer to another bank.
alter table public.payments add column cash boolean not null default false;
grant select (cash) on public.payments to authenticated;

create table public.monthly_payments (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  name text not null check (char_length(name) between 1 and 60),
  match text not null check (char_length(match) between 1 and 120), -- the description it is recognised by
  amount bigint not null check (amount > 0 and amount <= 100000000000), -- the newest one
  day int not null check (day between 1 and 31),
  last_on date not null,
  label_id uuid,
  objective_id uuid,
  active boolean not null default true, -- false: the person said it isn't monthly
  created_at timestamptz not null default now(),
  foreign key (user_id, label_id) references public.labels (user_id, id) on delete set null (label_id),
  foreign key (user_id, objective_id) references public.objectives (user_id, id) on delete set null (objective_id)
);
create index monthly_payments_by_user on public.monthly_payments (user_id);
create index monthly_payments_by_label on public.monthly_payments (user_id, label_id);
create index monthly_payments_by_objective on public.monthly_payments (user_id, objective_id);

create table public.cash_counts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  amount bigint not null check (amount between 0 and 100000000000),
  unlogged bigint not null default 0 check (unlogged >= 0), -- went out since the count before, without being logged
  created_at timestamptz not null default now()
);
create index cash_counts_by_user on public.cash_counts (user_id, created_at desc);

do $$
declare t text;
begin
  foreach t in array array['paybacks', 'monthly_payments', 'cash_counts'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select, insert, update, delete on public.%I to service_role', t);
  end loop;
  foreach t in array array['monthly_payments', 'cash_counts'] loop
    execute format('grant select, insert, update, delete on public.%I to authenticated', t);
    execute format('create policy "own rows" on public.%I for all to authenticated
      using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id)', t);
  end loop;
end $$;
-- Written only by the functions below.
grant select on public.paybacks to authenticated;
create policy "see own" on public.paybacks for select to authenticated using ((select auth.uid()) = user_id);

-- The part of an income that friends paid back, and for what.
create or replace view public.movements with (security_invoker = true) as
  select p.id, p.user_id, p.app, p.state, p.amount, p.note, p.balance, p.account, p.placed_at, p.gap, p.gap_spending, p.incoming, p.bank, p.twin, p.created_at,
    to_jsonb(s) as spending, p.cash, b.paid_back, b.paid_for
  from public.payments p
  left join public.spendings s on s.user_id = p.user_id
    and s.id = case when p.state in ('in', 'transfer') then null when p.state = 'same' then p.twin when p.state = 'skipped' then p.twin else p.id end
  left join lateral (
    select sum(k.amount)::bigint as paid_back, string_agg(coalesce(nullif(o.note, ''), nullif(o.shop, ''), 'a bill'), ', ') as paid_for
    from public.paybacks k join public.spendings o on o.id = k.spending_id where k.payment_id = p.id
  ) b on true;

-- Bills that friends share, with what is still to come.
create view public.debts with (security_invoker = true) as
  select s.user_id, s.id, coalesce(nullif(s.note, ''), nullif(s.shop, ''), 'A bill') as name, s.spent_on, s.amount, s.owed,
    coalesce(k.paid, 0)::bigint as paid, (s.owed - coalesce(k.paid, 0))::bigint as remaining
  from public.spendings s
  left join lateral (select sum(b.amount) as paid from public.paybacks b where b.spending_id = s.id) k on true
  where s.owed > 0;
revoke all on public.debts from anon, authenticated;
grant select on public.debts to authenticated, service_role;

-- Says how much of a bill friends pay back in total. What they don't pay back
-- any more is the person's own spending again.
create function public.set_owed(p_id uuid, p_owed bigint, p_user uuid default null) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  v_user uuid := coalesce(auth.uid(), p_user);
begin
  update public.spendings s set amount = s.amount + s.owed - p_owed, owed = p_owed
    where s.id = p_id and s.user_id = v_user and p_owed between
      (select coalesce(sum(b.amount), 0) from public.paybacks b where b.spending_id = s.id) and s.amount + s.owed;
  return found;
end $$;

-- A friend paid: with a movement of the bank, or in cash without one. More than
-- was owed stays income. A bill nobody marked before gets its owed part now.
create function public.pay_back(p_spending uuid, p_payment uuid default null, p_amount bigint default null, p_user uuid default null) returns jsonb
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
    select p.amount - coalesce((select sum(b.amount) from public.paybacks b where b.payment_id = p.id), 0) into free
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
  return jsonb_build_object('id', v_id, 'amount', v_amount, 'remaining', greatest(remaining - v_amount, 0), 'name', coalesce(nullif(bill.note, ''), nullif(bill.shop, ''), 'the bill'));
end $$;

create function public.undo_pay_back(p_id uuid, p_user uuid default null) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  delete from public.paybacks where id = p_id and user_id = coalesce(auth.uid(), p_user);
  return found;
end $$;

-- However a payback goes away, the bill is as it was before it.
create function private.payback_gone() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  update public.spendings set amount = amount + old.added, owed = owed - old.added where id = old.spending_id and old.added > 0 and owed >= old.added;
  return null;
end $$;
create trigger payback_gone after delete on public.paybacks for each row execute function private.payback_gone();

-- An income that turns out to be an own transfer pays nothing back.
create function private.transfer_pays_nothing() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  delete from public.paybacks where payment_id = new.id;
  return null;
end $$;
create trigger transfer_pays_nothing after update of state on public.payments for each row when (new.state = 'transfer') execute function private.transfer_pays_nothing();

-- Money taken out of the bank as cash. Its own twin, so that it never pairs
-- with money coming into another account.
create function public.mark_cash(p_id uuid, p_user uuid) returns boolean
language plpgsql set search_path = '' as $$
begin
  update public.payments set state = 'transfer', cash = true, twin = id where id = p_id and user_id = p_user and not incoming and state in ('saved', 'asked');
  if not found then return false; end if;
  delete from public.spendings where id = p_id and user_id = p_user;
  return true;
end $$;
revoke execute on function public.set_owed, public.pay_back, public.undo_pay_back, public.mark_cash from public, anon, authenticated;
grant execute on function public.set_owed, public.pay_back, public.undo_pay_back to authenticated, service_role;
grant execute on function public.mark_cash to service_role;

-- One message at 22:00 in Vietnam (15:00 UTC): what is left to check, the cash
-- check on Sundays, and the budget of a new month, which had its own schedule.
alter table public.settings add column alert_check boolean not null default true;
alter table public.telegram_accounts add column last_night date;
do $$ begin
  if exists (select from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule(jobname) from cron.job where jobname = 'telegram-budget';
    perform cron.schedule('telegram-night', '0 15 * * *', $job$ select private.call_telegram('night') $job$);
  end if;
end $$;

-- As in 0007, and it compares with what was paid, not with the own share.
create or replace function public.log_payment(
  p_user uuid, p_app text, p_in boolean, p_amount bigint, p_fingerprint text, p_names text[],
  p_better boolean, p_top_up boolean, p_note text, p_label uuid, p_objective uuid, p_day date,
  p_balance bigint default null, p_account text default null, p_bank boolean default false, p_mentions text[] default '{}'
) returns jsonb language plpgsql set search_path = '' as $$
declare
  twin record;
  last public.payments;
  before bigint := p_balance - case when p_in then p_amount else -p_amount end;
  v_gap bigint := 0;
  v_placed timestamptz := clock_timestamp();
  new_id uuid := gen_random_uuid();
  reason text;
  changed boolean := false;
  result jsonb;
  other public.payments;
begin
  perform pg_advisory_xact_lock(hashtextextended(p_user::text, 6));
  v_placed := clock_timestamp();

  if p_balance is not null then
    select * into last from public.payments p
      where p.user_id = p_user and p.app = p_app and p.account is not distinct from p_account and p.balance is not null
      order by p.placed_at desc limit 1;
    if last.id is not null then
      -- The phone sent the newest notification twice.
      if last.fingerprint = p_fingerprint and last.created_at > now() - interval '1 hour' then
        return jsonb_build_object('result', 'repeat');
      end if;
      v_gap := before - last.balance;
    end if;
  elsif exists (select from public.payments where user_id = p_user and app = p_app
      and fingerprint = p_fingerprint and created_at > now() - interval '2 minutes') then
    return jsonb_build_object('result', 'repeat');
  end if;

  -- The other side of a transfer: the same amount in another account, the other
  -- way. Later than half an hour it can be a coincidence, so the bot asks.
  if p_bank then
    select * into other from public.payments p
      where p.user_id = p_user and p.bank and p.incoming <> p_in and p.amount = p_amount
        and (p.app <> p_app or p.account is distinct from p_account)
        and (p.state in ('saved', 'in', 'asked') or (p.state = 'transfer' and p.twin is null))
        and p.created_at > now() - interval '1 day'
        and not exists (select from public.payments m where m.user_id = p_user and m.twin = p.id and m.state = 'same')
      order by (p.state = 'transfer') desc, p.created_at desc limit 1;
  end if;
  if other.id is not null and (other.state = 'transfer' or other.created_at > now() - interval '30 minutes')
    or exists (select from public.payments p where p.user_id = p_user and p.bank and p.account = any (p_mentions)
      and (p.app <> p_app or p.account is distinct from p_account)) then
    insert into public.payments (id, user_id, app, state, amount, note, label_id, objective_id, names, fingerprint)
      values (new_id, p_user, p_app, case when p_in then 'in' else 'asked' end, p_amount, p_note, p_label, p_objective, p_names, p_fingerprint);
    update public.payments set incoming = p_in, bank = true, account = p_account where id = new_id;
    perform public.mark_transfer(new_id, true, p_user);
    select * into other from public.payments p where p.twin = new_id and p.user_id = p_user and p.state = 'transfer';
    result := jsonb_build_object('result', 'transfer', 'other', other.app, 'message_id', other.message_id);
  elsif p_in then
    -- A refund, or money moved from another account of the same person.
    select s.id, s.note, s.shop into twin from public.spendings s
      where s.user_id = p_user and s.amount + s.owed = p_amount and s.created_at > now() - interval '3 days'
        and not exists (select from public.payments p where p.user_id = p_user and p.state = 'in' and p.twin = s.id)
      order by s.created_at desc limit 1;
    insert into public.payments (id, user_id, app, state, amount, note, fingerprint, twin)
      values (new_id, p_user, p_app, 'in', p_amount, p_note, p_fingerprint, twin.id);
    result := jsonb_build_object('result', 'in', 'twin', twin.id, 'note', coalesce(nullif(twin.note, ''), twin.shop));
  else
    -- The same amount in another app, which hasn't been matched with this app yet.
    -- An app that the text names can be late, and then the person is asked.
    select p.*, p.created_at > now() - interval '10 minutes' as recent into twin from public.payments p
      where p.user_id = p_user and p.app <> p_app and p.amount = p_amount and p.state in ('saved', 'asked')
        and (p.created_at > now() - interval '10 minutes'
          or (p.created_at > now() - interval '3 hours' and (p.app = any (p_names) or p_app = any (p.names))))
        and not exists (select from public.payments m where m.user_id = p_user and m.twin = p.id and m.app = p_app)
      order by (p.app = any (p_names) or p_app = any (p.names)) desc, recent desc, p.created_at limit 1;
    if found and twin.recent and (twin.app = any (p_names) or p_app = any (twin.names)) then
      if p_better then
        -- Keeps what the person changed in the meantime.
        update public.spendings set note = p_note, label_id = p_label, objective_id = p_objective
          where id = twin.id and user_id = p_user and note = twin.note
            and label_id is not distinct from twin.label_id and objective_id is not distinct from twin.objective_id;
        changed := found;
        update public.payments set note = p_note, label_id = p_label, objective_id = p_objective where id = twin.id;
      end if;
      insert into public.payments (id, user_id, app, state, amount, note, names, fingerprint, twin)
        values (new_id, p_user, p_app, 'same', p_amount, p_note, p_names, p_fingerprint, twin.id);
      result := jsonb_build_object('result', 'same', 'twin', twin.id, 'changed', changed, 'message_id', twin.message_id);
    else
      if twin.id is not null then
        reason := 'app';
      else
        select p.* into twin from public.payments p
          where p.user_id = p_user and p.app <> p_app and p.amount = p_amount and p.state = 'in' and p.twin is null
            and p.created_at > now() - interval '10 minutes' order by p.created_at desc limit 1;
        if found then
          reason := 'transfer';
        else
          select s.id, null::text as app into twin from public.spendings s
            where s.user_id = p_user and s.amount + s.owed = p_amount and s.spent_on = p_day and s.created_at > now() - interval '2 hours'
              and not exists (select from public.payments p where p.user_id = p_user and (p.id = s.id or p.twin = s.id or p.gap_spending = s.id))
            order by s.created_at desc limit 1;
          if found then reason := 'typed'; elsif p_top_up then reason := 'top_up'; end if;
        end if;
      end if;

      insert into public.payments (id, user_id, app, state, amount, note, label_id, objective_id, names, fingerprint, twin)
        values (new_id, p_user, p_app, case when reason is null then 'saved' else 'asked' end, p_amount, p_note, p_label, p_objective, p_names, p_fingerprint,
          case when reason is not null then twin.id end);
      if reason is not null then
        result := jsonb_build_object('result', 'asked', 'reason', reason, 'app', twin.app);
      else
        insert into public.spendings (id, user_id, amount, note, label_id, objective_id, spent_on, source)
          values (new_id, p_user, p_amount, p_note, p_label, p_objective, p_day, 'quick');
        result := jsonb_build_object('result', 'saved');
      end if;
    end if;
  end if;

  update public.payments set balance = p_balance, account = p_account, gap = v_gap, placed_at = v_placed, incoming = p_in, bank = p_bank where id = new_id;
  if other.id is not null and result ->> 'result' <> 'transfer' then
    result := result || jsonb_build_object('maybe', other.app);
  end if;
  -- Notifications can arrive in another order than the bank wrote them.
  if v_gap <> 0 or exists (select from public.payments p where p.user_id = p_user and p.app = p_app and p.account is not distinct from p_account
      and p.gap <> 0 and p.created_at > now() - interval '1 day') then
    result := result || public.place_payments(p_user, p_app, p_account);
  end if;
  return result || jsonb_build_object('id', new_id);
end $$;
revoke execute on function public.log_payment from public, anon, authenticated;
grant execute on function public.log_payment to service_role;
