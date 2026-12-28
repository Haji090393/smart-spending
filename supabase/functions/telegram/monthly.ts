// Payments that come back every month, such as subscriptions.
// deno-lint-ignore-file no-explicit-any
import { addDays } from '../../../public/js/shared/dates.js';
import { SERVICES, STORES } from '../../../public/js/shared/payments.js';
import { placeFor } from '../../../public/js/shared/placing.js';
import { looksMonthly, matchOf, priceChange } from '../../../public/js/shared/recurring.js';
import { type Tap } from './buttons.ts';
import { ask, db, mine, planOf, spendings } from './database.ts';
import { redraw } from './saved.ts';
import { say } from './telegram.ts';

const NAMED = SERVICES.filter((s: any) => !s.store).map((s: any) => s.name);

// Keeps the newest price and day. Returns a line when the price changed.
export async function paidAgain(user: string, known: any, amount: number, day: string) {
  await ask(
    db.from('monthly_payments').update({ amount, last_on: day }).eq('id', known.id).eq('user_id', user),
  );
  return priceChange(known, amount);
}

// Asks once whether a payment is monthly. Apple and Google don't say what a
// charge was for, so there the person names it.
export async function askMonthly(chat: number, user: string, row: any, monthly: any[]) {
  if (STORES.includes(row.match)) {
    const buttons = NAMED.map((name: string, i: number) => ({
      text: name,
      callback_data: `named:${row.id}:${i}`,
    }));
    return say(
      chat,
      `What was this ${row.match} charge for? If it is monthly, I'll know it next time by its amount.`,
      [...buttons.map((b: unknown) => [b]), [{ text: 'Something else', callback_data: `named:${row.id}:x` }]],
    );
  }
  if (monthly.some((m) => m.match === matchOf(row.match))) return undefined;
  const before = await spendings(user, addDays(row.spent_on, -40));
  if (!looksMonthly(before, { note: row.note, amount: row.amount, day: row.spent_on })) return undefined;
  return say(chat, `You paid “${row.note}” about a month ago too. Is it a monthly payment?`, [
    [
      { text: 'Yes, monthly', callback_data: `monthly:${row.id}:1` },
      { text: 'No', callback_data: `monthly:${row.id}:0` },
    ],
  ]);
}

const remember = (user: string, row: any, name: string, match: string, active = true) =>
  ask(
    db.from('monthly_payments').insert({
      user_id: user,
      name: name.slice(0, 60),
      match: matchOf(match).slice(0, 120),
      amount: row.amount + row.owed,
      day: Number(row.spent_on.slice(8)),
      last_on: row.spent_on,
      label_id: row.label_id,
      objective_id: row.objective_id,
      active,
    }),
  );

const spendingOf = async (user: string, id: string) => (await ask(mine('spendings', user).eq('id', id)))[0];

async function monthly({ user, id, short, edit }: Tap) {
  const row = await spendingOf(user, id);
  if (!row) return edit('This was already removed.');
  const known = await ask(mine('monthly_payments', user, 'id').eq('match', matchOf(row.note)));
  if (!known.length) await remember(user, row, row.note, row.note, short === '1');
  return edit(
    short === '1'
      ? `🔁 “${row.note}” is monthly. I'll label it the same way, and tell you when the price changes or it doesn't come.`
      : `OK, I won't ask about “${row.note}” again.`,
  );
}

async function named({ chat, user, message_id, id, short, edit }: Tap) {
  const name = NAMED[Number(short)];
  if (!name) return edit('OK. You can change its label under the payment.');
  const row = await spendingOf(user, id);
  if (!row) return edit('This was already removed.');
  if (!STORES.includes(row.note)) return edit('This was already answered.');
  const data = await planOf(user);
  const { scope, label_id } = placeFor(name, data);
  const values = { note: name, label_id, objective_id: scope.objective.id, guessed: false };
  await ask(db.from('spendings').update(values).eq('id', id).eq('user_id', user));
  await remember(user, { ...row, ...values }, name, row.note);
  return redraw(chat, user, message_id, id, data);
}

export const monthlyButtons = { monthly, named };
