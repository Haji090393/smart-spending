// What still needs the person, the cash check, and the message at 22:00.
// deno-lint-ignore-file no-explicit-any
import { unloggedCash } from '../../../public/js/shared/cash.js';
import { addDays, formatDay } from '../../../public/js/shared/dates.js';
import { formatMoney } from '../../../public/js/shared/money.js';
import { toCheck } from '../../../public/js/shared/payments.js';
import { scopeOf } from '../../../public/js/shared/plan.js';
import { notArrived } from '../../../public/js/shared/recurring.js';
import { saveOnce, type Tap } from './buttons.ts';
import { ask, db, debts, mine, moneySince, planOf, vietnamDay } from './database.ts';
import { labelButtons, redraw, scopeWith } from './saved.ts';
import { idFrom, say } from './telegram.ts';

const DAYS = 30; // as in the app
const AT_ONCE = 5;

const open = async (user: string, today: string) => {
  const { list, data } = await moneySince(user, addDays(today, 1 - DAYS));
  return { rows: toCheck(list.rows), data };
};

// The buttons that settle one row.
function answers(r: any, data: any) {
  const s = r.spending;
  const right = { text: 'It’s right', callback_data: `right:${s?.id}` };
  if (!s && r.id.startsWith('gap-')) {
    const id = r.id.slice(4);
    return [
      [
        { text: 'Save it as spending', callback_data: `gap:${id}` },
        { text: 'Leave it out', callback_data: `nogap:${id}` },
      ],
    ];
  }
  if (!s)
    return [
      [
        { text: 'Yes, save it', callback_data: `add:${r.movement}` },
        { text: 'No', callback_data: `skip:${r.movement}` },
      ],
    ];
  if (r.check) return [[right, { text: 'Remove', callback_data: `undo:${s.id}` }]];
  if (!s.label_id) return [...labelButtons(s.id, data, scopeWith(data, s)), [{ ...right, text: 'No label' }]];
  return [[right, { text: 'Change label', callback_data: `pick:${s.id}` }]];
}

export async function listToCheck(chat: number, user: string) {
  const { rows, data } = await open(user, vietnamDay(new Date()));
  if (!rows.length) return say(chat, '✅ Nothing to check. Everything matches.');
  await say(
    chat,
    `${rows.length} to check.${rows.length > AT_ONCE ? ` Here are the newest ${AT_ONCE}. Send /check for more.` : ''}`,
  );
  for (const r of rows.slice(0, AT_ONCE)) {
    const label = data.labels.find((l: any) => l.id === r.spending?.label_id)?.name;
    await say(
      chat,
      `${formatMoney(r.amount)} · ${r.name || 'No note'}, ${formatDay(r.day, { day: 'numeric', month: 'short' })}\n${r.todo}${label && !r.check ? ` ${label}` : ''}`,
      answers(r, data),
    );
  }
  return undefined;
}

// The person looked, and the spending is right as it is. The same guess for
// the same words is right too.
async function right({ chat, user, message_id, id, edit }: Tap) {
  const [row] = await ask(
    db.from('spendings').update({ guessed: false, checked: true }).eq('id', id).eq('user_id', user).select(),
  );
  if (!row) return edit('This was already removed.');
  if (row.label_id && row.note)
    await ask(
      db
        .from('spendings')
        .update({ guessed: false })
        .eq('user_id', user)
        .eq('note', row.note)
        .eq('label_id', row.label_id),
    );
  return redraw(chat, user, message_id, id, await planOf(user));
}

async function nogap({ user, id, edit }: Tap) {
  await ask(db.from('payments').update({ gap: 0 }).eq('id', id).eq('user_id', user).is('gap_spending', null));
  return edit('Left out. It is not counted as spending.');
}

// Cash that went out without being logged since the last count.
async function cash({ chat, user, message_id, id, edit }: Tap) {
  const [count] = await ask(mine('cash_counts', user).eq('id', id));
  if (!count?.unlogged) return edit('There is nothing to save.');
  const data = await planOf(user);
  const spending = await idFrom(`cash:${id}`);
  await saveOnce({
    id: spending,
    user_id: user,
    amount: count.unlogged,
    note: 'Cash spending',
    objective_id: scopeOf(data).objective.id,
    spent_on: vietnamDay(new Date(count.created_at)),
    source: 'quick',
  });
  return redraw(chat, user, message_id, spending, data);
}

export const reviewButtons = { right, nogap, cash };

// "cash 200k" says how much cash there is now.
export async function countCash(chat: number, user: string, now: number, messageId: number) {
  const [last] = await ask(mine('cash_counts', user).order('created_at', { ascending: false }).limit(1));
  let unlogged = 0;
  if (last) {
    const since = (table: string) => mine(table, user).gt('created_at', last.created_at).limit(1000);
    const [spendings, movements, paidBack] = await Promise.all([
      ask(since('spendings')),
      ask(since('movements')),
      ask(since('paybacks').is('payment_id', null)),
    ]);
    unlogged = unloggedCash({
      last,
      now,
      spendings,
      withdrawals: movements.filter((m: any) => m.cash && m.state === 'transfer'),
      paidBack,
      recorded: new Set(movements.flatMap((m: any) => [m.spending?.id, m.gap_spending])),
    });
  }
  // The id comes from the message, so a message sent twice is counted once.
  const id = await idFrom(`cash:${chat}:${messageId}`);
  const { error } = await db.from('cash_counts').insert({ id, user_id: user, amount: now, unlogged });
  if (error?.code === '23505') return undefined;
  if (error) throw error;
  if (!unlogged) return say(chat, `💵 You have ${formatMoney(now)} in cash.`);
  return say(
    chat,
    `💵 You have ${formatMoney(now)} in cash. Since the last count, ${formatMoney(unlogged)} went out without being logged.`,
    [[{ text: 'Save it as spending', callback_data: `cash:${id}` }]],
  );
}

// Empty when nothing needs the person.
export async function nightMessage(user: string, today: string) {
  const sunday = new Date(`${today}T00:00:00Z`).getUTCDay() === 0;
  const [{ rows }, monthly, owed, counts] = await Promise.all([
    open(user, today),
    ask(mine('monthly_payments', user).eq('active', true)),
    sunday ? debts(user) : [],
    sunday ? ask(mine('cash_counts', user).order('created_at', { ascending: false }).limit(1)) : [],
  ]);
  const parts: string[] = [];
  if (rows.length) parts.push(`🔎 ${rows.length} to check, so that your numbers are right.`);
  for (const m of notArrived(monthly, today))
    parts.push(
      `🔁 ${m.name} usually comes around day ${m.day}, and I haven't seen it. If you paid it, please log it.`,
    );
  if (owed.length) {
    const total = owed.reduce((sum: number, d: any) => sum + d.remaining, 0);
    const lines = owed.slice(0, 5).map((d: any) => `• ${d.name}: ${formatMoney(d.remaining)}`);
    parts.push(`🤝 Owed to you: ${formatMoney(total)}\n${lines.join('\n')}\nSend /owed to change one.`);
  }
  if (sunday) {
    const last = counts[0];
    parts.push(
      `💵 Weekly cash check: how much cash do you have now?${last ? ` Last time it was ${formatMoney(last.amount)}.` : ''} Send it like “cash 200k”, or “cash 0”.`,
    );
  }
  const buttons = rows.length ? [[{ text: 'Check them now', callback_data: 'check' }]] : undefined;
  return { text: parts.join('\n\n'), buttons };
}
