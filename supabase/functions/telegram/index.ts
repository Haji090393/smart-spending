// The Telegram bot. Routes:
//   /telegram          messages from Telegram
//   /telegram/evening  the daily message, called by the database schedule
//   /telegram/setup    tells Telegram where to send messages; run once
//   /telegram/status   what Telegram says about its deliveries to this bot
import { createClient } from 'npm:@supabase/supabase-js@2';
import { boughtSupplies, crossedLimits, eveningMessage, nothingLogged, scopes, weekMessage } from '../../../public/js/alerts.js';
import { addMonths, monthStart } from '../../../public/js/dates.js';
import { safeLine } from '../../../public/js/insight.js';
import { formatMoney, parseQuick } from '../../../public/js/money.js';
import { limitsOf, placeFor, scopeOf } from '../../../public/js/plan.js';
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
If I pick the wrong label, tap Change label and I'll remember it.

/today shows today's spending
/week shows this week

To scan a receipt, open ${APP}`;

const vietnamDay = (date: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh' }).format(date);

async function sha256(text: string) {
  const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));
  return [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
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

// Objectives, wallets and labels, as plan.js expects them.
async function planOf(user: string) {
  const [objectives, wallets, labels] = await Promise.all(['objectives', 'wallets', 'labels'].map((table) => ask(mine(table, user).order('position'))));
  return { objectives, wallets, labels };
}

async function everything(user: string, today: string) {
  // Last month shows what the fixed costs are likely to be.
  const from = addMonths(today, -1);
  const [rows, plan, settings, supplies, quiet] = await Promise.all([
    spendings(user, from), planOf(user), ask(mine('settings', user).maybeSingle()), ask(mine('supplies', user)),
    ask(mine('quiet_days', user, 'day').gte('day', from)),
  ]);
  const month = rows.filter((r) => r.spent_on >= monthStart(today) && r.spent_on <= today);
  return { rows, month, data: plan, settings: settings ?? {}, supplies, quiet: quiet.map((q: { day: string }) => q.day) };
}

async function link(chat: number, code: string) {
  const [found] = await ask(db.from('telegram_codes').delete().eq('code', code).gt('expires_at', new Date().toISOString()).select());
  if (!found) return say(chat, `This link has expired. Open ${APP}, tap the bell on the Spending screen and connect again.`);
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
// "Essentials · Lunch", with the objective when there are several.
// deno-lint-ignore no-explicit-any
function place(data: any, label: any) {
  const wallet = data.wallets.find((w: Label) => w.id === label.wallet_id);
  const scope = scopeOf(data, wallet?.objective_id);
  return [data.objectives.length > 1 && scope.name, wallet?.name, label.name].filter(Boolean).join(' · ');
}
const savedButtons = (id: string) => [[{ text: 'Change label', callback_data: `pick:${id}` }, { text: 'Undo', callback_data: `undo:${id}` }]];

async function log(chat: number, user: string, messageId: number, text: string) {
  const quick = parseQuick(text);
  if (!quick) return say(chat, HELP);
  const today = vietnamDay(new Date());
  const [{ month, data, settings, supplies }, history] = await Promise.all([
    everything(user, today),
    ask(mine('spendings', user, 'shop,note,label_id').not('label_id', 'is', null).order('created_at', { ascending: false }).limit(300)),
  ]);
  const amount = Number(quick.amount);
  if (amount < 1000) return say(chat, `Did you mean ${amount}k? Please send it again, such as “${`${amount}k ${quick.note}`.trim()}”.`);
  if (amount > 1e11) return say(chat, 'That amount is too large. Please check it.');

  const { scope, label_id } = placeFor(quick.note, data, history);
  // The id comes from the message, so a message Telegram sends twice is saved once.
  const hash = await sha256(`${chat}:${messageId}`);
  const id = `${hash.slice(0, 8)}-${hash.slice(8, 12)}-4${hash.slice(13, 16)}-8${hash.slice(17, 20)}-${hash.slice(20, 32)}`;
  const row = { id, user_id: user, amount, note: quick.note.slice(0, 500), shop: '', label_id, objective_id: scope.objective.id, spent_on: today, source: 'quick' };
  const { error } = await db.from('spendings').insert(row);
  if (error?.code === '23505') return undefined;
  if (error) throw error;

  const label = scope.labels.find((l: Label) => l.id === row.label_id);
  const lines = [`✅ ${formatMoney(row.amount)}${row.note ? ` · ${row.note}` : ''}`, label ? place(data, label) : `${data.objectives.length > 1 ? `${scope.name} · ` : ''}No label yet`];
  if (settings.alert_limits !== false) lines.push(...crossedLimits(limitsOf(scope), month, [...month, row], today).map((l: string) => `⚠️ ${l}`));
  for (const { supply, day } of boughtSupplies(supplies, [row])) {
    await ask(db.from('supplies').update({ last_bought: day }).eq('id', supply.id).eq('user_id', user));
    lines.push(`🧺 ${supply.name} marked as bought.`);
  }
  return say(chat, lines.join('\n'), label ? savedButtons(id) : [...labelButtons(id, data, scope), ...savedButtons(id).map((b) => b.slice(1))]);
}

async function press(query: { id: string; data?: string; message?: { message_id: number; chat: { id: number } } }) {
  await telegram('answerCallbackQuery', { callback_query_id: query.id });
  const chat = query.message?.chat.id;
  const [action, id, short] = (query.data ?? '').split(':');
  if (!chat) return;
  const user = await owner(chat);
  if (!user) return;
  if (action === 'quiet' && /^\d{4}-\d\d-\d\d$/.test(id ?? '')) {
    // The button of an old evening message still means the day it was sent.
    await ask(db.from('quiet_days').upsert({ user_id: user, day: id }));
    await telegram('editMessageReplyMarkup', { chat_id: chat, message_id: query.message!.message_id, reply_markup: { inline_keyboard: [] } });
    await say(chat, '✅ Noted, a day without spending.');
    return;
  }
  if (!/^[0-9a-f-]{36}$/.test(id ?? '')) return;
  const edit = (text: string, buttons: unknown[][] = []) => telegram('editMessageText', { chat_id: chat, message_id: query.message!.message_id, text, reply_markup: { inline_keyboard: buttons } });

  if (action === 'undo') {
    const [gone] = await ask(db.from('spendings').delete().eq('id', id).eq('user_id', user).select());
    await edit(gone ? `↩️ Removed ${formatMoney(gone.amount)}${gone.note ? ` · ${gone.note}` : ''}` : 'This was already removed.');
    return;
  }
  const data = await planOf(user);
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
    await edit(row ? `✅ ${formatMoney(row.amount)}${row.note ? ` · ${row.note}` : ''}\n${place(data, label)}` : 'This was already removed.', row ? savedButtons(id) : []);
  }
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
  if (!user) return say(chat, `This chat isn't connected yet. Open ${APP}, log in, tap the bell on the Spending screen, then copy the message shown there and send it here.`);
  if (message.photo || message.document) return say(chat, `I can't read images here. To scan one on your phone, open ${APP}`);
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
    const safe = list.map((s) => ({ s, line: safeLine(s, all.rows, today) })).filter((x) => x.line).map((x) => (list.length > 1 ? `${x.s.name}: ${x.line}` : x.line));
    return say(chat, [parts.join('\n\n') || 'Nothing logged today.', safe.join('\n')].filter(Boolean).join('\n\n'));
  }
  if (!text || text.startsWith('/')) return say(chat, HELP);
  return log(chat, user, message.message_id, text);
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
        const result = await say(chat_id, text, nothingLogged({ ...all, today }) ? [[{ text: 'I spent nothing today', callback_data: `quiet:${today}` }]] : undefined);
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

async function setup() {
  const me = await telegram('getMe', {});
  const hook = await telegram('setWebhook', { url: `${env('SUPABASE_URL')}/functions/v1/telegram`, secret_token: await webhookSecret(), allowed_updates: ['message', 'callback_query'] });
  await telegram('setMyCommands', { commands: [{ command: 'today', description: "Today's spending" }, { command: 'week', description: 'This week' }, { command: 'help', description: 'How to log spending' }] });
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
  if (route === 'evening' || route === 'setup' || route === 'status') {
    const allowed = await ask(db.rpc('is_cron_secret', { candidate: request.headers.get('x-cron-secret') ?? '' }));
    if (!allowed) return new Response('Forbidden', { status: 403 });
    return Response.json(await { evening, setup, status }[route]());
  }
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
