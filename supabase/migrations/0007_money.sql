-- Every movement read from a notification is kept, so that money in and out
-- can be listed and checked against the bank. A bank also writes the balance,
-- which shows when a notification in between never arrived.
alter table public.payments
  add column balance bigint, -- the bank's balance after this movement
  add column account text check (char_length(account) <= 4), -- its last digits
  add column placed_at timestamptz not null default now(), -- the bank's own order
  add column gap bigint not null default 0, -- moved unseen just before this one
  add column gap_message_id bigint, -- the Telegram warning about the gap
  add column gap_spending uuid, -- the spending saved for the gap
  add column incoming boolean not null default false, -- money in, also for a transfer
  add column bank boolean not null default false, -- the person's own bank account
  drop constraint payments_state_check,
  add constraint payments_state_check check (state in ('saved', 'same', 'asked', 'skipped', 'in', 'transfer'));
update public.payments set placed_at = created_at, incoming = state = 'in', bank = app in ('techcombank', 'msb');
create index payments_by_place on public.payments (user_id, app, account, placed_at desc);

create policy "see own" on public.payments for select to authenticated using ((select auth.uid()) = user_id);
grant select (id, user_id, app, state, amount, note, balance, account, placed_at, gap, gap_spending, incoming, bank, twin, created_at) on public.payments to authenticated;

-- A movement with the spending it is counted as, if there is one.
create view public.movements with (security_invoker = true) as
  select p.id, p.user_id, p.app, p.state, p.amount, p.note, p.balance, p.account, p.placed_at, p.gap, p.gap_spending, p.incoming, p.bank, p.twin, p.created_at,
    to_jsonb(s) as spending
  from public.payments p
  left join public.spendings s on s.user_id = p.user_id
    and s.id = case when p.state in ('in', 'transfer') then null when p.state = 'same' then p.twin when p.state = 'skipped' then p.twin else p.id end;
revoke all on public.movements from anon, authenticated;
grant select on public.movements to authenticated, service_role;

-- The newest balance of each bank account.
create view public.balances with (security_invoker = true) as
  select distinct on (user_id, app, account) user_id, app, account, balance, placed_at, created_at
  from public.payments where balance is not null order by user_id, app, account, placed_at desc;
revoke all on public.balances from anon, authenticated;
grant select on public.balances to authenticated, service_role;

-- Money moved between two accounts of the same person is neither spending nor
-- income. p_on false takes that back. Returns the outgoing side, if known.
create function public.mark_transfer(p_id uuid, p_on boolean, p_user uuid default null) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  -- A person in the app can only reach their own rows.
  v_user uuid := coalesce(auth.uid(), p_user);
  one public.payments;
  other public.payments;
begin
  perform pg_advisory_xact_lock(hashtextextended(v_user::text, 6));
  select * into one from public.payments where id = p_id and user_id = v_user;
  if one.id is null or (one.state = 'transfer') = p_on or one.state = 'same' then return null; end if;
  if p_on then
    select * into other from public.payments p
      where p.user_id = v_user and p.bank and p.id <> one.id and p.incoming <> one.incoming and p.amount = one.amount
        and (p.app <> one.app or p.account is distinct from one.account)
        and (p.state in ('saved', 'in', 'asked') or (p.state = 'transfer' and p.twin is null))
        and p.created_at between one.created_at - interval '1 day' and one.created_at + interval '1 day'
      order by abs(extract(epoch from p.created_at - one.created_at)) limit 1;
    update public.payments set state = 'transfer', twin = other.id where id = one.id;
    update public.payments set state = 'transfer', twin = one.id where id = other.id;
    delete from public.spendings where user_id = v_user and id in (one.id, other.id);
  else
    select * into other from public.payments where id = one.twin and user_id = v_user;
    update public.payments set state = case when incoming then 'in' else 'saved' end, twin = null where id in (one.id, other.id);
    insert into public.spendings (id, user_id, amount, note, label_id, objective_id, spent_on, source)
      select p.id, p.user_id, p.amount, p.note, (select l.id from public.labels l where l.id = p.label_id and l.user_id = v_user),
        (select o.id from public.objectives o where o.id = p.objective_id and o.user_id = v_user), (p.created_at at time zone 'Asia/Ho_Chi_Minh')::date, 'quick'
      from public.payments p where p.id in (one.id, other.id) and not p.incoming
      on conflict (id) do nothing;
  end if;
  return case when not one.incoming then one.id else other.id end;
