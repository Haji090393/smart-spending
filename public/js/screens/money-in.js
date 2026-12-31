// Money in: how much there is, and what came in.
import { state } from '../data/state.js';
import { formatDay } from '../shared/dates.js';
import { formatMoney } from '../shared/money.js';
import { balancesOf } from '../shared/payments.js';
import { sum } from '../shared/report.js';
import { balanceSheet } from '../sheets/balance.js';
import { cashSheet } from '../sheets/cash.js';
import { debtSheet } from '../sheets/debt.js';
import { movementSheet } from '../sheets/movement.js';
import { big, h, ruled, section, tile } from '../ui/ui.js';
import { byDay, dayName, dayOf, monthBar, monthList, time } from './money-list.js';

// How much there is, and what came in.
export function moneyInView() {
  const { cash, debts } = state;
  const { accounts, total } = balancesOf(state.balances, cash);
  const rows = monthList();
  const income = rows.filter((r) => r.type === 'in');
  const moved = rows.filter((r) => r.type === 'transfer');
  const line = (sign) => (r) =>
    ruled({
      lead: tile('down'),
      name: r.name,
      right: `${sign}${formatMoney(r.full ?? r.amount)}`,
      state: r.check ? 'over' : '',
      sub: [r.status, r.type === 'in' && r.name !== r.apps[0] && r.apps[0], time(r.at)]
        .filter(Boolean)
        .join(', '),
      onclick: r.movement ? () => movementSheet(r) : undefined,
    });
  return [
    h('h1', {}, 'Money in'),
    accounts.length || cash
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
                sub: `${a.entered ? 'You entered it' : 'Bank notification'}, ${dayName(dayOf(a.at))} at ${time(a.at)}`,
                onclick: () => balanceSheet(a),
              }),
            ),
            cash &&
              ruled({
                lead: tile('coin'),
                name: 'Cash',
                right: cash.counted ? formatMoney(cash.amount) : 'Not counted',
                sub: cash.counted
                  ? `Counted ${formatDay(dayOf(cash.since))}, then followed`
                  : 'Not in the total. Tap to count it',
                onclick: cashSheet,
              }),
          ),
          h(
            'p',
            { class: 'hint' },
            'Not the same as in your bank? Tap the account and enter the real balance.',
          ),
        ]
      : h('p', { class: 'empty' }, 'Your balance shows here after the next notification from your bank.'),
    h('button', { type: 'button', class: 'link', onclick: () => balanceSheet() }, 'Add an account'),
    !cash && h('button', { type: 'button', class: 'link', onclick: cashSheet }, 'Add the cash you have'),
    debts.length > 0 && [
      section('Owed to you', formatMoney(debts.reduce((all, d) => all + d.remaining, 0))),
      h(
        'ul',
        { class: 'list' },
        debts.map((d) =>
          ruled({
            lead: tile('people'),
            name: d.name,
            right: formatMoney(d.remaining),
            sub: [formatDay(d.spent_on), d.paid > 0 && `${formatMoney(d.paid)} paid back`]
              .filter(Boolean)
              .join(', '),
            onclick: () => debtSheet(d),
          }),
        ),
      ),
    ],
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
            sub: [dayName(r.day), time(r.at), r.cash && r.status].filter(Boolean).join(', '),
            onclick: () => movementSheet(r),
          }),
        ),
      ),
    ],
  ];
}
