-- For the monthly report: days a person says they spent nothing, and one
-- habit at a time that they chose to cut back on.

create table public.quiet_days (
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  day date not null,
  primary key (user_id, day)
);

create table public.cuts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  objective_id uuid not null,
  label_id uuid, -- set when the habit is a whole label
  key text not null default '' check (char_length(key) <= 500), -- else the shop or note, without accents
  name text not null check (char_length(name) between 1 and 500),
  weekly_before numeric(6, 2) not null check (weekly_before > 0),
  weekly_times int not null check (weekly_times >= 0),
  average bigint not null check (average > 0),
  started_on date not null,
  ended_on date,
  created_at timestamptz not null default now(),
  check ((label_id is null) = (key <> '')),
  foreign key (user_id, objective_id) references public.objectives (user_id, id) on delete cascade,
  foreign key (user_id, label_id) references public.labels (user_id, id) on delete cascade
);
create unique index cuts_one_at_a_time on public.cuts (user_id, objective_id) where ended_on is null;
create index cuts_by_objective on public.cuts (user_id, objective_id);
create index cuts_by_label on public.cuts (user_id, label_id);

do $$
declare t text;
begin
  foreach t in array array['quiet_days', 'cuts'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select, insert, update, delete on public.%I to authenticated, service_role', t);
    execute format(
      'create policy "own rows" on public.%I for all to authenticated
         using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id)', t);
  end loop;
end $$;
