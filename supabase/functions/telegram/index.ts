// The Telegram bot. Routes:
//   /telegram          messages from Telegram
//   /telegram/evening  the daily message, called by the database schedule
//   /telegram/budget   asks for next month's budget, called by the schedule
//   /telegram/setup    tells Telegram where to send messages; run once
//   /telegram/status   what Telegram says about its deliveries to this bot
//   /telegram/payment  a payment notification, sent by the person's phone
import { createClient } from 'npm:@supabase/supabase-js@2';
import { boughtSupplies, budgetMessage, crossedLimits, eveningMessage, scopes, weekMessage } from '../../../public/js/alerts.js';
import { addDays, addMonths, formatDay, monthStart } from '../../../public/js/dates.js';
import { formatMoney, parseQuick } from '../../../public/js/money.js';
import { appOf, moneyList, readPayment, showNotification } from '../../../public/js/payments.js';
import { budgetAt, budgetDue, budgetRow, givenFor, limitsOf, placeFor, scopeOf } from '../../../public/js/plan.js';
import { byLabel, sum } from '../../../public/js/report.js';

const env = (name: string) => Deno.env.get(name) ?? '';
const TOKEN = env('TELEGRAM_BOT_TOKEN');
const API = env('TELEGRAM_API') || 'https://api.telegram.org';
const APP = 'https://smart-spending-ten.vercel.app';
const db = createClient(env('SUPABASE_URL'), env('SUPABASE_SERVICE_ROLE_KEY'), { auth: { persistSession: false } });

const HELP = `Send what you spent, such as:
45k lunch
1tr2 rent
gạo 5kg 185.000

Name family or business to log there, such as “2tr lunch for business”.
Paid for someone else? “480k dinner for friends” counts in Giving.
If I pick the wrong label, tap Change label and I'll remember it.

/today shows today's spending
/week shows this week
/money lists money in and out for 7 days
/auto logs payments from your iPhone's notifications

To scan a receipt, open ${APP}`;

const vietnamDay = (date: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh' }).format(date);

async function sha256(text: string) {
  const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));
  return [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
}
// Always the same id for the same text, so that nothing is saved twice.
async function idFrom(text: string) {
  const hash = await sha256(text);
  return `${hash.slice(0, 8)}-${hash.slice(8, 12)}-4${hash.slice(13, 16)}-8${hash.slice(17, 20)}-${hash.slice(20, 32)}`;
}
const webhookSecret = () => sha256(`${TOKEN}:webhook`);

