import { SUPABASE_KEY, SUPABASE_URL } from './config.js';

export const client = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY);

async function ask(query) {
  const { data, error } = await query;
  if (error) throw error;
  return data;
}

const PAGE = 1000; // the most rows one request returns

export async function spendingsBetween(from, to) {
  const rows = [];
  for (;;) {
    const page = await ask(client.from('spendings').select('*')
      .gte('spent_on', from).lte('spent_on', to)
      .order('spent_on', { ascending: false }).order('created_at', { ascending: false }).order('id')
      .range(rows.length, rows.length + PAGE - 1));
    rows.push(...page);
    if (page.length < PAGE) return rows;
  }
}

// The latest choices, used to suggest a label.
export const recentChoices = () =>
  ask(client.from('spendings').select('shop,note,label_id').not('label_id', 'is', null).order('created_at', { ascending: false }).limit(300));

export const list = (table, order) => ask(client.from(table).select('*').order(order));
export const insert = (table, rows) => ask(client.from(table).insert(rows).select());
export const update = (table, id, values) => ask(client.from(table).update(values).eq('id', id).select().single());
export const remove = (table, ids) => ask(client.from(table).delete().in('id', [ids].flat()));

export async function loadSettings() {
  return (await ask(client.from('settings').select('*').maybeSingle())) ?? null;
}
export const saveSettings = (values) => ask(client.from('settings').upsert(values).select().single());

// Runs once for a new account. Two open tabs can't create the labels twice.
export async function startAccount(labels) {
  await ask(client.from('labels').upsert(labels, { onConflict: 'user_id,name', ignoreDuplicates: true }));
  return saveSettings({ monthly_budget: null, weekly_goal: null });
}

export const telegramAccount = () => ask(client.from('telegram_accounts').select('created_at').maybeSingle());
export const telegramCode = async () => (await ask(client.from('telegram_codes').insert({}).select().single())).code;
// Row level security limits this to the person's own link.
export const disconnectTelegram = () => ask(client.from('telegram_accounts').delete().not('user_id', 'is', null));
