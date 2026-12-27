// Money in: how much there is, and what came in.
import { state } from '../data/state.js';
import { formatDay } from '../shared/dates.js';
import { formatMoney } from '../shared/money.js';
import { balancesOf } from '../shared/payments.js';
import { sum } from '../shared/report.js';
import { movementSheet } from '../sheets/movement.js';
import { big, h, ruled, section, tile } from '../ui/ui.js';
import { byDay, dayName, dayOf, monthBar, monthList, time } from './money-list.js';

// How much there is, and what came in.
export function moneyInView() {
  const { accounts, total } = balancesOf(state.balances);
  const rows = monthList();
  const income = rows.filter((r) => r.type === 'in');
  const moved = rows.filter((r) => r.type === 'transfer');
  const line = (sign) => (r) =>
    ruled({
      lead: tile('down'),
      name: r.name,
      right: `${sign}${formatMoney(r.amount)}`,
      state: r.check ? 'over' : '',
      sub: [r.type === 'in' && r.name !== r.apps[0] && r.apps[0], time(r.at), r.check && r.status]
        .filter(Boolean)
        .join(', '),
      onclick: r.movement ? () => movementSheet(r) : undefined,
    });
  return [
    h('h1', {}, 'Money in'),
    accounts.length
      ? [
          h('section', { class: 'hero' }, h('p', { class: 'lead' }, 'You have'), big(formatMoney(total))),
          h(
            'ul',
            { class: 'list' },
            accounts.map((a) =>
              ruled({
                lead: tile('coin'),
                name: a.name,
                right: formatMoney(a.balance),
                sub: `${dayName(dayOf(a.at))} at ${time(a.at)}`,
              }),
            ),
          ),
          h('p', { class: 'hint' }, 'From the last notification of each bank account.'),
        ]
      : h('p', { class: 'empty' }, 'Your balance shows here after the next notification from your bank.'),
    monthBar(),
    h(
      'p',
      { class: 'between' },
      h('span', {}, `Came in during ${formatDay(state.month, { month: 'long' })}`),
      h('b', { class: 'number' }, formatMoney(sum(income.filter((r) => r.counted)))),
    ),
    income.length === 0 && h('p', { class: 'empty' }, 'No money in this month.'),
    byDay(income, (list) => formatMoney(sum(list.filter((r) => r.counted))), line('+')),
    moved.length > 0 && [
      section('Between your accounts', 'Not counted'),
      h(
        'ul',
        { class: 'list' },
        moved.map((r) =>
          ruled({
            lead: tile('swap'),
            name: r.name,
            right: formatMoney(r.amount),
            sub: `${dayName(r.day)}, ${time(r.at)}`,
            onclick: () => movementSheet(r),
          }),
        ),
      ),
    ],
  ];
}