async function telegram(method: string, body: unknown) {
  const response = await fetch(`${API}/bot${TOKEN}/${method}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const result = await response.json();
  if (!result.ok) console.error(method, result.error_code, result.description);
  return result;
}
const say = (chat_id: number, text: string, buttons?: unknown[][]) =>
  telegram('sendMessage', { chat_id, text, link_preview_options: { is_disabled: true }, ...(buttons && { reply_markup: { inline_keyboard: buttons } }) });

// Tries again when Telegram is busy or can't be reached.
async function sayAgain(chat: number, text: string, buttons?: unknown[][]) {
  for (let attempt = 1; ; attempt += 1) {
    const result = await say(chat, text, buttons).catch((error) => ({ ok: false, error_code: 0, description: String(error?.name) }));
    // Any other refusal, such as a blocked bot, would be the same next time.
    if (result.ok || attempt === 3 || (result.error_code && result.error_code !== 429 && result.error_code < 500)) return result;
    await new Promise((resolve) => setTimeout(resolve, attempt * 1500));
  }
}

// deno-lint-ignore no-explicit-any
async function ask(query: any): Promise<any> {
  const { data, error } = await query;
  if (error) throw error;
  return data;
}

// This key can read everyone's rows, so every query names the person.
const mine = (table: string, user: string, columns = '*') => db.from(table).select(columns).eq('user_id', user);

async function spendings(user: string, from: string) {
  const rows = [];
  for (;;) {
    const page = await ask(mine('spendings', user).gte('spent_on', from).order('spent_on').order('id').range(rows.length, rows.length + 999));
    rows.push(...page);
    if (page.length < 1000) return rows;
  }
}

type Label = { id: string; name: string };

// Objectives, wallets and labels, as plan.js expects them, with the amounts of
// this month. budgets has the amounts of every month.
async function planOf(user: string) {
  const [objectives, wallets, labels, budgets] = await Promise.all([
    ...['objectives', 'wallets', 'labels'].map((table) => ask(mine(table, user).order('position'))), ask(mine('month_budgets', user).order('month')),
  ]);
  return budgetAt({ objectives, wallets, labels, budgets }, budgets, monthStart(vietnamDay(new Date())));
}

async function everything(user: string, today: string) {
  const from = [monthStart(today), addDays(today, -14)].sort()[0];
  const [rows, plan, settings, supplies] = await Promise.all([
    spendings(user, from), planOf(user), ask(mine('settings', user).maybeSingle()), ask(mine('supplies', user)),
  ]);
  const month = rows.filter((r) => r.spent_on >= monthStart(today) && r.spent_on <= today);
  return { rows, month, data: plan, settings: settings ?? {}, supplies };
}

async function link(chat: number, code: string) {
  const [found] = await ask(db.from('telegram_codes').delete().eq('code', code).gt('expires_at', new Date().toISOString()).select());
  if (!found) return say(chat, `This link has expired. Open ${APP}, tap the bell on the Money out screen and connect again.`);
  // A chat belongs to one account, so linking moves it to the newest one.
  await ask(db.from('telegram_accounts').delete().eq('chat_id', chat));
  await ask(db.from('telegram_accounts').upsert({ user_id: found.user_id, chat_id: chat }));
  return say(chat, `✅ Connected.\n\n${HELP}`);
}

// One objective's labels, then a way to the other objectives.
// deno-lint-ignore no-explicit-any
const labelButtons = (id: string, data: any, scope: any) => {
  const pairs = (buttons: unknown[]) => Array.from({ length: Math.ceil(buttons.length / 2) }, (_, i) => buttons.slice(i * 2, i * 2 + 2));
  return [
    ...pairs(scope.labels.slice(0, 40).map((l: Label) => ({ text: l.name, callback_data: `set:${id}:${l.id.slice(0, 8)}` }))),
    ...pairs(scopes(data).filter((s) => s.objective.id !== scope.objective.id).map((s) => ({ text: `${s.name} →`, callback_data: `move:${id}:${s.objective.id.slice(0, 8)}` }))),
  ];
};
// deno-lint-ignore no-explicit-any
const scopeWith = (data: any, row: any) => scopes(data).find((s) => s.all([row]).length) ?? scopeOf(data);
// "Food · Eating out", with the objective when there are several.
// deno-lint-ignore no-explicit-any
function place(data: any, row: any) {
  const scope = scopeWith(data, row);
  const label = data.labels.find((l: Label) => l.id === row.label_id);
  return [data.objectives.length > 1 && scope.name, scope.wallet(row)?.name, label?.name ?? 'No label yet'].filter(Boolean).join(' · ');
}
// Offered only where it changes something: with a Giving wallet, and for a
// spending that isn't in it already.
// deno-lint-ignore no-explicit-any
function giveButton(data: any, row: any) {
  if (!scopeWith(data, row).isGiven({ ...row, given: true })) return [];
  return [[{ text: row.given ? 'It was for me' : 'For someone else', callback_data: `give:${row.id}:${row.given ? 0 : 1}` }]];
}
// deno-lint-ignore no-explicit-any
const savedButtons = (data: any, row: any, bank = false) => [
  [{ text: 'Change label', callback_data: `pick:${row.id}` }, { text: 'Undo', callback_data: `undo:${row.id}` }],
  ...giveButton(data, row),
  ...(bank ? [[{ text: 'My own transfer', callback_data: `own:${row.id}` }]] : []),
];

// The latest choices, used to suggest a label.
const choices = (user: string) =>
  ask(mine('spendings', user, 'shop,note,label_id').not('label_id', 'is', null).order('created_at', { ascending: false }).limit(300));

async function log(chat: number, user: string, messageId: number, text: string) {
  const quick = parseQuick(text);
  if (!quick) return say(chat, HELP);
  const today = vietnamDay(new Date());
  const [{ month, data, settings, supplies }, history] = await Promise.all([
    everything(user, today),
    choices(user),
  ]);
  const amount = Number(quick.amount);
  if (amount < 1000) return say(chat, `Did you mean ${amount}k? Please send it again, such as “${`${amount}k ${quick.note}`.trim()}”.`);
  if (amount > 1e11) return say(chat, 'That amount is too large. Please check it.');

  const { scope, label_id } = placeFor(quick.note, data, history);
  // The id comes from the message, so a message Telegram sends twice is saved once.
  const id = await idFrom(`${chat}:${messageId}`);
  const row = { id, user_id: user, amount, note: quick.note.slice(0, 500), shop: '', label_id, objective_id: scope.objective.id, given: givenFor(quick.note, scope, label_id), spent_on: today, source: 'quick' };
  const { error } = await db.from('spendings').insert(row);
  if (error?.code === '23505') return undefined;
  if (error) throw error;

  await confirm(chat, user, row, { month, data, settings, supplies });
  const same = await notified(user, id);
  if (same) {
    await say(chat, `${appOf(same.app).name} already showed the same amount, saved as “${same.spending.note || same.spending.shop || 'no note'}”. Is this the same payment?`, [[{ text: 'Same payment', callback_data: `join:${id}` }, { text: 'Keep both', callback_data: `keep:${id}` }]]);
  }
  return undefined;
}

// The payment that a notification had saved shortly before the same amount was
// typed by hand, unless the person has already told them apart.
async function notified(user: string, id: string) {
  const [typed] = await ask(mine('spendings', user).eq('id', id));
  if (!typed) return undefined;
  const rows = await ask(mine('movements', user).eq('state', 'saved').eq('amount', typed.amount).is('twin', null).not('spending', 'is', null).neq('id', id)
    .lt('created_at', typed.created_at).gt('created_at', new Date(Date.parse(typed.created_at) - 2 * 3600e3).toISOString()).order('created_at', { ascending: false }).limit(1));
  return rows[0] && { ...rows[0], typed };
}

// Tells the person what was saved, with the limits it crossed and the supplies
// it bought. Returns the id of the message.
// deno-lint-ignore no-explicit-any
async function confirm(chat: number, user: string, row: any, { month, data, settings, supplies }: any, original = '', bank = false): Promise<number | undefined> {
  const scope = scopeOf(data, row.objective_id);
  const label = scope.labels.find((l: Label) => l.id === row.label_id);
  const lines = [`✅ ${formatMoney(row.amount)}${row.note ? ` · ${row.note}` : ''}`, place(data, row)];
  if (settings.alert_limits !== false) lines.push(...crossedLimits(limitsOf(scope), month, [...month, row]).map((l: string) => `⚠️ ${l}`));
  for (const { supply, day } of boughtSupplies(supplies, [row])) {
    await ask(db.from('supplies').update({ last_bought: day }).eq('id', supply.id).eq('user_id', user));
    lines.push(`🧺 ${supply.name} marked as bought.`);
  }
  if (original) lines.push('', original);
  const sent = await sayAgain(chat, lines.join('\n'), label ? savedButtons(data, row, bank) : [...labelButtons(row.id, data, scope), ...savedButtons(data, row, bank).map((b, i) => (i ? b : b.slice(1)))]);
  return sent.result?.message_id;
}

// Payments from the phone's notifications -----------------------------------

const newKey = () => [...crypto.getRandomValues(new Uint8Array(24))].map((b) => b.toString(16).padStart(2, '0')).join('');

async function connectPhone(chat: number, user: string) {
  const key = newKey();
  await ask(db.from('payment_keys').upsert({ user_id: user, key_hash: await sha256(key), created_at: new Date().toISOString(), used_at: null }));
  const address = `${env('SUPABASE_URL')}/functions/v1/telegram/payment`;
  return say(chat, `Log payments from your iPhone's notifications. You need iOS 27 or later.

1. In Shortcuts, tap +, then Edit > Automation > Notification. Choose your bank, Grab and Be apps. Add no filter.
2. Add the action Get Contents of URL and paste the address (first button below).
3. Open that action's options. Set Method to POST and Request Body to JSON.
4. Add a Text field named key, and paste your key as its value (second button).
5. Add three more Text fields, named app, title and text. For each value: tap it, tap Select Variable, and choose Notification (it may be called Shortcut Input). Then tap the blue word that appears and choose:
• app → App
• title → Title
• text → Body
6. Turn off Confirm Before Run. In the shortcut's Info > Privacy, turn on Allow Running When Locked. If your iPhone asks about the connection, choose Always Allow.

I'll write here when the first notification arrives.

Every notification from the apps you choose is sent to Smart Spending. I show each one here, without login codes and full account numbers. Smart Spending keeps the amount, a short description, the last 4 digits of the account and the balance, to notice when one is missing. Money coming in and offers are not saved as spending.

Keep the key private. Send /auto again for a new key, or /auto_off to stop.`, [
    [{ text: 'Copy the address', copy_text: { text: address } }],
    [{ text: 'Copy your key', copy_text: { text: key } }],
  ]);
}

// deno-lint-ignore no-explicit-any
async function payment(body: any) {
  const key = typeof body?.key === 'string' ? body.key.trim() : '';
  const [found] = /^[0-9a-f]{48}$/.test(key) ? await ask(db.from('payment_keys').select('user_id,used_at').eq('key_hash', await sha256(key))) : [];
  if (!found) return Response.json({ ok: false, problem: 'Unknown key' }, { status: 401 });
  const user: string = found.user_id;
  const chat = (await ask(mine('telegram_accounts', user, 'chat_id').maybeSingle()))?.chat_id;
  const tell = (text: string, buttons?: unknown[][]) => (chat ? sayAgain(chat, text, buttons) : undefined);
  await ask(db.from('payment_keys').update({ used_at: new Date().toISOString() }).eq('user_id', user));
  if (!found.used_at) await tell("📱 Your iPhone is connected. Payments from its notifications will show up here.");
  let gap: string | undefined;
  try {
    gap = await savePayment(user, chat, body, tell);
  } catch (error) {
    console.error('payment', error);
    await tell(`${appOf(body.app).name} sent this, but I could not save it. If you paid something, send it like “45k lunch”.\n\n${showNotification(body)}`);
    return Response.json({ ok: false, problem: 'Not saved' }, { status: 500 });
  }
  if (gap && chat) {
    // The phone gets its answer now. The warning waits for notifications that
    // may still be on their way.
    const warning = warnOfGap(user, chat, gap).catch((error) => console.error('gap', error));
    // deno-lint-ignore no-explicit-any
    const runtime = (globalThis as any).EdgeRuntime;
    if (runtime?.waitUntil) runtime.waitUntil(warning);
  }
  return Response.json({ ok: true });
}

// The bank's balance moved more than its notifications explain.
async function warnOfGap(user: string, chat: number, id: string) {
  await new Promise((resolve) => setTimeout(resolve, Number(env('GAP_WAIT_MS') || 20000)));
  // Several notifications can lead here, so the first one claims the warning.
  const [row] = await ask(db.from('payments').update({ gap_message_id: 0 }).eq('id', id).eq('user_id', user).neq('gap', 0).is('gap_message_id', null).select());
  if (!row) return;
  const amount = formatMoney(Math.abs(row.gap));
  const bank = appOf(row.app).name;
  const sent = row.gap < 0
    ? await sayAgain(chat, `⚠️ ${amount} left ${bank} without a notification reaching me, since the one before. It can be one payment or several. Please check your ${bank} app.`, [[{ text: 'Save it as spending', callback_data: `gap:${id}` }]])
    : await sayAgain(chat, `⚠️ ${amount} came into ${bank} without a notification reaching me, since the one before. It is not counted as spending.`);
  if (sent.result?.message_id) await ask(db.from('payments').update({ gap_message_id: sent.result.message_id }).eq('id', id).eq('user_id', user));
}

// Saves one notification. Returns its id when money moved unseen before it.
// deno-lint-ignore no-explicit-any
async function savePayment(user: string, chat: number | undefined, body: any, tell: (text: string, buttons?: unknown[][]) => unknown): Promise<string | undefined> {
  const part = (name: string) => String(body[name] ?? '').slice(0, 2000);
  const notification = { app: part('app'), title: part('title'), subtitle: part('subtitle'), text: part('text') };
  if (!`${notification.title}${notification.subtitle}${notification.text}`.trim()) {
    await tell('A notification arrived without its text. In the shortcut, check that title and text use the notification\'s Title and Body, and that your bank app shows previews in Settings > Notifications.');
    return undefined;
  }
  const read = readPayment(notification);
  // Every notification is shown, so the person can see that none is missing.
  const original = showNotification(notification);
  if (read.kind === 'ignore') {
    await tell(`${read.app.name} sent this. Nothing was saved.\n\n${original}`);
    return undefined;
  }
  if (read.kind === 'unsure') {
    await tell(`${read.app.name} sent a notification with an amount that I can't read. If you paid something, send it like “45k lunch”.\n\n${original}`);
    return undefined;
  }
  const today = vietnamDay(new Date());
  const [all, history] = await Promise.all([everything(user, today), choices(user)]);
  const { scope, label_id } = placeFor(read.note, all.data, history);
  const row = { amount: read.amount, note: read.note, shop: '', label_id, objective_id: scope.objective.id, spent_on: today };
  const saved = await ask(db.rpc('log_payment', {
    p_user: user, p_app: read.app.key, p_in: read.kind === 'in', p_amount: read.amount, p_names: read.names,
    p_fingerprint: await sha256(Object.values(notification).join('\n')), p_better: !read.app.bank, p_top_up: read.topUp,
    p_note: row.note, p_label: label_id, p_objective: scope.objective.id, p_day: today,
    p_balance: read.balance ?? null, p_account: read.account ?? null, p_bank: Boolean(read.app.bank), p_mentions: read.mentions ?? [],
  }));
  const amount = formatMoney(read.amount);

  if (saved.found && chat) {
    const text = `✅ The missing ${amount} arrived after all.`;
    // The warning was already answered with a spending, so this one is extra.
    if (saved.found_spending) {
      const rest = saved.still_missing < 0 ? ` ${formatMoney(-saved.still_missing)} is still missing.` : '';
      await tell(`${text}${rest} You had saved it already, so it may be counted twice.`, [[{ text: rest ? 'Keep only the rest' : 'Remove the extra one', callback_data: `less:${saved.found}` }]]);
    } else if (saved.found_message_id) await telegram('editMessageText', { chat_id: chat, message_id: saved.found_message_id, text });
  }
  // The same amount went the other way in another account, but hours apart.
  const maybe = saved.maybe ? `\n${appOf(saved.maybe).name} showed the same amount the other way. If you moved it between your accounts, tap My own transfer.` : '';
  const own = read.app.bank ? [[{ text: 'My own transfer', callback_data: `own:${saved.id}` }]] : [];
  if (saved.result === 'transfer') {
    const other = saved.other ? appOf(saved.other).name : 'your other account';
    const [from, to] = read.kind === 'in' ? [other, read.app.name] : [read.app.name, other];
    await tell(`↔️ ${amount} moved from ${from} to ${to}. It is your own transfer, so it is not counted as spending or money in.\n\n${original}`, [[{ text: 'Not a transfer', callback_data: `real:${saved.id}` }]]);
    if (chat && saved.message_id) await telegram('editMessageText', { chat_id: chat, message_id: saved.message_id, text: `↔️ ${amount} · Your own transfer, not counted.` });
  }
  if (saved.result === 'in' && !saved.twin) await tell(`${amount} came into ${read.app.name}. It is not counted as spending.${maybe}\n\n${original}`, own);
  if (saved.result === 'in' && saved.twin) {
    await tell(`${amount} came into ${read.app.name}, the same amount as “${saved.note || 'a spending'}”. If it's a refund or money you moved between your accounts, remove that spending.${maybe}\n\n${original}`, [[{ text: 'Remove spending', callback_data: `undo:${saved.twin}` }], ...own]);
  }
  if (saved.result === 'same') await tell(`${amount} from ${read.app.name} was already shown, so it is counted once.\n\n${original}`);
  if (saved.result === 'same' && saved.changed && chat && saved.message_id) await redraw(chat, user, saved.message_id, saved.twin, all.data);
  if (saved.result === 'asked') {
    const other = saved.app ? appOf(saved.app).name : '';
    // deno-lint-ignore no-explicit-any
    const why = ({
      app: `${other} already showed the same amount. Is this another payment?`,
      transfer: `The same amount just came into ${other}. Is this a spending?`,
      typed: 'You logged the same amount a short while ago. Is this another payment?',
      top_up: 'This looks like money moved to your e-wallet. Is it a spending?',
    } as any)[saved.reason];
    await tell(`${amount} · ${read.note}, from ${read.app.name}\n${why}\n\n${original}`, [[{ text: 'Yes, save it', callback_data: `add:${saved.id}` }, { text: 'No', callback_data: `skip:${saved.id}` }], ...own]);
  }
  if (saved.result === 'saved' && chat) {
    const message_id = await confirm(chat, user, { ...row, id: saved.id }, all, `${maybe.trim()}${maybe ? '\n\n' : ''}${original}`, Boolean(read.app.bank));
    if (message_id) await ask(db.from('payments').update({ message_id }).eq('id', saved.id).eq('user_id', user));
    // Another app may have described it better while the message was on its way.
    const [now] = await ask(mine('spendings', user).eq('id', saved.id));
    if (message_id && now && now.note !== row.note) await redraw(chat, user, message_id, saved.id, all.data);
  }
  return saved.gap_id ?? undefined;
}

