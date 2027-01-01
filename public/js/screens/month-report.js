// The monthly report: the balance, the speed of spending and what is left
// over, then what changed in each category of each objective.
import { app, labelName, refresh, state } from '../data/state.js';
import { addMonths, daysInMonth, formatDay, monthStart, today } from '../shared/dates.js';
import {
  FORECAST_FROM,
  categoryChanges,
  dailyLimit,
  monthInsight,
  shortMoney,
  together,
  whyChanged,
} from '../shared/insight.js';
import { formatMoney } from '../shared/money.js';
import { balancesOf } from '../shared/payments.js';
import { budgetAt, scopes } from '../shared/plan.js';
import { leftOverSheet } from '../sheets/left-over.js';
import { labelTile } from '../ui/inputs.js';
import { big, busy, h, icon } from '../ui/ui.js';
import { dayName, dayOf, time } from './money-list.js';
import { sharesView } from './month-shares.js';

const near = (n) => formatMoney(Math.round(n / 1000) * 1000);
const soft = (...text) => h('p', { class: 'soft' }, ...text);
const amount = (n) => h('b', { class: 'number' }, formatMoney(n));

export function monthView(all) {
  const month = state.reviewMonth;
  const every = scopes(budgetAt(state, state.budgets, month));
  const shown = all ? every : every.filter((s) => every.length === 1 || s.objective.id === state.objective);
  const parts = shown.map((s) => ({
    scope: s,
    x: monthInsight(s, state.review, month, today()),
    changes: categoryChanges(s, state.review, month, today()),
  }));
  const x = together(parts.map((p) => p.x));
  const without = parts.filter((p) => p.x.planned === null).map((p) => p.scope.name);
  // The balance is of today, and of all the money, so it has no place in
  // another month or beside a single objective.
  const { accounts, total } = balancesOf(state.balances, state.cash);
  const balance = x.running && accounts.length > 0 && shown.length === every.length;
  const showLeft = () => leftOverSheet({ x, parts, month, without });
  return [
    monthBar(month),
    balance ? balanceCard(accounts, total, state.cash) : resultCard(x, month, showLeft),
    figures(x, month, balance, showLeft),
    without.length > 0 &&
      x.planned !== null &&
      soft(
        `${without.join(' and ')} ${without.length === 1 ? 'has' : 'have'} no monthly amount, so only the speed counts ${without.length === 1 ? 'it' : 'them'}.`,
      ),
    sharesView(shown, month),
    categories(parts, month, all),
  ];
}

function monthBar(month) {
  const move = (n) =>
    busy(null, async () => {
      state.reviewMonth = addMonths(month, n);
      await refresh();
    });
  const button = (name, label, n, disabled) =>
    h(
      'button',
      { type: 'button', class: 'icon', 'aria-label': label, disabled, onclick: () => move(n) },
      icon(name),
    );
  return h(
    'div',
    { class: 'month' },
    button('back', 'Previous month', -1),
    h('h2', {}, formatDay(month, { month: 'long', year: 'numeric' })),
    button('arrow', 'Next month', 1, month === monthStart(today())),
  );
}

// ---------- The three numbers ----------

function balanceCard(accounts, total, cash) {
  const newest = accounts
    .map((a) => a.at)
    .sort()
    .at(-1);
  const day = dayName(dayOf(newest));
  return h(
    'section',
    { class: 'hero' },
    h('p', { class: 'lead' }, 'You have'),
    big(formatMoney(total)),
    soft(
      `In ${accounts.length === 1 ? 'one account' : `${accounts.length} accounts`}${cash?.counted ? ' and cash' : ''}, ${day === 'Today' ? 'today' : day === 'Yesterday' ? 'yesterday' : day} at ${time(newest)}`,
    ),
  );
}

const lastDay = (month) => `${daysInMonth(month)} ${formatDay(month, { month: 'long' })}`;
const until = (month, x) => (x.daysLeft ? `By ${lastDay(month)}, at this speed` : 'Today is the last day');
const forecasts = (x) => x.running && x.days >= FORECAST_FROM;

// Where the month ends, when there is no balance to show.
function resultCard(x, month, showLeft) {
  const name = formatDay(month, { month: 'long' });
  const card = (lead, value, ...rest) =>
    h('section', { class: 'hero' }, h('p', { class: 'lead' }, lead), big(formatMoney(value)), ...rest);
  if (x.planned === null)
    return card(
      `Spent in ${name}`,
      x.spent,
      x.running &&
        h(
          'button',
          { type: 'button', class: 'link', onclick: () => app.go('budget') },
          'Set a monthly amount',
        ),
    );
  if (!x.running)
    return card(
      x.left < 0 ? 'Ended over plan by' : 'Left over',
      Math.abs(x.left),
      soft(`Spent ${formatMoney(x.planSpent)} of ${formatMoney(x.planned)}`),
    );
  const daily = dailyLimit(x);
  const advice =
    daily !== null &&
    h(
      'p',
      { class: 'advice' },
      daily > 0
        ? ['Spend up to ', amount(daily), ' a day to end on plan.']
        : 'Nothing is left to spend this month.',
    );
  if (!forecasts(x))
    return card(
      x.toSpend < 0 ? 'Over plan by' : 'Left to spend',
      Math.abs(x.toSpend),
      x.bills > 0 && soft(`After ${formatMoney(x.bills)} for bills still to pay`),
      advice,
    );
  return card(
    x.left < 0 ? 'Ends over plan by' : 'Left over',
    Math.abs(x.left),
    h('button', { type: 'button', class: 'link', onclick: showLeft }, until(month, x)),
    advice,
  );
}

