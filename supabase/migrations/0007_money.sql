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
  drop constraint payments_state_check,
  add constraint payments_state_check check (state in ('saved', 'same', 'asked', 'skipped', 'in'));
update public.payments set placed_at = created_at;
create index payments_by_place on public.payments (user_id, app, account, placed_at desc);

create policy "see own" on public.payments for select to authenticated using ((select auth.uid()) = user_id);
grant select (id, user_id, app, state, amount, note, balance, account, placed_at, gap, gap_spending, twin, created_at) on public.payments to authenticated;

-- A movement with the spending it is counted as, if there is one.
create view public.movements with (security_invoker = true) as
  select p.id, p.user_id, p.app, p.state, p.amount, p.note, p.balance, p.account, p.placed_at, p.gap, p.gap_spending, p.twin, p.created_at,
    to_jsonb(s) as spending
  from public.payments p
  left join public.spendings s on s.user_id = p.user_id
    and s.id = case p.state when 'in' then null when 'same' then p.twin when 'skipped' then p.twin else p.id end;
revoke all on public.movements from anon, authenticated;
grant select on public.movements to authenticated, service_role;

-- As in 0006, and it keeps the balance and looks for a gap. The two new values
-- have defaults, so the bot that is still live can go on calling it.
drop function public.log_payment(uuid, text, boolean, bigint, text, text[], boolean, boolean, text, uuid, uuid, date);
create function public.log_payment(
  p_user uuid, p_app text, p_in boolean, p_amount bigint, p_fingerprint text, p_names text[],
  p_better boolean, p_top_up boolean, p_note text, p_label uuid, p_objective uuid, p_day date,
  p_balance bigint default null, p_account text default null
) returns jsonb language plpgsql set search_path = '' as $$
declare
  twin record;
  last public.payments;
  late public.payments;
  before bigint := p_balance - case when p_in then p_amount else -p_amount end;
  late_before bigint;
  v_gap bigint := 0;
  v_placed timestamptz := clock_timestamp();
  new_id uuid := gen_random_uuid();
  reason text;
  changed boolean := false;
  result jsonb;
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
      if before <> last.balance then
        -- Notifications can arrive in another order. This one may be what an
        -- earlier gap was missing.
        select * into late from public.payments p
          where p.user_id = p_user and p.app = p_app and p.account is not distinct from p_account
            and p.gap <> 0 and p.created_at > now() - interval '1 day'
            and p.balance - case when p.state = 'in' then p.amount else -p.amount end in (p_balance, before + p.gap)
          order by p.placed_at desc limit 1;
        if late.id is not null then
          late_before := late.balance - case when late.state = 'in' then late.amount else -late.amount end;
          v_gap := before - (late_before - late.gap);
          v_placed := late.placed_at - interval '1 microsecond';
          late.gap := late_before - p_balance;
          update public.payments set gap = late.gap where id = late.id;
        else
          v_gap := before - last.balance;
        end if;
      end if;
    end if;
  elsif exists (select from public.payments where user_id = p_user and app = p_app
      and fingerprint = p_fingerprint and created_at > now() - interval '2 minutes') then
    return jsonb_build_object('result', 'repeat');
  end if;

  if p_in then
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

  update public.payments set balance = p_balance, account = p_account, gap = v_gap, placed_at = v_placed where id = new_id;
  return result || jsonb_build_object('id', new_id, 'gap', v_gap)
    || case when late.id is not null and (late.gap = 0 or late.gap_spending is not null)
      then jsonb_build_object('found', late.id, 'found_message_id', late.gap_message_id, 'found_spending', late.gap_spending, 'still_missing', late.gap) else '{}'::jsonb end;
end $$;
revoke execute on function public.log_payment from public, anon, authenticated;
grant execute on function public.log_payment to service_role;