// deno-lint-ignore no-explicit-any
async function redraw(chat: number, user: string, message_id: number, id: string, data: any) {
  const [row] = await ask(mine('spendings', user).eq('id', id));
  if (!row) return;
  const [movement] = await ask(mine('payments', user, 'bank').eq('id', id));
  await telegram('editMessageText', {
    chat_id: chat, message_id, text: `✅ ${formatMoney(row.amount)}${row.note ? ` · ${row.note}` : ''}\n${place(data, row)}`,
    reply_markup: { inline_keyboard: savedButtons(data, row, movement?.bank) },
  });
}

async function press(query: { id: string; data?: string; message?: { message_id: number; chat: { id: number } } }) {
  await telegram('answerCallbackQuery', { callback_query_id: query.id });
  const chat = query.message?.chat.id;
  const [action, id, short] = (query.data ?? '').split(':');
  if (chat && action === 'budget' && id === 'keep' && /^\d{4}-\d{2}-01$/.test(short ?? '')) return keepBudget(chat, query.message!.message_id, short);
  if (!chat || !/^[0-9a-f-]{36}$/.test(id ?? '')) return;
  const user = await owner(chat);
  if (!user) return;
  const edit = (text: string, buttons: unknown[][] = []) => telegram('editMessageText', { chat_id: chat, message_id: query.message!.message_id, text, reply_markup: { inline_keyboard: buttons } });

  if (action === 'undo') {
    const [gone] = await ask(db.from('spendings').delete().eq('id', id).eq('user_id', user).select());
    await edit(gone ? `↩️ Removed ${formatMoney(gone.amount)}${gone.note ? ` · ${gone.note}` : ''}` : 'This was already removed.');
    return;
  }
  if (action === 'skip') {
    await ask(db.from('payments').update({ state: 'skipped' }).eq('id', id).eq('user_id', user).eq('state', 'asked'));
    return edit('Not saved.');
  }
  if (action === 'join' || action === 'keep') {
    const same = await notified(user, id);
    if (!same) return edit('This was already answered.');
    if (action === 'keep') {
      await ask(db.from('payments').update({ twin: id }).eq('id', same.id).eq('user_id', user));
      return edit('Kept both.');
    }
    // The person's own words and label are the better ones.
    const { typed, spending } = same;
    const better = { note: typed.note || spending.note, given: typed.given || spending.given, ...(typed.label_id && { label_id: typed.label_id, objective_id: typed.objective_id }) };
    await ask(db.from('spendings').update(better).eq('id', spending.id).eq('user_id', user));
    await ask(db.from('spendings').delete().eq('id', id).eq('user_id', user));
    return edit(`Counted once: ${formatMoney(spending.amount)}${better.note ? ` · ${better.note}` : ''}`);
  }
  if (action === 'less') {
    const [movement] = await ask(mine('payments', user).eq('id', id));
    if (!movement?.gap_spending) return edit('This was already removed.');
    const extra = movement.gap < 0 ? db.from('spendings').update({ amount: -movement.gap }) : db.from('spendings').delete();
    await ask(extra.eq('id', movement.gap_spending).eq('user_id', user));
    return edit(movement.gap < 0 ? `Changed to ${formatMoney(-movement.gap)}, which is still missing.` : 'Removed the extra one.');
  }
  if (action === 'own') {
    await ask(db.rpc('mark_transfer', { p_id: id, p_on: true, p_user: user }));
    const [row] = await ask(mine('payments', user).eq('id', id));
    return row?.state === 'transfer' ? edit(`↔️ ${formatMoney(row.amount)} · Your own transfer, not counted.`, [[{ text: 'Not a transfer', callback_data: `real:${id}` }]]) : edit('This was already changed.');
  }
  const data = await planOf(user);
  if (action === 'real') {
    const out = await ask(db.rpc('mark_transfer', { p_id: id, p_on: false, p_user: user }));
    return out ? redraw(chat, user, query.message!.message_id, out, data) : edit('Counted as money in.');
  }
  if (action === 'add') {
    const [waiting] = await ask(mine('payments', user).eq('id', id).eq('state', 'asked'));
    if (!waiting) return edit('This is no longer waiting. If it is missing, send it like “45k lunch”.');
    const known = data.labels.some((l: Label) => l.id === waiting.label_id);
    const row = { id, user_id: user, amount: waiting.amount, note: waiting.note, label_id: known ? waiting.label_id : null, objective_id: scopeOf(data, waiting.objective_id).objective.id, spent_on: vietnamDay(new Date(waiting.created_at)), source: 'quick' };
    const { error } = await db.from('spendings').insert(row);
    if (error && error.code !== '23505') throw error;
    await ask(db.from('payments').update({ state: 'saved' }).eq('id', id).eq('user_id', user));
    return redraw(chat, user, query.message!.message_id, id, data);
  }
  if (action === 'gap') {
    const [movement] = await ask(mine('payments', user).eq('id', id));
    const spending = await idFrom(`gap:${id}`);
    if (movement?.gap < 0 && !movement.gap_spending) {
      const note = `Missed ${appOf(movement.app).name} payment`;
      const { error } = await db.from('spendings').insert({ id: spending, user_id: user, amount: -movement.gap, note, objective_id: scopeOf(data).objective.id, spent_on: vietnamDay(new Date(movement.created_at)), source: 'quick' });
      if (error && error.code !== '23505') throw error;
      await ask(db.from('payments').update({ gap_spending: spending }).eq('id', id).eq('user_id', user));
      return redraw(chat, user, query.message!.message_id, spending, data);
    }
    return edit(movement?.gap_spending ? 'This is already in your spending.' : 'Nothing is missing any more.');
  }
  if (action === 'give') {
    const [row] = await ask(db.from('spendings').update({ given: short === '1' }).eq('id', id).eq('user_id', user).select());
    return row ? redraw(chat, user, query.message!.message_id, id, data) : edit('This was already removed.');
  }
  if (action === 'pick') {
    // Offers the labels of the objective this spending belongs to.
    const [row] = await ask(mine('spendings', user).eq('id', id));
    if (!row) return edit('This was already removed.');
    const scope = scopes(data).find((s) => s.all([row]).length) ?? scopeOf(data);
    await telegram('editMessageReplyMarkup', { chat_id: chat, message_id: query.message!.message_id, reply_markup: { inline_keyboard: labelButtons(id, data, scope) } });
  }
  if (action === 'move') {
    // Shows another objective's labels. Nothing changes until one is tapped.
    const scope = scopes(data).find((s) => s.objective.id?.startsWith(short));
    if (scope) await telegram('editMessageReplyMarkup', { chat_id: chat, message_id: query.message!.message_id, reply_markup: { inline_keyboard: labelButtons(id, data, scope) } });
  }
  if (action === 'set') {
    const label = data.labels.find((l: Label) => l.id.startsWith(short));
    if (!label) return;
    const home = scopes(data).find((s) => s.labels.some((l: Label) => l.id === label.id));
    const [row] = await ask(db.from('spendings').update({ label_id: label.id, objective_id: home?.objective.id ?? null }).eq('id', id).eq('user_id', user).select());
    if (row) await redraw(chat, user, query.message!.message_id, id, data);
    else await edit('This was already removed.');
  }
}

