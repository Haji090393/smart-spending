// One bank movement, which can be marked as an own transfer or the reverse.
import * as db from '../data/db.js';
import { refresh, state } from '../data/state.js';
import { dayName, time } from '../screens/money-list.js';
import { formatMoney } from '../shared/money.js';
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
      toast(own ? 'No longer a transfer.' : 'Marked as your own transfer. It is not counted.');
    });
  sheet(
    own ? 'Your own transfer' : r.type === 'in' ? 'Money in' : 'Money out',
    h('section', { class: 'hero' }, h('p', { class: 'lead' }, r.name), big(formatMoney(r.amount))),
    h(
      'p',
      { class: 'soft block' },
      [r.apps.join(' and '), `${dayName(r.day)} at ${time(r.at)}`, !own && r.status]
        .filter(Boolean)
        .join(', '),
    ),
    bank &&
      h(
        'p',
        { class: 'block' },
        own
          ? 'Money moved between your own accounts counts as neither spending nor money in.'
          : 'If you moved this between your own accounts, it should count as neither spending nor money in.',
      ),
    bank &&
      h(
        'button',
        { type: 'button', class: own ? 'wide' : 'main wide', onclick: change },
        own ? 'This wasn’t a transfer' : 'This was my own transfer',
      ),
  );
}
