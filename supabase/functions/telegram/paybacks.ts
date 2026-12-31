// Bills that friends pay back: the person's own share, and what is still owed.
// deno-lint-ignore-file no-explicit-any
import { formatDay } from '../../../public/js/shared/dates.js';
import { formatMoney } from '../../../public/js/shared/money.js';
import { paidOf } from '../../../public/js/shared/payments.js';
import { type Tap } from './buttons.ts';
import { ask, db, debts, mine, planOf, vietnamDay } from './database.ts';
import { redraw } from './saved.ts';
import { say, telegram } from './telegram.ts';

const GONE = 'This was already removed.';

const day = (value: string) => formatDay(value, { day: 'numeric', month: 'short' });

// Under money that came in: the open bills it can belong to, the one with
// exactly this amount first, then any other bill.
export async function friendButtons(user: string, payment: string, amount: number) {
  const open = (await debts(user)).sort(
    (a: any, b: any) => Number(b.remaining === amount) - Number(a.remaining === amount),
  );
  return [
    ...open.slice(0, 4).map((d: any) => [
      {
        text: `For ${d.name.slice(0, 24)}, ${formatMoney(d.remaining)} owed`,
        callback_data: `back:${payment}:${d.id.slice(0, 8)}`,
      },
    ]),
    [
      {
        text: open.length ? 'For another bill' : 'A friend paid me back',
        callback_data: `bills:${payment}`,
      },
    ],
  ];
}

// The last month's spending, to choose the bill that money belongs to.
async function bills({ chat, user, message_id, id }: Tap) {
  const from = vietnamDay(new Date(Date.now() - 31 * 864e5));
  const rows = await ask(
    mine('spendings', user)
      .gte('spent_on', from)
      .gt('amount', 0)
      .order('spent_on', { ascending: false })
      .order('created_at', { ascending: false })
      .limit(12),
  );
  const buttons = rows.map((r: any) => [
    {
      text: `${(r.note || r.shop || 'No note').slice(0, 24)}, ${formatMoney(paidOf(r))}, ${day(r.spent_on)}`,
      callback_data: `back:${id}:${r.id.slice(0, 8)}`,
    },
  ]);
  if (!buttons.length) return say(chat, 'There is no spending in the last month.');
  return telegram('editMessageReplyMarkup', {
    chat_id: chat,
    message_id,
    reply_markup: { inline_keyboard: buttons },
  });
}

const stillOwed = (remaining: number) =>
  remaining > 0 ? `${formatMoney(remaining)} is still owed to you.` : 'Nothing is owed any more.';

async function back({ user, id, short, edit }: Tap) {
  const rows = await ask(mine('spendings', user, 'id').order('spent_on', { ascending: false }).limit(1000));
  const bill = rows.find((r: { id: string }) => r.id.startsWith(short));
  const done = bill && (await ask(db.rpc('pay_back', { p_spending: bill.id, p_payment: id, p_user: user })));
  if (!done) return edit('This was already answered, or the bill was removed.');
  const [payment] = await ask(mine('payments', user, 'amount').eq('id', id));
  const rest = payment.amount - done.amount;
  return edit(
    `✅ ${formatMoney(done.amount)} paid back for ${done.name}. ${stillOwed(done.remaining)}${rest > 0 ? ` The other ${formatMoney(rest)} is money in.` : ''}`,
    [[{ text: 'Undo', callback_data: `unback:${done.id}` }]],
  );
}

async function unback({ user, id, edit }: Tap) {
  const done = await ask(db.rpc('undo_pay_back', { p_id: id, p_user: user }));
  return edit(done ? '↩️ Not a payback. The bill is as it was before.' : GONE);
}

// Asks which part of a bill is the person's own.
async function owe({ chat, user, message_id, id, edit }: Tap) {
  const [row] = await ask(mine('spendings', user).eq('id', id));
  if (!row) return edit(GONE);
  // A refund is nobody's share.
  const total = row.amount + row.owed;
  const share = (n: number, text: string) => ({
    text: `${text}${n > 1 ? `, ${formatMoney(Math.round(total / n))}` : ''}`,
    callback_data: `share:${id}:${n}`,
  });
  return telegram('editMessageText', {
    chat_id: chat,
    message_id,
    text: `${formatMoney(total)}${row.note ? ` · ${row.note}` : ''}\nWhat is your own share? For another amount, open this spending in the app.`,
    reply_markup: {
      inline_keyboard: [
        [share(2, 'Half')],
        [share(3, 'A third')],
        [share(4, 'A quarter')],
        [share(0, 'Nothing, they pay it all')],
        [share(1, 'All of it is mine')],
      ],
    },
  });
}

async function share({ chat, user, message_id, id, short, edit }: Tap) {
  const [row] = await ask(mine('spendings', user).eq('id', id));
  if (!row) return edit(GONE);
  const total = row.amount + row.owed;
  const own = short === '0' ? 0 : Math.round(total / Number(short));
  if (!Number.isInteger(own)) return undefined;
  const done = await ask(db.rpc('set_owed', { p_id: id, p_owed: total - own, p_user: user }));
  if (!done) return edit('Friends already paid back more than that, so your share stays the same.');
  // Paid back is not a gift.
  if (row.given && own < total)
    await ask(db.from('spendings').update({ given: false }).eq('id', id).eq('user_id', user));
  return redraw(chat, user, message_id, id, await planOf(user));
}

async function paid({ user, id, edit }: Tap) {
  const done = await ask(db.rpc('pay_back', { p_spending: id, p_user: user }));
  if (!done) return edit('Nothing is owed any more.');
  return edit(`✅ ${formatMoney(done.amount)} paid back in cash for ${done.name}.`, [
    [{ text: 'Undo', callback_data: `unback:${done.id}` }],
  ]);
}

async function wont({ user, id, edit }: Tap) {
  const [debt] = await ask(mine('debts', user).eq('id', id));
  if (!debt?.remaining) return edit('Nothing is owed any more.');
  await ask(db.rpc('set_owed', { p_id: id, p_owed: debt.paid, p_user: user }));
  return edit(`${formatMoney(debt.remaining)} of ${debt.name} now counts as your own spending.`);
}

export const paybackButtons = { bills, back, unback, owe, share, paid, wont };

export async function listOwed(chat: number, user: string) {
  const open = await debts(user);
  if (!open.length)
    return say(
      chat,
      'Nobody owes you anything. When friends share a bill, tap They’ll pay me back under it.',
    );
  const total = open.reduce((sum: number, d: any) => sum + d.remaining, 0);
  await say(chat, `Owed to you: ${formatMoney(total)}`);
  for (const d of open.slice(0, 10))
    await say(
      chat,
      `${d.name}, ${day(d.spent_on)}\n${formatMoney(d.remaining)} still owed${d.paid ? `, ${formatMoney(d.paid)} paid back` : ''}`,
      [
        [
          { text: 'Paid in cash', callback_data: `paid:${d.id}` },
          { text: 'Won’t be paid back', callback_data: `wont:${d.id}` },
        ],
      ],
    );
  return undefined;
}
