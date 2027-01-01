// The end of a month in the report: the planned and the actual share of each
// label, and the way to the next budget.
import { refresh, state } from '../data/state.js';
import { addDays, addMonths, formatDay, monthStart, today } from '../shared/dates.js';
import { formatMoney } from '../shared/money.js';
import { budgetAt, budgetDue, scopes } from '../shared/plan.js';
import { monthShares } from '../shared/shares.js';
import { pictureOf } from '../ui/icons.js';
import { busy, h, icon, tile } from '../ui/ui.js';
import { openPlan } from './month-plan.js';

const monthName = (day) => formatDay(day, { month: 'long' });

// On the last day of a month and after it. The share can't be judged earlier.
export function sharesView(list, month) {
  if (today() < addDays(addMonths(month, 1), -1)) return monthEnded(month);
  const rows = state.review.filter((r) => r.spent_on >= month && r.spent_on < addMonths(month, 1));
  const parts = list.map((s) => ({ s, x: monthShares(s, rows) })).filter((p) => p.x);
  const due = budgetDue(state, state.budgets, today());
  const next = addMonths(month, 1);
  return (
    parts.length > 0 && [
      h(
        'div',
        { class: 'between heading' },
        h('h2', {}, 'Planned and actual'),
        h('span', { class: 'soft' }, 'share of the month'),
      ),
      parts.map((p) => group(p)),
      due?.month === next &&
        h(
          'button',
          {
            type: 'button',
            class: 'main wide',
            onclick: (e) => busy(e.currentTarget, () => openPlan(next)),
          },
          h('span', {}, `Plan ${monthName(next)} from this`),
          icon('arrow'),
        ),
    ]
  );
}

// In the first week, the report of the month before is one tap away.
function monthEnded(month) {
  const last = addMonths(month, -1);
  return (
    month === monthStart(today()) &&
    Number(today().slice(8)) <= 7 &&
    scopes(budgetAt(state, state.budgets, last)).some((s) => monthShares(s, [])) &&
    h(
      'button',
      {
        type: 'button',
        class: 'wide',
        onclick: (e) =>
          busy(e.currentTarget, async () => {
            state.reviewMonth = last;
            await refresh();
            window.scrollTo(0, 0);
          }),
      },
      h('span', {}, `See how ${monthName(last)} ended`),
      icon('arrow'),
    )
  );
}

function group({ s, x }) {
  const { kind } = s.objective;
  const most = Math.max(1, ...[...x.off, ...x.same].map((l) => Math.max(l.plan, l.actual)));
  return h(
    'section',
    { class: 'group' },
    h(
      'div',
      { class: 'between' },
      h('h3', {}, h('i', { class: `dot ${kind}` }), s.name),
      h(
        x.rest < 0 ? 'b' : 'span',
        { class: `${x.rest < 0 ? 'pill' : 'soft'} number` },
        x.rest < 0
          ? `${formatMoney(-x.rest)} over, ${-x.restShare}%`
          : `${formatMoney(x.rest)} left, ${x.restShare}%`,
      ),
    ),
    h(
      'ul',
      { class: 'list' },
      x.off.map((l) => shareRow(l, kind, most)),
    ),
    x.same.length > 0 &&
      h(
        'details',
        {},
        h('summary', {}, `${x.same.length} as planned`),
        h(
          'ul',
          { class: 'list' },
          x.same.map((l) => shareRow(l, kind, most)),
        ),
      ),
  );
}

// The bar is the actual share, and the line on it is the planned one.
function shareRow(l, kind, most) {
  const over = !l.saving && l.off > 0;
  const fill = h('i');
  const mark = h('s');
  fill.style.width = `${(l.actual / most) * 100}%`;
  mark.style.left = `${(l.plan / most) * 99}%`;
  return h(
    'li',
    { class: 'ruled led' },
    tile(l.label || l.wallet ? pictureOf(l.label?.name, l.wallet?.name) : 'tag', kind),
    h(
      'span',
      { class: 'grow' },
      h(
        'span',
        { class: 'between' },
        h('b', {}, l.name),
        h('span', { class: `number figure ${over ? 'over' : ''}` }, `${l.actual}%`),
      ),
      h('small', {}, `Planned ${l.plan}%, ${formatMoney(Math.abs(l.by))} ${l.by > 0 ? 'more' : 'less'}`),
      h('span', { class: `speed ${kind}`, 'aria-hidden': 'true' }, fill, mark),
    ),
  );
}