const monthName = (day: string) => formatDay(day, { month: 'long' });

// The budget of the month before goes on, for every objective without one.
async function keepBudget(chat: number, message_id: number, month: string) {
  const user = await owner(chat);
  if (!user) return;
  const plan = await planOf(user);
  const data = budgetAt(plan, plan.budgets, month);
  // deno-lint-ignore no-explicit-any
  const open = data.objectives.filter((o: any) => o.monthly_amount !== null && !plan.budgets.some((b: any) => b.objective_id === o.id && b.month === month));
  // One that was set in the app in the meantime stays as it is.
  if (open.length) await ask(db.from('month_budgets').upsert(open.map((o: Label) => ({ ...budgetRow(data, o.id, month), user_id: user })), { onConflict: 'objective_id,month', ignoreDuplicates: true }));
  const text = open.length ? `✅ ${monthName(month)} has the same budget as ${monthName(addMonths(month, -1))}. You can change it in ${APP} any day.` : `${monthName(month)}'s budget is already set.`;
  await telegram('editMessageText', { chat_id: chat, message_id, text, link_preview_options: { is_disabled: true } });
}

const owner = async (chat: number): Promise<string | undefined> =>
  (await ask(db.from('telegram_accounts').select('user_id').eq('chat_id', chat).maybeSingle()))?.user_id;