end $$;
revoke execute on function public.mark_transfer from public, anon;
grant execute on function public.mark_transfer to authenticated, service_role;

-- Puts one account's last day in the bank's own order, by following its
-- balances, and keeps that when it leaves fewer gaps. Returns a gap to warn
-- about, and an earlier gap that has become smaller.
create function public.place_payments(p_user uuid, p_app text, p_account text) returns jsonb
language plpgsql set search_path = '' as $$
declare
  rows public.payments[];
  befores bigint[];
  n int;
  used boolean[];
  picks int[] := '{}';
  gaps bigint[] := '{}';
  at_balance bigint;
  pick int;
  found_row public.payments;
  open_gap uuid;
begin
  select array_agg(p order by p.placed_at), array_agg(p.balance - case when p.incoming then p.amount else -p.amount end order by p.placed_at), count(*)
    into rows, befores, n from public.payments p
    where p.user_id = p_user and p.app = p_app and p.account is not distinct from p_account and p.balance is not null and p.created_at > now() - interval '1 day';
  select p.balance into at_balance from public.payments p
    where p.user_id = p_user and p.app = p_app and p.account is not distinct from p_account and p.balance is not null and p.created_at <= now() - interval '1 day'
    order by p.placed_at desc limit 1;
  used := array_fill(false, array[n]);
  for step in 1..n loop
    -- What follows the balance, else the start of another run, else the oldest.
    select i into pick from generate_series(1, n) i where not used[i]
      order by (befores[i] = at_balance) desc nulls last,
        -- Money that went out and came back comes first, or it would be left over.
        (befores[i] = at_balance and exists (
          with recursive reach (b) as (select rows[i].balance union
            select rows[k].balance from reach join generate_series(1, n) k on not used[k] and k <> i and befores[k] = reach.b)
          select from reach where b = at_balance)) desc nulls last,
        exists (select from generate_series(1, n) k where not used[k] and k <> i and rows[k].balance = befores[i]), rows[i].created_at limit 1;
    used[pick] := true;
    picks := picks || pick;
    gaps := gaps || coalesce(befores[pick] - at_balance, 0);
    at_balance := rows[pick].balance;
  end loop;
  if (select count(*) from unnest(gaps) g where g <> 0) < (select count(*) from unnest(rows) p where p.gap <> 0) then
    for step in 1..n loop
      if rows[picks[step]].gap_message_id is not null or rows[picks[step]].gap_spending is not null then
        if gaps[step] <> rows[picks[step]].gap then
          found_row := rows[picks[step]];
          found_row.gap := gaps[step];
        end if;
      end if;
      update public.payments set gap = gaps[step], placed_at = rows[step].placed_at where id = rows[picks[step]].id;
    end loop;
  end if;
  select p.id into open_gap from public.payments p
    where p.user_id = p_user and p.app = p_app and p.account is not distinct from p_account and p.gap <> 0 and p.gap_message_id is null and p.gap_spending is null
      and p.created_at > now() - interval '1 day' order by p.placed_at desc limit 1;
  return jsonb_build_object('gap_id', open_gap) || case when found_row.id is not null and (found_row.gap = 0 or found_row.gap_spending is not null)
    then jsonb_build_object('found', found_row.id, 'found_message_id', found_row.gap_message_id, 'found_spending', found_row.gap_spending, 'still_missing', found_row.gap) else '{}'::jsonb end;
end $$;
revoke execute on function public.place_payments from public, anon, authenticated;
grant execute on function public.place_payments to service_role;

-- As in 0006, and it keeps the balance, looks for a gap, and recognises money
-- moved between the person's own banks. The new values
-- have defaults, so the bot that is still live can go on calling it.
drop function public.log_payment(uuid, text, boolean, bigint, text, text[], boolean, boolean, text, uuid, uuid, date);
create function public.log_payment(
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
      where s.user_id = p_user and s.amount = p_amount and s.created_at > now() - interval '3 days'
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
            where s.user_id = p_user and s.amount = p_amount and s.spent_on = p_day and s.created_at > now() - interval '2 hours'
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
