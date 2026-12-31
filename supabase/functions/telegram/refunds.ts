// Money that a shop gave back: which spending it comes off.
// deno-lint-ignore-file no-explicit-any
import { formatDay } from '../../../public/js/shared/dates.js';
import { formatMoney } from '../../../public/js/shared/money.js';
import { paidOf } from '../../../public/js/shared/payments.js';
import { type Tap } from './buttons.ts';
import { ask, db, mine, vietnamDay } from './database.ts';
import { telegram } from './telegram.ts';

export const refundAnswers = (payment: string) => [
  [{ text: 'Choose the spending', callback_data: `refunds:${payment}` }],
  [{ text: 'It isn’t listed here', callback_data: `norefund:${payment}` }],
  [{ text: 'It is money in', callback_data: `income:${payment}` }],
];

// The spending it can belong to: what cost exactly this much first, then what
// cost more, then the rest.
async function refunds({ user, chat, message_id, id, edit }: Tap) {
  const [payment] = await ask(mine('payments', user, 'amount').eq('id', id));
  if (!payment) return edit('This was already removed.');
  const from = vietnamDay(new Date(Date.now() - 60 * 864e5));
  const rows = await ask(
    mine('spendings', user)
      .gte('spent_on', from)
      .gt('amount', 0)
      .order('spent_on', { ascending: false })
      .order('created_at', { ascending: false })
      .limit(300),
  );
  const rank = (r: any) => (paidOf(r) === payment.amount ? 0 : paidOf(r) > payment.amount ? 1 : 2);
  const buttons = rows
    .sort((a: any, b: any) => rank(a) - rank(b))
    .slice(0, 12)
    .map((r: any) => [
      {
        text: `${(r.note || r.shop || 'No note').slice(0, 24)}, ${formatMoney(paidOf(r))}, ${formatDay(r.spent_on, { day: 'numeric', month: 'short' })}`,
        callback_data: `refund:${id}:${r.id.slice(0, 8)}`,
      },
    ]);
  return telegram('editMessageReplyMarkup', {
    chat_id: chat,
    message_id,
    reply_markup: { inline_keyboard: [...buttons, ...refundAnswers(id).slice(1)] },
  });
}

async function refund({ user, id, short, edit }: Tap) {
  const rows = await ask(mine('spendings', user, 'id').order('spent_on', { ascending: false }).limit(1000));
  const spending = rows.find((r: { id: string }) => r.id.startsWith(short));
  const done =
    spending &&
    (await ask(db.rpc('refund_spending', { p_spending: spending.id, p_payment: id, p_user: user })));
  if (!done) return edit('This was already answered, or the spending was removed.');
  return edit(`↩️ ${formatMoney(done.amount)} refunded, and taken off “${done.name}”.`, [
    [{ text: 'Undo', callback_data: `unrefund:${id}` }],
  ]);
}

const mark = (user: string, id: string, as: string | null) =>
  ask(db.rpc('mark_returned', { p_id: id, p_as: as, p_user: user }));

async function unrefund({ user, id, edit }: Tap) {
  await ask(db.from('refunds').delete().eq('payment_id', id).eq('user_id', user));
  return edit('The spending is as it was before. What was this money?', refundAnswers(id));
}

async function norefund({ user, id, edit }: Tap) {
  await mark(user, id, 'refund');
  return edit('↩️ A refund. It is not counted as money in.');
}

async function income({ user, id, edit }: Tap) {
  await mark(user, id, null);
  return edit('Counted as money in.');
}

export const refundButtons = { refunds, refund, unrefund, norefund, income };