function figures(x, month, balance, showLeft) {
  const slower = x.planSpeed === null ? null : Math.round((x.planSpeed - x.speed) / 1000) * 1000;
  const speed = h(
    'section',
    { class: 'fact' },
    h('h2', {}, 'Speed'),
    h('b', { class: 'number' }, near(x.speed)),
    h(
      'small',
      {},
      slower === null
        ? 'a day, without fixed costs'
        : slower === 0
          ? 'a day, right on plan'
          : `a day, ${formatMoney(Math.abs(slower))} ${slower > 0 ? 'under' : 'over'} plan`,
    ),
    slower !== null && speedBar(x),
  );
  const fact = (name, value, text, onclick) =>
    h(
      onclick ? 'button' : 'section',
      { class: 'fact', ...(onclick && { type: 'button', onclick }) },
      h('h2', {}, name),
      h('b', { class: 'number' }, formatMoney(value)),
      h('small', {}, text),
    );
  const other =
    x.planned === null
      ? balance && fact('Spent', x.spent, `in ${formatDay(month, { month: 'long' })}`)
      : !x.running
        ? fact('Spent', x.spent, `in ${daysInMonth(month)} days`)
        : balance && forecasts(x)
          ? fact(
              x.left < 0 ? 'Over plan' : 'Left over',
              Math.abs(x.left),
              until(month, x).replace(/^By/, 'by'),
              showLeft,
            )
          : balance || forecasts(x)
            ? fact(
                x.toSpend < 0 ? 'Over plan' : 'Left to spend',
                Math.abs(x.toSpend),
                x.bills > 0
                  ? `after ${formatMoney(x.bills)} for bills still to pay`
                  : 'until the end of the month',
              )
            : fact('Spent', x.spent, `in ${x.days} ${x.days === 1 ? 'day' : 'days'}`);
  return h('div', { class: 'facts' }, speed, other);
}

// How fast, with a line where the plan is.
function speedBar(x) {
  const most = Math.max(x.speed, x.planSpeed, 1) * 1.35;
  const fill = h('i');
  const mark = h('s');
  fill.style.width = `${(x.speed / most) * 100}%`;
  mark.style.left = `${(x.planSpeed / most) * 100}%`;
  return h(
    'span',
    { class: 'speed', role: 'img', 'aria-label': `The plan is ${near(x.planSpeed)} a day` },
    fill,
    mark,
  );
}

// ---------- What changed ----------

function categories(parts, month, all) {
  const known = parts.some((p) => p.changes.known);
  const { running, days } = parts[0].x;
  const short = formatDay(month, { month: 'short' });
  const moved = parts.filter((p) => p.changes.known).flatMap((p) => p.changes.moved);
  const most = Math.max(...moved.map((c) => Math.abs(c.change)), 1);
  return [
    h(
      'div',
      { class: 'between heading' },
      h('h2', {}, known ? 'What changed' : 'Where it went'),
      h(
        'span',
        { class: 'soft' },
        `${running ? (days === 1 ? `1 ${short}` : `1–${days} ${short}`) : short}${known ? ', against usual' : ''}`,
      ),
    ),
    !known && soft('Changes show here after one full month of records.'),
    ...parts.map((p) => group(p, { month, all, most })),
  ];
}

function group({ scope, x, changes }, { all, most }) {
  const { kind } = scope.objective;
  const why = !all && changes.known;
  const row = (c) => categoryRow(c, { kind, why, most, known: changes.known });
  const nothing = !changes.moved.length && !changes.same.length;
  return h(
    'section',
    { class: 'group' },
    all &&
      h('div', { class: 'between' }, h('h3', {}, h('i', { class: `dot ${kind}` }), scope.name), ending(x)),
    nothing && soft('Nothing logged here yet.'),
    changes.moved.length > 0 && h('ul', { class: 'list' }, changes.moved.map(row)),
    changes.same.length > 0 && !changes.moved.length && soft('Nothing much changed.'),
    changes.same.length > 0 &&
      h(
        'details',
        {},
        h('summary', {}, `${changes.same.length} about the same`),
        h('ul', { class: 'list' }, changes.same.map(row)),
      ),
  );
}

// How one objective ends the month.
function ending(x) {
  if (x.planned === null) return h('span', { class: 'soft number' }, `Spent ${formatMoney(x.spent)}`);
  const value = x.running && !forecasts(x) ? x.toSpend : x.left;
  if (value < 0)
    return h('b', { class: 'pill number' }, `${forecasts(x) ? 'Ends ' : ''}${formatMoney(-value)} over`);
  return h('span', { class: 'soft number' }, `${forecasts(x) ? 'Ends with ' : ''}${formatMoney(value)} left`);
}

function categoryRow(c, { kind, why, most, known }) {
  const change =
    known && shortMoney(c.change) === '0k'
      ? '0'
      : known
        ? `${c.change > 0 ? '+' : '−'}${shortMoney(c.change)}`
        : '';
  const bar = h('i', { class: c.change > 0 ? 'more' : 'less' });
  bar.style.width = `${c.change ? Math.max(3, (Math.min(Math.abs(c.change), most) / most) * 50) : 0}%`;
  return h(
    'li',
    { class: `change ${kind}` },
    labelTile(c.id, kind),
    h(
      'span',
      { class: 'grow' },
      h('b', {}, labelName(c.id)),
      known && h('small', {}, why ? whyChanged(c) : formatMoney(c.now.amount)),
    ),
    known && h('span', { class: 'sway', 'aria-hidden': 'true' }, bar),
    h('b', { class: 'number' }, known ? change : formatMoney(c.now.amount)),
  );
}
