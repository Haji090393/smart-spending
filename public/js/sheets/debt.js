// What friends still pay back for one bill.
import * as db from '../data/db.js';
import { refresh } from '../data/state.js';
import { formatDay } from '../shared/dates.js';
import { formatMoney } from '../shared/money.js';
import { big, busy, closeSheet, h, sheet, toast } from '../ui/ui.js';

export function debtSheet(d) {
  const button = (text, look, message, task) =>
    h(
      'button',
      {
        type: 'button',
        class: look,
        onclick: (e) =>
          busy(e.currentTarget, async () => {
            await task();
            closeSheet();
            await refresh();
            toast(message);
          }),
      },
      text,
    );
  sheet(
    'Owed to you',
    h('section', { class: 'hero' }, h('p', { class: 'lead' }, d.name), big(formatMoney(d.remaining))),
    h(
      'p',
      { class: 'block' },
      `You paid ${formatMoney(d.amount + d.owed)} on ${formatDay(d.spent_on)}. Your share is ${formatMoney(d.amount)}${d.paid ? `, and ${formatMoney(d.paid)} was paid back` : ''}.`,
    ),
    h(
      'p',
      { class: 'hint' },
      'Paid by bank transfer? Open that money in the list of Money in, and choose this bill.',
    ),
    button('Paid back in cash', 'main wide', 'Paid back.', () => db.payBack(d.id)),
    button('It won’t be paid back', 'wide', 'It now counts as your own spending.', () =>
      db.setOwed(d.id, d.paid),
    ),
  );
}
