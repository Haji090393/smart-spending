// What the buttons under a message do.
// deno-lint-ignore-file no-explicit-any
import { addMonths, formatDay } from '../../../public/js/shared/dates.js';
import { formatMoney } from '../../../public/js/shared/money.js';
import { appOf, paidOf } from '../../../public/js/shared/payments.js';
import { budgetAt, budgetRow, scopeOf, scopes } from '../../../public/js/shared/plan.js';
import { ask, db, type Label, mine, notified, owner, planOf, vietnamDay } from './database.ts';
import { monthlyButtons } from './monthly.ts';
import { paybackButtons } from './paybacks.ts';
import { refundButtons } from './refunds.ts';
import { listToCheck, reviewButtons } from './review.ts';
import { labelButtons, redraw, scopeWith } from './saved.ts';
import { APP, idFrom, telegram } from './telegram.ts';

// One tap on a button under a message. id is the spending or the payment that
// the button belongs to, and short the rest of its data.
export type Tap = {
  chat: number;
  user: string;
  message_id: number;
  id: string;
  short: string;
  edit: (text: string, buttons?: unknown[][]) => Promise<unknown>;
};

const REMOVED = 'This was already removed.';

const showLabels = (tap: Tap, data: any, scope: any) =>
  telegram('editMessageReplyMarkup', {
    chat_id: tap.chat,
    message_id: tap.message_id,
    reply_markup: { inline_keyboard: labelButtons(tap.id, data, scope) },
  });

export const saveOnce = async (row: Record<string, unknown>) => {
  const { error } = await db.from('spendings').insert(row);
  if (error && error.code !== '23505') throw error;
};

async function undo({ user, id, edit }: Tap) {
  const [gone] = await ask(db.from('spendings').delete().eq('id', id).eq('user_id', user).select());
  return edit(
    gone ? `↩️ Removed ${formatMoney(paidOf(gone))}${gone.note ? ` · ${gone.note}` : ''}` : REMOVED,
  );
}

async function skip({ user, id, edit }: Tap) {
  await ask(
    db.from('payments').update({ state: 'skipped' }).eq('id', id).eq('user_id', user).eq('state', 'asked'),
  );
  return edit('Not saved.');
}

// A payment typed by hand is the same as one from a notification.
async function join({ user, id, edit }: Tap) {
  const same = await notified(user, id);
  if (!same) return edit('This was already answered.');
  // The person's own words and label are the better ones.
  const { typed, spending } = same;
  const better = {
    note: typed.note || spending.note,
    given: typed.given || spending.given,
    ...(typed.label_id && { label_id: typed.label_id, objective_id: typed.objective_id }),
  };
  await ask(db.from('spendings').update(better).eq('id', spending.id).eq('user_id', user));
  await ask(db.from('spendings').delete().eq('id', id).eq('user_id', user));
  return edit(`Counted once: ${formatMoney(spending.amount)}${better.note ? ` · ${better.note}` : ''}`);
}

async function keep({ user, id, edit }: Tap) {
  const same = await notified(user, id);
  if (!same) return edit('This was already answered.');
  await ask(db.from('payments').update({ twin: id }).eq('id', same.id).eq('user_id', user));
  return edit('Kept both.');
}

// Money saved as missing has been found, so its spending shrinks or goes.
async function less({ user, id, edit }: Tap) {
  const [movement] = await ask(mine('payments', user).eq('id', id));
  if (!movement?.gap_spending) return edit(REMOVED);
  const extra =
    movement.gap < 0
      ? db.from('spendings').update({ amount: -movement.gap, owed: 0 })
      : db.from('spendings').delete();
  await ask(extra.eq('id', movement.gap_spending).eq('user_id', user));
  return edit(
    movement.gap < 0
      ? `Changed to ${formatMoney(-movement.gap)}, which is still missing.`
      : 'Removed the extra one.',
  );
}

async function own({ user, id, edit }: Tap) {
  await ask(db.rpc('mark_transfer', { p_id: id, p_on: true, p_user: user }));
  const [row] = await ask(mine('payments', user).eq('id', id));
  if (row?.state !== 'transfer') return edit('This was already changed.');
  return edit(`↔️ ${formatMoney(row.amount)} · Your own transfer, not counted.`, [
    [{ text: 'Not a transfer', callback_data: `real:${id}` }],
  ]);
}

async function real({ chat, user, message_id, id, edit }: Tap) {
  const data = await planOf(user);
  const out = await ask(db.rpc('mark_transfer', { p_id: id, p_on: false, p_user: user }));
  return out ? redraw(chat, user, message_id, out, data) : edit('Counted as money in.');
}

// Saves a payment the bot had asked about.
async function add({ chat, user, message_id, id, edit }: Tap) {
  const data = await planOf(user);
  const [waiting] = await ask(mine('payments', user).eq('id', id).eq('state', 'asked'));
  if (!waiting) return edit('This is no longer waiting. If it is missing, send it like “45k lunch”.');
  const known = data.labels.some((l: Label) => l.id === waiting.label_id);
  await saveOnce({
    id,
    user_id: user,
    amount: waiting.amount,
    note: waiting.note,
    label_id: known ? waiting.label_id : null,
    objective_id: scopeOf(data, waiting.objective_id).objective.id,
    spent_on: vietnamDay(new Date(waiting.created_at)),
    source: 'quick',
  });
  await ask(db.from('payments').update({ state: 'saved' }).eq('id', id).eq('user_id', user));
  return redraw(chat, user, message_id, id, data);
}

