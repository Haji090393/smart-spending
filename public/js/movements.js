// Money in and money out, each next to what the phone's notifications said.
import { addDays, formatDay, iso, monthStart, today } from './dates.js';
import * as db from './db.js';
import { formatMoney } from './money.js';
import { balancesOf, moneyList } from './payments.js';
import { KINDS, monthOf } from './plan.js';
import { sum } from './report.js';
import { app, choose, labelName, refresh, scope, state, walletOf } from './state.js';
import { big, busy, closeSheet, h, icon, ruled, section, sheet, toast } from './ui.js';

const dayOf = (at) => iso(new Date(at));
const time = (at) => new Date(at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
const isAside = (r) => walletOf(r.label_id)?.kind === 'save';
function monthList() {
  const list = moneyList(state.movements, state.rows, dayOf, isAside);
  // A spending can have been moved to a day in another month.
  return list.rows.filter((r) => monthStart(r.day) === state.month);
}
export const rowOf = (spending) => monthList().find((r) => r.spending?.id === spending.id);
const objectiveOf = (r) => state.objectives.map((o) => scope(o.id)).find((s) => s.all([r]).length) ?? scope();

const monthBar = (moveMonth) => h('div', { class: 'section month' },
  h('button', { type: 'button', class: 'icon', 'aria-label': 'Previous month', onclick: () => moveMonth(-1) }, icon('back')),
  h('h2', {}, formatDay(state.month, { month: 'long', year: 'numeric' })),
  h('button', { type: 'button', class: 'icon', 'aria-label': 'Next month', disabled: state.month === monthStart(today()), onclick: () => moveMonth(1) }, icon('arrow')));
const figure = (name, value, look = '') => h('div', {}, h('span', { class: 'soft' }, name), h('b', { class: `number figure ${look}` }, value));
const dayName = (day) => (day === today() ? 'Today' : day === addDays(today(), -1) ? 'Yesterday' : formatDay(day));
const byDay = (rows, side, line) => [...new Set(rows.map((r) => r.day))].map((day) => {
  const list = rows.filter((r) => r.day === day);
  return [section(dayName(day), side(list)), h('ul', { class: 'list' }, list.map(line))];
});

// Says whether a spending has a transaction record.
export const matchLine = (r) => r && (r.apps.length
  ? h('span', { class: 'match yes' }, icon('match', 14), `Matches ${r.apps.join(' and ')}`)
  : h('span', { class: 'match' }, 'No bank record'));

function outRow(r, openSpending) {
  const s = r.spending;
  const own = s && objectiveOf(s);
  const inside = [
    h('span', { class: 'between' }, h('b', {}, r.name || (s && labelName(s.label_id)) || 'No note'), h('span', { class: `number figure ${r.check ? 'over' : ''}` }, formatMoney(r.amount))),
    s ? h('span', { class: 'detail' }, h('span', { class: `tag ${own.objective.kind}` }, own.name), h('small', {}, [own.wallet(s)?.name, labelName(s.label_id)].filter(Boolean).join(', ')))
      : h('small', {}, [r.apps[0], time(r.at)].filter(Boolean).join(', ')),
    s && matchLine(r),
    r.status && h('small', {}, r.status),
  ];
  const open = s ? () => openSpending(s) : r.movement ? () => movementSheet(r) : null;
  return h('li', {}, open ? h('button', { type: 'button', class: 'ruled', onclick: open }, inside) : h('div', { class: 'ruled' }, inside));
}

// Everything that went out, from all objectives in one list.
export function outList(openSpending, moveMonth) {
  const rows = monthList().filter((r) => r.type !== 'in');
  const { filter } = state;
  const isNow = state.month === monthStart(today());
  const name = formatDay(state.month, { month: 'long' });
  const objective = state.objectives.find((o) => o.id === filter);
  const s = objective && scope(filter);
  const uncounted = (r) => !r.counted && !r.check && !r.aside;
  const toCheck = rows.filter((r) => r.check);
  const shown = rows.filter((r) => (objective ? r.spending && s.all([r.spending]).length : filter === 'check' ? r.check : filter === 'not' ? uncounted(r) : !uncounted(r)));
  const counted = rows.filter((r) => r.counted);
  const pick = (id, text) => h('button', { type: 'button', 'aria-pressed': String((filter ?? null) === id), onclick: () => { if (state.objectives.some((o) => o.id === id)) choose(id); state.filter = id; app.render(); } }, text);

  let figures;
  if (objective) {
    const m = monthOf(s, state.rows);
    const goal = objective.weekly_goal;
    const week = sum(s.spent(state.thisWeek).filter((r) => !s.fixed.has(r.label_id)));
    figures = [
      isNow && goal !== null && figure(week > goal ? 'Over this week' : 'Left this week', formatMoney(Math.abs(goal - week)), week > goal ? 'over' : ''),
      isNow && m.left !== null && figure(m.left < 0 ? `Over in ${name}` : `Left in ${name}`, formatMoney(Math.abs(m.left)), m.left < 0 ? 'over' : ''),
      (!isNow || goal === null || m.left === null) && figure(`Spent in ${name}`, formatMoney(m.spent)),
      !isNow && m.saved > 0 && figure('Set aside', formatMoney(m.saved)),
    ];
  } else figures = [figure(`Spent in ${name}`, formatMoney(sum(counted))), figure('With a bank record', `${counted.filter((r) => r.apps.length).length} of ${counted.length}`)];

  const EMPTY = { check: 'Everything matches.', not: 'Nothing here this month.' };
  return [
    monthBar(moveMonth),
    h('div', { class: 'halves' }, figures),
    objective && isNow && objective.monthly_amount === null && h('button', { type: 'button', class: 'link', onclick: () => app.go('budget') }, 'Set a monthly budget'),
    h('div', { class: 'chips wrap', role: 'group', 'aria-label': 'Filter' }, pick(null, 'All'),
      toCheck.length > 0 && pick('check', `To check (${toCheck.length})`),
      state.objectives.length > 1 && state.objectives.map((o) => pick(o.id, KINDS[o.kind].name)),
      rows.some(uncounted) && pick('not', 'Not counted')),
    filter === 'check' && toCheck.length > 0 && h('p', { class: 'hint' }, 'These don’t match between your phone’s notifications and your spending.'),
    filter === 'not' && h('p', { class: 'hint' }, 'Your own transfers, and payments you removed or said No to.'),
    shown.length === 0 && h('p', { class: 'empty' }, EMPTY[filter] ?? (isNow ? 'No spending yet this month. Try typing “45k lunch” above.' : 'No spending in this month.')),
    byDay(shown, (list) => (filter === 'not' ? null : formatMoney(sum(list.filter((r) => r.counted)))), (r) => outRow(r, openSpending)),
  ];
}

// How much there is, and what came in.
export function moneyInView(moveMonth) {
  const { accounts, total } = balancesOf(state.balances);
  const rows = monthList();
  const income = rows.filter((r) => r.type === 'in');
  const moved = rows.filter((r) => r.type === 'transfer');
  const line = (sign) => (r) => ruled({
    name: r.name, right: `${sign}${formatMoney(r.amount)}`, state: r.check ? 'over' : '',
    sub: [r.type === 'in' && r.name !== r.apps[0] && r.apps[0], time(r.at), r.check && r.status].filter(Boolean).join(', '),
    onclick: r.movement ? () => movementSheet(r) : undefined,
  });
  return [
    h('h1', {}, 'Money in'),
    accounts.length
      ? [h('p', { class: 'lead' }, 'You have'), big(formatMoney(total)),
        h('ul', { class: 'list thick' }, accounts.map((a) => ruled({ name: a.name, right: formatMoney(a.balance), sub: `${dayName(dayOf(a.at))} at ${time(a.at)}` }))),
        h('p', { class: 'hint' }, 'From the last notification of each bank account.')]
      : h('p', { class: 'empty' }, 'Your balance shows here after the next notification from your bank.'),
    monthBar(moveMonth),
    h('div', { class: 'halves' }, figure(`In ${formatDay(state.month, { month: 'long' })}`, formatMoney(sum(income.filter((r) => r.counted)))), moved.length > 0 && figure('Moved by you', formatMoney(sum(moved)))),
    income.length === 0 && h('p', { class: 'empty' }, 'No money in this month.'),
    byDay(income, (list) => formatMoney(sum(list.filter((r) => r.counted))), line('+')),
    moved.length > 0 && [section('Between your accounts', 'Not counted'), h('ul', { class: 'list' }, moved.map((r) => ruled({
      name: r.name, right: formatMoney(r.amount), sub: `${dayName(r.day)}, ${time(r.at)}`, onclick: () => movementSheet(r),
    })))],
  ];
}

// One bank movement, which can be marked as an own transfer or the reverse.
export function movementSheet(r) {
  const own = r.type === 'transfer';
  const bank = own || state.movements.some((m) => m.id === r.movement && m.bank);
  const change = (e) => busy(e.currentTarget, async () => {
    await db.markTransfer(r.movement, !own);
    closeSheet();
    await refresh();
    toast(own ? 'No longer a transfer.' : 'Marked as your own transfer. It is not counted.');
  });
  sheet(own ? 'Your own transfer' : r.type === 'in' ? 'Money in' : 'Money out',
    h('p', { class: 'lead' }, r.name), big(formatMoney(r.amount)),
    h('p', { class: 'soft' }, [r.apps.join(' and '), `${dayName(r.day)} at ${time(r.at)}`, !own && r.status].filter(Boolean).join(', ')),
    bank && h('p', { class: 'block' }, own ? 'Money moved between your own accounts counts as neither spending nor money in.' : 'If you moved this between your own accounts, it should count as neither spending nor money in.'),
    bank && h('button', { type: 'button', class: own ? 'wide' : 'main wide', onclick: change }, own ? 'This wasn’t a transfer' : 'This was my own transfer'));
}