async function receive(update: any) { // deno-lint-ignore-line no-explicit-any
  if (update.callback_query) return press(update.callback_query);
  const message = update.message;
  if (!message || message.chat.type !== 'private') return undefined;
  const chat = message.chat.id;
  const text = (message.text ?? '').trim();
  const code = text.match(/^(?:\/start\s+)?([0-9a-f]{32})$/)?.[1];
  if (code) return link(chat, code);

  const user = await owner(chat);
  if (!user) return say(chat, `This chat isn't connected yet. Open ${APP}, log in, tap the bell on the Money out screen, then copy the message shown there and send it here.`);
  if (message.photo || message.document) return say(chat, `I can't read images here. To scan one on your phone, open ${APP}`);
  if (text === '/auto') return connectPhone(chat, user);
  if (text === '/auto_off') {
    await ask(db.from('payment_keys').delete().eq('user_id', user));
    return say(chat, 'Stopped. Notifications from your iPhone are no longer saved. You can also delete the shortcut.');
  }
  if (text === '/money') return listMoney(chat, user);
  if (text === '/today' || text === '/week') {
    const today = vietnamDay(new Date());
    const all = await everything(user, today);
    if (text === '/week') return say(chat, weekMessage({ ...all, monthRows: all.month, today }));
    const rows = all.rows.filter((r) => r.spent_on === today);
    const name = (id: string) => all.data.labels.find((l: Label) => l.id === id)?.name ?? 'No label';
    const list = scopes(all.data);
    const parts = list.flatMap((s) => {
      const spent = s.spent(rows);
      const aside = s.setAside(rows);
      if (!spent.length && !aside.length) return [];
      return [[`Today${list.length > 1 ? `, ${s.name}` : ''}: ${formatMoney(sum(spent))}`, ...byLabel(spent).map(({ id, amount }) => `• ${name(id)}: ${formatMoney(amount)}`), ...(aside.length ? [`Set aside: ${formatMoney(sum(aside))}`] : [])].join('\n')];
    });
    return say(chat, parts.join('\n\n') || 'Nothing logged today.');
  }
  if (!text || text.startsWith('/')) return say(chat, HELP);
  return log(chat, user, message.message_id, text);
}

