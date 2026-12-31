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
          ? r.name === 'Cash deposit'
            ? 'It counts as money in.'
            : 'It counts as spending.'
          : own
            ? 'No longer a transfer.'
            : 'Marked as your own transfer. It is not counted.',
      );
    });
  const cash = r.cash;
  const income = r.type === 'in' && r.movement;
  // The open bills first, then the other spending of the last 30 days.
  const bills = [
    ...state.debts.map((d) => [d.id, `${d.name}, ${formatMoney(d.remaining)} owed`]),
    ...state.recent.rows
      .filter((s) => s.amount > 0 && !state.debts.some((d) => d.id === s.id))
      // What cost exactly this much is the likely one.
      .sort((a, b) => (paidOf(b) === r.full) - (paidOf(a) === r.full))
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
  // Money that a shop gave back.
  const refund = (e) =>
    busy(e.currentTarget, async () => {
      const done = await db.refundSpending(bill.value, r.movement);
      if (!done) throw new Error('This was already refunded.');
      closeSheet();
      await refresh();
      toast(`${formatMoney(done.amount)} taken off ${done.name}.`);
    });
  const returned = (as, message) => (e) =>
    busy(e.currentTarget, async () => {
      await db.markReturned(r.movement, as);
      closeSheet();
      await refresh();
      toast(message);
    });
  const notBack = (e) =>
    busy(e.currentTarget, async () => {
      for (const { id } of await db.paybacksOf(r.movement)) await db.undoPayBack(id);
      closeSheet();
      await refresh();
      toast('It counts as money in again.');
    });
  sheet(
    cash ? r.name : own ? 'Your own transfer' : r.type === 'in' ? 'Money in' : 'Money out',
    h('section', { class: 'hero' }, h('p', { class: 'lead' }, r.name), big(formatMoney(r.full ?? r.amount))),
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
        h('p', {}, h('b', {}, 'Did this money come back for a spending?')),
        bill,
        h('button', { type: 'button', class: 'wide', onclick: refund }, 'The shop refunded it'),
        !r.refunded &&
          h('button', { type: 'button', class: 'wide', onclick: payBack }, 'A friend paid me back'),
      ),
    income &&
      !r.back &&
      h(
        'div',
        { class: 'block' },
        r.check &&
          h(
            'button',
            {
              type: 'button',
              class: 'wide',
              onclick: returned('refund', 'It is a refund, and not counted.'),
            },
            'A refund for something not listed',
          ),
        r.returned !== 'cashback' &&
          !r.refunded &&
          h(
            'button',
            {
              type: 'button',
              class: 'wide',
              onclick: returned('cashback', 'It is cashback, and not counted.'),
            },
            'It is cashback',
          ),
        r.returned &&
          h(
            'button',
            { type: 'button', class: 'wide', onclick: returned(null, 'It counts as money in.') },
            r.returned === 'refund' ? 'This wasn’t a refund' : 'This wasn’t cashback',
          ),
      ),
    income &&
      r.back > 0 &&
      h('button', { type: 'button', class: 'wide', onclick: notBack }, 'This wasn’t from a friend'),
    bank &&
      h(
        'p',
        { class: 'block' },
        cash
          ? r.name === 'Cash deposit'
            ? 'Cash you put into the bank is not money in.'
            : 'Cash you took out is not spending until you use it.'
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
