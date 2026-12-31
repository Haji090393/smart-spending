import { SUPABASE_KEY, SUPABASE_URL } from '../config.js';
import { addDays, toDate } from '../shared/dates.js';

export const client = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY);
export const { auth } = client;

async function ask(query) {
  const { data, error } = await query;
  if (error) throw error;
  return data;
}

const PAGE = 1000; // the most rows one request returns

export async function spendingsBetween(from, to) {
  const rows = [];
  for (;;) {
    const page = await ask(
      client
        .from('spendings')
        .select('*')
        .gte('spent_on', from)
        .lte('spent_on', to)
        .order('spent_on', { ascending: false })
        .order('created_at', { ascending: false })
        .order('id')
        .range(rows.length, rows.length + PAGE - 1),
    );
    rows.push(...page);
    if (page.length < PAGE) return rows;
  }
}

// Money in and out, read from the phone's notifications.
export async function movementsBetween(from, to) {
  const rows = [];
  for (;;) {
    const page = await ask(
      client
        .from('movements')
        .select('*')
        .gte('created_at', toDate(from).toISOString())
        .lt('created_at', toDate(addDays(to, 1)).toISOString())
        .order('placed_at')
        .order('id')
        .range(rows.length, rows.length + PAGE - 1),
    );
    rows.push(...page);
    if (page.length < PAGE) return rows;
  }
}

export const balances = () => ask(client.from('balances').select('*'));
// Removes an account that was entered by hand.
export const removeAccount = (name) => ask(client.from('balance_entries').delete().eq('name', name));
// Marks a bank movement as money moved between the person's own accounts.
export const markTransfer = (id, on) => ask(client.rpc('mark_transfer', { p_id: id, p_on: on }));

// Bills that friends pay back a part of. A payment is money that came in, and
// without one the friend paid in cash.
export const debts = () =>
  ask(client.from('debts').select('*').gt('remaining', 0).order('spent_on', { ascending: false }));
export const payBack = (spending, payment = null) =>
  ask(client.rpc('pay_back', { p_spending: spending, p_payment: payment }));
export const paybacksOf = (payment) => ask(client.from('paybacks').select('id').eq('payment_id', payment));
export const undoPayBack = (id) => ask(client.rpc('undo_pay_back', { p_id: id }));
// Money that a shop gave back comes off a spending. Without one it is only not
// income. returned is 'refund', 'cashback' or null for real money in.
export const refundSpending = (spending, payment) =>
  ask(client.rpc('refund_spending', { p_spending: spending, p_payment: payment }));
export const markReturned = (payment, returned) =>
  ask(client.rpc('mark_returned', { p_id: payment, p_as: returned }));
export const setOwed = (id, owed) => ask(client.rpc('set_owed', { p_id: id, p_owed: owed }));

// How much cash there should be now, from the last count on.
export const cashNow = () => ask(client.from('cash_now').select('amount,since,counted').maybeSingle());

// The latest choices, used to suggest a label. A guess is not a choice.
export const recentChoices = () =>
  ask(
    client
      .from('spendings')
      .select('shop,note,label_id')
      .not('label_id', 'is', null)
      .eq('guessed', false)
      .order('created_at', { ascending: false })
      .limit(300),
  );

export const list = (table, order) => ask(client.from(table).select('*').order(order));
export const insert = (table, rows) => ask(client.from(table).insert(rows).select());
export const update = (table, id, values) =>
  ask(client.from(table).update(values).eq('id', id).select().single());
export const remove = (table, ids) => ask(client.from(table).delete().in('id', [ids].flat()));

export async function loadSettings() {
  return (await ask(client.from('settings').select('*').maybeSingle())) ?? null;
}
export const saveSettings = (values) => ask(client.from('settings').upsert(values).select().single());

export const upsert = (table, rows) => ask(client.from(table).upsert(rows).select());
// Everything saved so far for each label with a target.
export const targetTotals = () => ask(client.from('target_totals').select('label_id,total'));

export const telegramAccount = () => ask(client.from('telegram_accounts').select('created_at').maybeSingle());
export const telegramCode = async () =>
  (await ask(client.from('telegram_codes').insert({}).select().single())).code;
// Row level security limits this to the person's own link.
export const disconnectTelegram = () =>
  ask(client.from('telegram_accounts').delete().not('user_id', 'is', null));
