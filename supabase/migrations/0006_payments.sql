-- Payments read from phone notifications. The phone sends the text with a
-- private key. The text itself is never stored.

-- One key for each person. Only its hash is kept.
create table public.payment_keys (
  user_id uuid primary key references auth.users on delete cascade,
  key_hash text not null unique,
  created_at timestamptz not null default now(),
  used_at timestamptz
);

-- What was read in the last 7 days, to notice when two apps announce the same
-- payment. A 'saved' payment has a spending with the same id.
create table public.payments (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users on delete cascade,
  app text not null check (char_length(app) <= 40),
  state text not null check (state in ('saved', 'same', 'asked', 'in')),
  amount bigint not null check (amount > 0 and amount <= 100000000000),
  note text not null default '' check (char_length(note) <= 500),
  label_id uuid,
  objective_id uuid,
  names text[] not null default '{}', -- the apps this notification says were paid
  fingerprint text not null,
  twin uuid, -- the payment or spending that this one matches
  message_id bigint, -- the Telegram message about it
  created_at timestamptz not null default now()
);
create index payments_by_amount on public.payments (user_id, amount, created_at desc);

-- Only the telegram function uses these two tables.
alter table public.payment_keys enable row level security;
alter table public.payments enable row level security;
revoke all on public.payment_keys, public.payments from anon, authenticated;
grant select, insert, update, delete on public.payment_keys, public.payments to service_role;

-- Saves one payment, unless it was announced before. Two apps can announce the
-- same payment in the same second, so each person's payments go one by one.
-- better: this notification describes the payment better than a bank's does.
create function public.log_payment(
  p_user uuid, p_app text, p_in boolean, p_amount bigint, p_fingerprint text, p_names text[],
  p_better boolean, p_top_up boolean, p_note text, p_label uuid, p_objective uuid, p_day date
) returns jsonb language plpgsql set search_path = '' as $$
declare
  twin record;
  new_id uuid := gen_random_uuid();
  reason text;
  changed boolean := false;
begin
  perform pg_advisory_xact_lock(hashtextextended(p_user::text, 6));
  delete from public.payments where user_id = p_user and created_at < now() - interval '7 days';

  -- The phone sent the same notification twice.
  if exists (select from public.payments where user_id = p_user and app = p_app
      and fingerprint = p_fingerprint and created_at > now() - interval '2 minutes') then
    return jsonb_build_object('result', 'repeat');
  end if;

  if p_in then
    -- A refund, or money moved from another account of the same person.
    select s.id, s.note, s.shop into twin from public.spendings s
      where s.user_id = p_user and s.amount = p_amount and s.created_at > now() - interval '3 days'
        and not exists (select from public.payments p where p.user_id = p_user and p.state = 'in' and p.twin = s.id)
      order by s.created_at desc limit 1;
    insert into public.payments (id, user_id, app, state, amount, fingerprint, twin)
      values (new_id, p_user, p_app, 'in', p_amount, p_fingerprint, twin.id);
    return jsonb_build_object('result', 'in', 'twin', twin.id, 'note', coalesce(nullif(twin.note, ''), twin.shop));
  end if;

  -- The same amount in another app, which hasn't been matched with this app yet.
  select p.* into twin from public.payments p
    where p.user_id = p_user and p.app <> p_app and p.amount = p_amount and p.state in ('saved', 'asked')
      and p.created_at > now() - interval '10 minutes'
      and not exists (select from public.payments m where m.user_id = p_user and m.twin = p.id and m.app = p_app)
    order by (p.app = any (p_names) or p_app = any (p.names)) desc, p.created_at limit 1;
  if found and (twin.app = any (p_names) or p_app = any (twin.names)) then
    if p_better then
      -- Keeps what the person changed in the meantime.
      update public.spendings set note = p_note, label_id = p_label, objective_id = p_objective
        where id = twin.id and user_id = p_user and note = twin.note
          and label_id is not distinct from twin.label_id and objective_id is not distinct from twin.objective_id;
      changed := found;
      update public.payments set note = p_note, label_id = p_label, objective_id = p_objective where id = twin.id;
    end if;
    insert into public.payments (id, user_id, app, state, amount, names, fingerprint, twin)
      values (new_id, p_user, p_app, 'same', p_amount, p_names, p_fingerprint, twin.id);
    return jsonb_build_object('result', 'same', 'twin', twin.id, 'changed', changed, 'message_id', twin.message_id);
  elsif found then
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
          and not exists (select from public.payments p where p.user_id = p_user and (p.id = s.id or p.twin = s.id))
        order by s.created_at desc limit 1;
      if found then reason := 'typed'; elsif p_top_up then reason := 'top_up'; end if;
    end if;
  end if;

  insert into public.payments (id, user_id, app, state, amount, note, label_id, objective_id, names, fingerprint, twin)
    values (new_id, p_user, p_app, case when reason is null then 'saved' else 'asked' end, p_amount, p_note, p_label, p_objective, p_names, p_fingerprint,
      case when reason is not null then twin.id end);
  if reason is not null then
    return jsonb_build_object('result', 'asked', 'id', new_id, 'reason', reason, 'app', twin.app);
  end if;
  insert into public.spendings (id, user_id, amount, note, label_id, objective_id, spent_on, source)
    values (new_id, p_user, p_amount, p_note, p_label, p_objective, p_day, 'quick');
  return jsonb_build_object('result', 'saved', 'id', new_id);
end $$;
revoke execute on function public.log_payment from public, anon, authenticated;
grant execute on function public.log_payment to service_role;
