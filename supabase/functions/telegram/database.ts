// Reading a person's data. This key can read everyone's rows, so every query
// names the person.
// deno-lint-ignore-file no-explicit-any
import { createClient } from 'npm:@supabase/supabase-js@2';
import { addDays, monthStart } from '../../../public/js/shared/dates.js';
import { moneyList } from '../../../public/js/shared/payments.js';
import { budgetAt, scopes } from '../../../public/js/shared/plan.js';
import { env } from './telegram.ts';

export const db = createClient(env('SUPABASE_URL'), env('SUPABASE_SERVICE_ROLE_KEY'), {
  auth: { persistSession: false },
});

export const vietnamDay = (date: Date) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh' }).format(date);

export async function ask(query: any): Promise<any> {
  const { data, error } = await query;
  if (error) throw error;
  return data;
}

// This key can read everyone's rows, so every query names the person.
export const mine = (table: string, user: string, columns = '*') =>
  db.from(table).select(columns).eq('user_id', user);

export async function spendings(user: string, from: string) {
  const rows = [];
  for (;;) {
    const page = await ask(
      mine('spendings', user)
        .gte('spent_on', from)
        .order('spent_on')
        .order('id')
        .range(rows.length, rows.length + 999),
    );
    rows.push(...page);
    if (page.length < 1000) return rows;
  }
}

export type Label = { id: string; name: string };

// Objectives, wallets and labels, as plan.js expects them, with the amounts of
// this month. budgets has the amounts of every month.
export async function planOf(user: string) {
  const [objectives, wallets, labels, budgets] = await Promise.all([
    ...['objectives', 'wallets', 'labels'].map((table) => ask(mine(table, user).order('position'))),
    ask(mine('month_budgets', user).order('month')),
  ]);
  return budgetAt({ objectives, wallets, labels, budgets }, budgets, monthStart(vietnamDay(new Date())));
}

export async function everything(user: string, today: string) {
  const from = [monthStart(today), addDays(today, -14)].sort()[0];
  const [rows, plan, settings, supplies] = await Promise.all([
    spendings(user, from),
    planOf(user),
    ask(mine('settings', user).maybeSingle()),
    ask(mine('supplies', user)),
  ]);
  const month = rows.filter((r) => r.spent_on >= monthStart(today) && r.spent_on <= today);
  return { rows, month, data: plan, settings: settings ?? {}, supplies };
}

// The latest choices, used to suggest a label. A guess is not a choice.
export const choices = (user: string) =>
  ask(
    mine('spendings', user, 'shop,note,label_id')
      .not('label_id', 'is', null)
      .eq('guessed', false)
      .order('created_at', { ascending: false })
      .limit(300),
  );

// The payment that a notification had saved shortly before the same amount was
// typed by hand, unless the person has already told them apart.
export async function notified(user: string, id: string) {
  const [typed] = await ask(mine('spendings', user).eq('id', id));
  if (!typed) return undefined;
  const rows = await ask(
    mine('movements', user)
      .eq('state', 'saved')
      .eq('amount', typed.amount)
      .is('twin', null)
      .not('spending', 'is', null)
      .neq('id', id)
      .lt('created_at', typed.created_at)
      .gt('created_at', new Date(Date.parse(typed.created_at) - 2 * 3600e3).toISOString())
      .order('created_at', { ascending: false })
      .limit(1),
  );
  return rows[0] && { ...rows[0], typed };
}

// Money in and out since a day, matched with the spending.
export async function moneySince(user: string, from: string) {
  const [movements, rows, data] = await Promise.all([
    ask(
      mine('movements', user)
        .gte('created_at', `${from}T00:00:00+07:00`)
        .order('placed_at', { ascending: false })
        .limit(1000),
    ),
    spendings(user, from),
    planOf(user),
  ]);
  const aside = new Set(
    scopes(data)
      .flatMap((s) => s.setAside(rows))
      .map((r) => r.id),
  );
  const list = moneyList(
    movements,
    rows,
    (at: string) => vietnamDay(new Date(at)),
    (s: { id: string }) => aside.has(s.id),
  );
  return { list, data, rows };
}

// Bills that friends still have to pay back, the newest first.
export const debts = (user: string) =>
  ask(mine('debts', user).gt('remaining', 0).order('spent_on', { ascending: false }).limit(50));

export const owner = async (chat: number): Promise<string | undefined> =>
  (await ask(db.from('telegram_accounts').select('user_id').eq('chat_id', chat).maybeSingle()))?.user_id;