// Money in and out in the last 7 days, newest first.
async function listMoney(chat: number, user: string) {
  const today = vietnamDay(new Date());
  const from = addDays(today, -6);
  const [movements, rows, data] = await Promise.all([
    ask(mine('movements', user).gte('created_at', `${from}T00:00:00+07:00`).order('placed_at', { ascending: false }).limit(1000)), spendings(user, from), planOf(user),
  ]);
  const aside = new Set(scopes(data).flatMap((s) => s.setAside(rows)).map((r) => r.id));
  const list = moneyList(movements, rows, (at: string) => vietnamDay(new Date(at)), (s: { id: string }) => aside.has(s.id));
  if (!list.rows.length) return say(chat, 'No money in or out in the last 7 days.');
  const lines = [`Money in and out, last 7 days`, `In: ${formatMoney(list.in)}`, `Out: ${formatMoney(list.out)}`];
  let day = '';
  // Telegram refuses longer messages.
  for (const r of list.rows.slice(0, 40)) {
    if (r.day !== day) lines.push('', `${r.day.slice(8)}/${r.day.slice(5, 7)}`);
    day = r.day;
    lines.push(`${r.check ? '⚠️ ' : ''}${{ in: '+', out: '−', transfer: '↔️ ' }[r.type as string]}${formatMoney(r.amount)} · ${(r.name || 'No note').slice(0, 40)}${r.status ? ` (${r.status})` : ''}`);
  }
  if (list.rows.length > 40) lines.push('', `${list.rows.length - 40} more.`);
  lines.push('', `Open Money in ${APP} for the whole month.`);
  return say(chat, lines.join('\n'));
}

