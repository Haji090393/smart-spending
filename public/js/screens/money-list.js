// The parts that Money in and Money out share: the month, its days, and
// whether a spending has a bank record.
import { refresh, state, walletOf } from '../data/state.js';
import { addDays, addMonths, formatDay, iso, monthStart, today } from '../shared/dates.js';
import { moneyList, toCheck } from '../shared/payments.js';
import { busy, h, icon, section } from '../ui/ui.js';

export const dayOf = (at) => iso(new Date(at));

export const time = (at) => new Date(at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });

const isAside = (r) => walletOf(r.label_id)?.kind === 'save';

export function monthList() {
  const list = moneyList(state.movements, state.rows, dayOf, isAside);
  // A spending can have been moved to a day in another month.
  return list.rows.filter((r) => monthStart(r.day) === state.month);
}

// What still needs the person, in the last 30 days.
export const checkList = () =>
  toCheck(moneyList(state.recent.movements, state.recent.rows, dayOf, isAside).rows);

export const rowOf = (spending) =>
  [...monthList(), ...checkList()].find((r) => r.spending?.id === spending.id);

async function moveMonth(n) {
  await busy(null, async () => {
    state.month = addMonths(state.month, n);
    state.filter = null;
    await refresh();
  });
}

export const monthBar = () =>
  h(
    'div',
    { class: 'month' },
    h(
      'button',
      { type: 'button', class: 'icon', 'aria-label': 'Previous month', onclick: () => moveMonth(-1) },
      icon('back'),
    ),
    h('h2', {}, formatDay(state.month, { month: 'long', year: 'numeric' })),
    h(
      'button',
      {
        type: 'button',
        class: 'icon',
        'aria-label': 'Next month',
        disabled: state.month === monthStart(today()),
        onclick: () => moveMonth(1),
      },
      icon('arrow'),
    ),
  );

export const dayName = (day) =>
  day === today() ? 'Today' : day === addDays(today(), -1) ? 'Yesterday' : formatDay(day);

export const byDay = (rows, side, line) =>
  [...new Set(rows.map((r) => r.day))].map((day) => {
    const list = rows.filter((r) => r.day === day);
    return [section(dayName(day), side(list)), h('ul', { class: 'list' }, list.map(line))];
  });

// Says whether a spending has a transaction record.
export const matchLine = (r) =>
  r &&
  (r.apps.length
    ? h(
        'small',
        { class: 'match yes' },
        icon('match', 12),
        h('span', {}, h('span', { class: 'sr' }, 'Matches '), r.apps.join(' and ')),
      )
    : h('small', { class: 'match' }, 'No bank record'));