// Saves money that left the bank without a notification.
async function gap({ chat, user, message_id, id, edit }: Tap) {
  const data = await planOf(user);
  const [movement] = await ask(mine('payments', user).eq('id', id));
  if (movement?.gap_spending) return edit('This is already in your spending.');
  if (!(movement?.gap < 0)) return edit('Nothing is missing any more.');
  const spending = await idFrom(`gap:${id}`);
  await saveOnce({
    id: spending,
    user_id: user,
    amount: -movement.gap,
    note: `Missed ${appOf(movement.app).name} payment`,
    objective_id: scopeOf(data).objective.id,
    spent_on: vietnamDay(new Date(movement.created_at)),
    source: 'quick',
  });
  await ask(db.from('payments').update({ gap_spending: spending }).eq('id', id).eq('user_id', user));
  return redraw(chat, user, message_id, spending, data);
}

async function give({ chat, user, message_id, id, short, edit }: Tap) {
  const data = await planOf(user);
  const [row] = await ask(
    db
      .from('spendings')
      .update({ given: short === '1' })
      .eq('id', id)
      .eq('user_id', user)
      .select(),
  );
  return row ? redraw(chat, user, message_id, id, data) : edit(REMOVED);
}

// Offers the labels of the objective this spending belongs to.
async function pick(tap: Tap) {
  const data = await planOf(tap.user);
  const [row] = await ask(mine('spendings', tap.user).eq('id', tap.id));
  return row ? showLabels(tap, data, scopeWith(data, row)) : tap.edit(REMOVED);
}

// Shows another objective's labels. Nothing changes until one is tapped.
async function move(tap: Tap) {
  const data = await planOf(tap.user);
  const scope = scopes(data).find((s) => s.objective.id?.startsWith(tap.short));
  if (scope) await showLabels(tap, data, scope);
}

async function set({ chat, user, message_id, id, short, edit }: Tap) {
  const data = await planOf(user);
  const label = data.labels.find((l: Label) => l.id.startsWith(short));
  if (!label) return undefined;
  const home = scopes(data).find((s) => s.labels.some((l: Label) => l.id === label.id));
  const [row] = await ask(
    db
      .from('spendings')
      .update({ label_id: label.id, objective_id: home?.objective.id ?? null, guessed: false })
      .eq('id', id)
      .eq('user_id', user)
      .select(),
  );
  return row ? redraw(chat, user, message_id, id, data) : edit(REMOVED);
}

const BUTTONS: Record<string, (tap: Tap) => Promise<unknown>> = {
  undo,
  skip,
  join,
  keep,
  less,
  own,
  real,
  add,
  gap,
  give,
  pick,
  move,
  set,
  ...paybackButtons,
  ...refundButtons,
  ...reviewButtons,
  ...monthlyButtons,
};

// A button's data is "action:id", with a third part for some.
export async function press(query: {
  id: string;
  data?: string;
  message?: { message_id: number; chat: { id: number } };
}) {
  await telegram('answerCallbackQuery', { callback_query_id: query.id });
  if (!query.message) return;
  const {
    message_id,
    chat: { id: chat },
  } = query.message;
  const [action, id = '', short = ''] = (query.data ?? '').split(':');
  if (action === 'budget' && id === 'keep' && /^\d{4}-\d{2}-01$/.test(short))
    return keepBudget(chat, message_id, short);
  if (action === 'check') {
    const user = await owner(chat);
    return user && listToCheck(chat, user);
  }
  if (!/^[0-9a-f-]{36}$/.test(id) || !Object.hasOwn(BUTTONS, action)) return;
  const user = await owner(chat);
  if (!user) return;
  const edit = (text: string, buttons: unknown[][] = []) =>
    telegram('editMessageText', {
      chat_id: chat,
      message_id,
      text,
      reply_markup: { inline_keyboard: buttons },
    });
  await BUTTONS[action]({ chat, user, message_id, id, short, edit });
}

const monthName = (day: string) => formatDay(day, { month: 'long' });

// The budget of the month before goes on, for every objective without one.
async function keepBudget(chat: number, message_id: number, month: string) {
  const user = await owner(chat);
  if (!user) return;
  const plan = await planOf(user);
  const data = budgetAt(plan, plan.budgets, month);
  const open = data.objectives.filter(
    (o: any) =>
      o.monthly_amount !== null &&
      !plan.budgets.some((b: any) => b.objective_id === o.id && b.month === month),
  );
  // One that was set in the app in the meantime stays as it is.
  if (open.length)
    await ask(
      db.from('month_budgets').upsert(
        open.map((o: Label) => ({ ...budgetRow(data, o.id, month), user_id: user })),
        { onConflict: 'objective_id,month', ignoreDuplicates: true },
      ),
    );
  const text = open.length
    ? `✅ ${monthName(month)} has the same budget as ${monthName(addMonths(month, -1))}. You can change it in ${APP} any day.`
    : `${monthName(month)}'s budget is already set.`;
  await telegram('editMessageText', {
    chat_id: chat,
    message_id,
    text,
    link_preview_options: { is_disabled: true },
  });
}