async function evening() {
  const today = vietnamDay(new Date());
  const accounts = await ask(db.from('telegram_accounts').select('user_id,chat_id').or(`last_evening.is.null,last_evening.lt.${today}`).limit(1000));
  let sent = 0;
  for (const { user_id, chat_id } of accounts) {
    try {
      const all = await everything(user_id, today);
      const text = eveningMessage({ ...all, today, loggedToday: (r: { created_at: string }) => vietnamDay(new Date(r.created_at)) === today });
      if (text) {
        const result = await say(chat_id, text);
        // The person blocked the bot: stop writing to them.
        if (result.error_code === 403) { await ask(db.from('telegram_accounts').delete().eq('user_id', user_id)); continue; }
        if (!result.ok) continue;
        sent += 1;
      }
      await ask(db.from('telegram_accounts').update({ last_evening: today }).eq('user_id', user_id));
    } catch (error) {
      console.error('evening', error);
    }
  }
  return { accounts: accounts.length, sent };
}

// Asks for the next month's budget, on the last day of a month and, while there
// is no answer, on the first three days of the next.
async function budget() {
  const today = vietnamDay(new Date());
  const accounts = await ask(db.from('telegram_accounts').select('user_id,chat_id').or(`last_budget.is.null,last_budget.lt.${today}`).limit(1000));
  let sent = 0;
  for (const { user_id, chat_id } of accounts) {
    try {
      const [data, settings] = await Promise.all([planOf(user_id), ask(mine('settings', user_id).maybeSingle())]);
      const due = budgetDue(data, data.budgets, today);
      if (!due || settings?.alert_budget === false) continue;
      const text = budgetMessage({ rows: await spendings(user_id, addMonths(due.month, -1)), data, budgets: data.budgets, today });
      if (!text) continue;
      const result = await sayAgain(chat_id, text, [[{ text: 'Keep the same budget', callback_data: `budget:keep:${due.month}` }], [{ text: 'Change it in the app', url: `${APP}/#budget` }]]);
      if (result.error_code === 403) { await ask(db.from('telegram_accounts').delete().eq('user_id', user_id)); continue; }
      if (!result.ok) continue;
      sent += 1;
      await ask(db.from('telegram_accounts').update({ last_budget: today }).eq('user_id', user_id));
    } catch (error) {
      console.error('budget', error);
    }
  }
  return { accounts: accounts.length, sent };
}

