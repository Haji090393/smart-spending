// The Money screen: every movement of a month, to check against the bank.
import { addDays, formatDay, iso, monthStart, today } from './dates.js';
import { formatMoney } from './money.js';
import { appOf, moneyList } from './payments.js';
import { app, state, walletOf } from './state.js';
import { h, icon, ruled, section } from './ui.js';

const FILTERS = { all: 'All', in: 'In', out: 'Out', check: 'To check' };
const EMPTY = { all: 'No money in or out this month.', in: 'No money in this month.', out: 'No money out this month.', check: 'Everything matches.' };

export function moneyView(openSpending, moveMonth) {
  const { month, moneyFilter: filter } = state;
  // Money set aside stays with its owner, so it isn't money out.
  const list = moneyList(state.movements, state.rows.filter((r) => walletOf(r.label_id)?.kind !== 'save'), (at) => iso(new Date(at)));
  const shown = list.rows.filter((r) => filter === 'all' || (filter === 'check' ? r.check : r.type === filter));
  const toCheck = list.rows.filter((r) => r.check).length;
  const time = (at) => new Date(at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  // The newest balance of each bank account.
  const accounts = new Map(state.movements.filter((m) => m.balance !== null).map((m) => [`${m.app} ${m.account}`, m]));
  const figure = (name, value) => h('div', {}, h('span', { class: 'soft' }, name), h('b', { class: 'number figure' }, value));

  return [
    h('h1', {}, 'Money in and out'),
    h('div', { class: 'section month' },
      h('button', { type: 'button', class: 'icon', 'aria-label': 'Previous month', onclick: () => moveMonth(-1) }, icon('back')),
      h('h2', {}, formatDay(month, { month: 'long', year: 'numeric' })),
      h('button', { type: 'button', class: 'icon', 'aria-label': 'Next month', disabled: month === monthStart(today()), onclick: () => moveMonth(1) }, icon('arrow'))),
    h('div', { class: 'halves' }, figure('In', formatMoney(list.in)), figure('Out', formatMoney(list.out))),
    [...accounts.values()].map((m) => h('p', { class: 'soft' }, `${appOf(m.app).name}${m.account ? ` …${m.account}` : ''}: ${formatMoney(m.balance)} on ${formatDay(iso(new Date(m.created_at)), { day: 'numeric', month: 'short' })} at ${time(m.created_at)}`)),
    h('div', { class: 'chips', role: 'group', 'aria-label': 'Filter' }, Object.entries(FILTERS).map(([id, name]) => h('button', { type: 'button', 'aria-pressed': String(filter === id), onclick: () => { state.moneyFilter = id; app.render(); } }, id === 'check' && toCheck ? `${name} (${toCheck})` : name))),
    filter === 'check' && toCheck > 0 && h('p', { class: 'hint' }, 'These don’t match between your phone’s notifications and your spending.'),
    shown.length === 0 && h('p', { class: 'empty' }, EMPTY[filter]),
    [...new Set(shown.map((r) => r.day))].map((day) => [
      section(day === today() ? 'Today' : day === addDays(today(), -1) ? 'Yesterday' : formatDay(day)),
      h('ul', { class: 'list' }, shown.filter((r) => r.day === day).map((r) => ruled({
        name: r.name || 'No note', right: `${r.type === 'in' ? '+' : '−'}${formatMoney(r.amount)}`, state: r.check ? 'over' : '',
        sub: [r.apps.length && time(r.at), r.apps.join(' and '), r.status].filter(Boolean).join(', '),
        onclick: r.spending && (() => openSpending(r.spending)),
      }))),
    ]),
  ];
}
