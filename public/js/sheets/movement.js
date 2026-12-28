// One bank movement, which can be marked as an own transfer or the reverse.
import * as db from '../data/db.js';
import { refresh, state } from '../data/state.js';
import { dayName, time } from '../screens/money-list.js';
import { formatMoney } from '../shared/money.js';
import { paidOf } from '../shared/payments.js';
import { big, busy, closeSheet, h, sheet, toast } from '../ui/ui.js';

// One bank movement, which can be marked as an own transfer or the reverse.
export function movementSheet(r) {
  const own = r.type === 'transfer';
  const bank = own || state.movements.some((m) => m.id === r.movement && m.bank);
  const change = (e) =>
    busy(e.currentTarget, async () => {
      await db.markTransfer(r.movement, !own);
      closeSheet();
      await refresh();
      toast(
        cash
          ? 'It counts as spending.'
          : own
            ? 'No longer a transfer.'
            : 'Marked as your own transfer. It is not counted.',
      );
    });
  const cash = own && r.name === 'Cash withdrawal';
  const income = r.type === 'in' && r.movement;
  // The open bills first, then the other spending of the last 30 days.
  const bills = [
    ...state.debts.map((d) => [d.id, `${d.name}, ${formatMoney(d.remaining)} owed`]),
    ...state.recent.rows
      .filter((s) => s.amount > 0 && !state.debts.some((d) => d.id === s.id))
      .map((s) => [
        s.id,
        `${s.note || s.shop || 'No note'}, ${formatMoney(paidOf(s))}, ${dayName(s.spent_on)}`,
      ]),
  ];
  const bill = h(
    'select',
    { 'aria-label': 'Bill' },
    bills.map(([id, name]) => h('option', { value: id }, name)),
  );
  const payBack = (e) =>
    busy(e.currentTarget, async () => {
      const done = await db.payBack(bill.value, r.movement);
      if (!done) throw new Error('This was already paid back.');
      closeSheet();
      await refresh();
      toast(
        `${formatMoney(done.amount)} paid back for ${done.name}.${done.remaining ? ` ${formatMoney(done.remaining)} is still owed.` : ''}`,
      );
    });
  const notBack = (e) =>
    busy(e.currentTarget, async () => {
      for (const { id } of await db.paybacksOf(r.movement)) await db.undoPayBack(id);
      closeSheet();
      await refresh();
      toast('It counts as money in again.');
    });
  sheet(
    cash ? 'Taken out' : own ? 'Your own transfer' : r.type === 'in' ? 'Money in' : 'Money out',
    h(
      'section',
      { class: 'hero' },
      h('p', { class: 'lead' }, r.name),
      big(formatMoney(r.amount + (r.back ?? 0))),
    ),
    h(
      'p',
      { class: 'soft block' },
      [r.apps.join(' and '), `${dayName(r.day)} at ${time(r.at)}`, !own && r.status]
        .filter(Boolean)
        .join(', '),
    ),
    income &&
      r.amount > 0 &&
      bills.length > 0 &&
      h(
        'div',
        { class: 'block' },
        h('p', {}, h('b', {}, 'Did a friend pay you back?')),
        bill,
        h('button', { type: 'button', class: 'wide', onclick: payBack }, 'Yes, for this bill'),
      ),
    income &&
      r.back > 0 &&
      h('button', { type: 'button', class: 'wide', onclick: notBack }, 'This wasn’t from a friend'),
    bank &&
      h(
        'p',
        { class: 'block' },
        cash
          ? 'Cash you took out is not spending until you use it.'
          : own
            ? 'Money moved between your own accounts counts as neither spending nor money in.'
            : 'If you moved this between your own accounts, it should count as neither spending nor money in.',
      ),
    bank &&
      h(
        'button',
        { type: 'button', class: own ? 'wide' : 'main wide', onclick: change },
        cash ? 'It wasn’t cash' : own ? 'This wasn’t a transfer' : 'This was my own transfer',
      ),
  );
}