async function setup() {
  const me = await telegram('getMe', {});
  const hook = await telegram('setWebhook', { url: `${env('SUPABASE_URL')}/functions/v1/telegram`, secret_token: await webhookSecret(), allowed_updates: ['message', 'callback_query'] });
  await telegram('setMyCommands', { commands: [{ command: 'today', description: "Today's spending" }, { command: 'week', description: 'This week' }, { command: 'money', description: 'Money in and out' }, { command: 'auto', description: 'Log payments from iPhone notifications' }, { command: 'help', description: 'How to log spending' }] });
  return { bot: me.result?.username ?? null, ok: Boolean(me.ok && hook.ok), problem: me.description ?? (hook.ok ? undefined : hook.description) };
}

async function status() {
  const [me, hook] = await Promise.all([telegram('getMe', {}), telegram('getWebhookInfo', {})]);
  const { url, pending_update_count, last_error_date, last_error_message, allowed_updates } = hook.result ?? {};
  return { bot: me.result?.username ?? null, url, pending_update_count, last_error_date, last_error_message, allowed_updates, problem: me.description ?? hook.description };
}

Deno.serve(async (request) => {
  if (request.method !== 'POST') return new Response('Not found', { status: 404 });
  if (!TOKEN) return Response.json({ ok: false, problem: 'TELEGRAM_BOT_TOKEN is not set' }, { status: 503 });
  const route = new URL(request.url).pathname.split('/').filter(Boolean).at(-1);
  if (route === 'evening' || route === 'budget' || route === 'setup' || route === 'status') {
    const allowed = await ask(db.rpc('is_cron_secret', { candidate: request.headers.get('x-cron-secret') ?? '' }));
    if (!allowed) return new Response('Forbidden', { status: 403 });
    return Response.json(await { evening, budget, setup, status }[route]());
  }
  if (route === 'payment') return payment(await request.json().catch(() => null));
  if (request.headers.get('x-telegram-bot-api-secret-token') !== await webhookSecret()) return new Response('Forbidden', { status: 403 });
  const update = await request.json();
  try {
    await receive(update);
  } catch (error) {
    console.error(error);
    const chat = update.message?.chat.id;
    if (chat) await say(chat, 'Something went wrong, and this was not saved. Please try again.');
  }
  // Any other answer would make Telegram send the message again.
  return new Response('ok');
});
