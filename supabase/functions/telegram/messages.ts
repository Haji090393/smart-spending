// What the person writes: spending, commands, and the code that connects a chat.
// deno-lint-ignore-file no-explicit-any
import { weekMessage } from '../../../public/js/shared/alerts.js';
import { addDays } from '../../../public/js/shared/dates.js';
import { formatMoney, parseQuick } from '../../../public/js/shared/money.js';
import { appOf, moneyList } from '../../../public/js/shared/payments.js';
import { givenFor, placeFor } from '../../../public/js/shared/placing.js';
import { scopes } from '../../../public/js/shared/plan.js';
import { byLabel, sum } from '../../../public/js/shared/report.js';
import { press } from './buttons.ts';
import {
  ask,
  choices,
  db,
  everything,
  type Label,
  mine,
  notified,
  owner,
  planOf,
  spendings,
  vietnamDay,
} from './database.ts';
import { connectPhone } from './payments.ts';
import { confirm } from './saved.ts';
import { APP, idFrom, say } from './telegram.ts';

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

async function link(chat: number, code: string) {
  const [found] = await ask(
    db.from('telegram_codes').delete().eq('code', code).gt('expires_at', new Date().toISOString()).select(),
  );
  if (!found)
    return say(
      chat,
      `This link has expired. Open ${APP}, tap the bell on the Money out screen and connect again.`,
    );
  // A chat belongs to one account, so linking moves it to the newest one.
  await ask(db.from('telegram_accounts').delete().eq('chat_id', chat));
  await ask(db.from('telegram_accounts').upsert({ user_id: found.user_id, chat_id: chat }));
  return say(chat, `✅ Connected.\n\n${HELP}`);
}

async function log(chat: number, user: string, messageId: number, text: string) {
  const quick = parseQuick(text);
  if (!quick) return say(chat, HELP);
  const today = vietnamDay(new Date());
  const [{ month, data, settings, supplies }, history] = await Promise.all([
    everything(user, today),
    choices(user),
  ]);
  const amount = Number(quick.amount);
  if (amount < 1000)
    return say(
      chat,
      `Did you mean ${amount}k? Please send it again, such as “${`${amount}k ${quick.note}`.trim()}”.`,
    );
  if (amount > 1e11) return say(chat, 'That amount is too large. Please check it.');

  const { scope, label_id } = placeFor(quick.note, data, history);
  // The id comes from the message, so a message Telegram sends twice is saved once.
  const id = await idFrom(`${chat}:${messageId}`);
  const row = {
    id,
    user_id: user,
    amount,
    note: quick.note.slice(0, 500),
    shop: '',
    label_id,
    objective_id: scope.objective.id,
    given: givenFor(quick.note, scope, label_id),
    spent_on: today,
    source: 'quick',
  };
  const { error } = await db.from('spendings').insert(row);
  if (error?.code === '23505') return undefined;
  if (error) throw error;

  await confirm(chat, user, row, { month, data, settings, supplies });
  const same = await notified(user, id);
  if (same) {
    await say(
      chat,
      `${appOf(same.app).name} already showed the same amount, saved as “${same.spending.note || same.spending.shop || 'no note'}”. Is this the same payment?`,
      [
        [
          { text: 'Same payment', callback_data: `join:${id}` },
          { text: 'Keep both', callback_data: `keep:${id}` },
        ],
      ],
    );
  }
  return undefined;
}

export async function receive(update: any) {
  if (update.callback_query) return press(update.callback_query);
  const message = update.message;
  if (!message || message.chat.type !== 'private') return undefined;
  const chat = message.chat.id;
  const text = (message.text ?? '').trim();
  const code = text.match(/^(?:\/start\s+)?([0-9a-f]{32})$/)?.[1];
  if (code) return link(chat, code);

  const user = await owner(chat);
  if (!user)
    return say(
      chat,
      `This chat isn't connected yet. Open ${APP}, log in, tap the bell on the Money out screen, then copy the message shown there and send it here.`,
    );
  if (message.photo || message.document)
    return say(chat, `I can't read images here. To scan one on your phone, open ${APP}`);
  if (text === '/auto') return connectPhone(chat, user);
  if (text === '/auto_off') {
    await ask(db.from('payment_keys').delete().eq('user_id', user));
    return say(
      chat,
      'Stopped. Notifications from your iPhone are no longer saved. You can also delete the shortcut.',
    );
  }
  if (text === '/money') return listMoney(chat, user);
  if (text === '/today' || text === '/week') return listDays(chat, user, text);
  if (!text || text.startsWith('/')) return say(chat, HELP);
  return log(chat, user, message.message_id, text);
}

// Today's spending by label, or the week so far.
async function listDays(chat: number, user: string, command: string) {
  const today = vietnamDay(new Date());
  const all = await everything(user, today);
  if (command === '/week') return say(chat, weekMessage({ ...all, monthRows: all.month, today }));
  const rows = all.rows.filter((r) => r.spent_on === today);
  const name = (id: string) => all.data.labels.find((l: Label) => l.id === id)?.name ?? 'No label';
  const list = scopes(all.data);
  const parts = list.flatMap((s) => {
    const spent = s.spent(rows);
    const aside = s.setAside(rows);
    if (!spent.length && !aside.length) return [];
    return [
      [
        `Today${list.length > 1 ? `, ${s.name}` : ''}: ${formatMoney(sum(spent))}`,
        ...byLabel(spent).map(({ id, amount }) => `• ${name(id)}: ${formatMoney(amount)}`),
        ...(aside.length ? [`Set aside: ${formatMoney(sum(aside))}`] : []),
      ].join('\n'),
    ];
  });
  return say(chat, parts.join('\n\n') || 'Nothing logged today.');
}

// Money in and out in the last 7 days, newest first.
async function listMoney(chat: number, user: string) {
  const today = vietnamDay(new Date());
  const from = addDays(today, -6);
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
  if (!list.rows.length) return say(chat, 'No money in or out in the last 7 days.');
  const lines = [
    `Money in and out, last 7 days`,
    `In: ${formatMoney(list.in)}`,
    `Out: ${formatMoney(list.out)}`,
  ];
  let day = '';
  // Telegram refuses longer messages.
  for (const r of list.rows.slice(0, 40)) {
    if (r.day !== day) lines.push('', `${r.day.slice(8)}/${r.day.slice(5, 7)}`);
    day = r.day;
    lines.push(
      `${r.check ? '⚠️ ' : ''}${{ in: '+', out: '−', transfer: '↔️ ' }[r.type as string]}${formatMoney(r.amount)} · ${(r.name || 'No note').slice(0, 40)}${r.status ? ` (${r.status})` : ''}`,
    );
  }
  if (list.rows.length > 40) lines.push('', `${list.rows.length - 40} more.`);
  lines.push('', `Open Money in ${APP} for the whole month.`);
  return say(chat, lines.join('\n'));
}
