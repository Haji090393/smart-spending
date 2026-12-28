// The weekly report, for one objective or all of them.
import { app, choose, labelName, refresh, scope, scopeWith, state } from '../data/state.js';
import { addDays, formatDay, today } from '../shared/dates.js';
import { formatMoney } from '../shared/money.js';
import { combine, limitsOf, scopes } from '../shared/plan.js';
import { limitState, sum, weeklyReport } from '../shared/report.js';
import { labelTile, objectiveTabs } from '../ui/inputs.js';
import { big, busy, h, icon, meter, ruled, section } from '../ui/ui.js';
import { walletReport } from './budget.js';

export function reportView() {
  const every = scopes(state);
  const all = state.reportAll && every.length > 1;
  const one = scope();
  const s = all ? combine(every) : { ...one, limits: limitsOf(one), goal: one.objective.weekly_goal };
  const look = all ? '' : one.objective.kind;
  const kindOf = (id) => look || (id ? scopeWith({ label_id: id }).objective.kind : '');
  const nameOf = (id) => s.labels.find((l) => l.id === id)?.name ?? labelName(id);
  const r = weeklyReport({
    rows: s.spent(state.weekRows),
    monthRows: s.spent(state.thisMonth),
    labels: s.labels,
    limits: s.limits,
    fixed: s.fixed,
    goal: s.goal,
    week: state.week,
    today: today(),
  });
  const highest = Math.max(...r.days.map((d) => d.amount), 1);
  const picked = r.days.find((d) => d.day === state.pickedDay);
  const change = r.total - r.before;
  const aside = sum(s.setAside(state.weekRows).filter((x) => x.spent_on >= r.start && x.spent_on <= r.end));
  const given = sum(
    s.spent(state.weekRows).filter((x) => x.spent_on >= r.start && x.spent_on <= r.end && s.isGiven(x)),
  );
  const move = (n) =>
    busy(null, async () => {
      state.week = addDays(state.week, n);
      state.pickedDay = null;
      await refresh();
    });
  const over = limitState(r.total, r.goal) === 'over' ? 'over' : '';
  return [
    h('h1', {}, 'Weekly report'),
    every.length > 1 &&
      objectiveTabs({
        all: {
          on: all,
          pick: () => {
            state.reportAll = true;
            app.render();
          },
        },
      }),
    h(
      'div',
      { class: 'month' },
      h(
        'button',
        { type: 'button', class: 'icon', 'aria-label': 'Previous week', onclick: () => move(-7) },
        icon('back'),
      ),
      h(
        'h2',
        {},
        `${formatDay(r.start, { day: 'numeric', month: 'short' })} – ${formatDay(r.end, { day: 'numeric', month: 'short' })}`,
      ),
      h(
        'button',
        {
          type: 'button',
          class: 'icon',
          'aria-label': 'Next week',
          disabled: r.end >= today(),
          onclick: () => move(7),
        },
        icon('arrow'),
      ),
    ),
    h(
      'section',
      { class: 'hero' },
      h('p', { class: 'lead' }, 'Everyday spending'),
      big(formatMoney(r.total)),
      r.goal
        ? [
            meter(
              r.total,
              r.goal,
              `${look} ${over}`,
              `${Math.round((r.total / r.goal) * 100)}% of the weekly goal`,
            ),
            h(
              'p',
              {},
              over
                ? h('b', { class: 'figure over' }, `${formatMoney(r.total - r.goal)} over`)
                : `${formatMoney(r.goal - r.total)} left`,
              ` of your ${formatMoney(r.goal)} ${all ? 'goals together' : 'goal'}`,
            ),
          ]
        : !all &&
            h(
              'button',
              { type: 'button', class: 'link', onclick: () => app.go('budget') },
              'Set a weekly goal',
            ),
      r.hasBefore &&
        h(
          'p',
          { class: 'soft' },
          change === 0
            ? 'The same as'
            : `${formatMoney(Math.abs(change))} ${change > 0 ? 'more' : 'less'} than`,
          r.running ? ' the same days last week.' : ' the week before.',
        ),
    ),
    r.fixedTotal > 0 &&
      h('p', { class: 'soft' }, `Fixed costs of ${formatMoney(r.fixedTotal)} are not counted here.`),
    given > 0 &&
      h('p', { class: 'soft' }, `${formatMoney(given)} was for other people, and counts in Giving.`),
    aside > 0 && h('p', { class: 'soft' }, `You also set aside ${formatMoney(aside)}.`),
    r.count === 0 && h('p', { class: 'empty' }, 'No everyday spending logged in this week.'),
    all && [
      section('By objective'),
      h(
        'ul',
        { class: 'list' },
        every.map((o) => objectiveRow(o, r)),
      ),
    ],
    r.tips.length > 0 && [
      section('Tips for you'),
      h(
        'ul',
        { class: 'tips' },
        r.tips.map((t) => h('li', {}, t)),
      ),
    ],
    r.count > 0 && [
      section('By day'),
      h(
        'ul',
        { class: 'bars' },
        r.days.map(({ day, amount }) => {
          const bar = h('i');
          bar.style.height = `${amount ? Math.max(3, (amount / highest) * 100) : 0}%`;
          return h(
            'li',
            {},
            h(
              'button',
              {
                type: 'button',
                'aria-pressed': String(state.pickedDay === day),
                'aria-label': `${formatDay(day)}: ${formatMoney(amount)}`,
                title: formatMoney(amount),
                onclick: () => {
                  state.pickedDay = state.pickedDay === day ? null : day;
                  app.render();
                },
              },
              bar,
            ),
            formatDay(day, { weekday: 'short' }),
          );
        }),
      ),
      h(
        'p',
        { class: 'soft', 'aria-live': 'polite' },
        picked ? `${formatDay(picked.day)}: ${formatMoney(picked.amount)}` : 'Tap a day to see its amount.',
      ),
    ],
    r.count > 0 && [
      section('By label'),
      h(
        'ul',
        { class: 'list' },
        r.top.map(({ id, amount }) =>
          ruled({
            lead: labelTile(id, kindOf(id)),
            state: kindOf(id),
            name: nameOf(id),
            right: formatMoney(amount),
            sub: `${Math.round((amount / r.total) * 100)}% of the week`,
            bar: [amount, r.top[0].amount],
          }),
        ),
      ),
    ],
    all ? every.map((o) => walletReport(o, `${o.name} wallets`)) : walletReport(one),
  ];
}

// One objective's week in the report over all of them. A tap opens its own.
function objectiveRow(o, { start, end, total }) {
  const spent = sum(
    o
      .spent(state.weekRows)
      .filter((x) => x.spent_on >= start && x.spent_on <= end && !o.fixed.has(x.label_id)),
  );
  const goal = o.objective.weekly_goal;
  const over = limitState(spent, goal) === 'over';
  return ruled({
    lead: h('i', { class: `dot ${o.objective.kind}` }),
    name: o.name,
    right: formatMoney(spent),
    state: over ? 'over' : o.objective.kind,
    bar: goal === null ? [spent, total] : [spent, goal],
    sub:
      goal === null
        ? `${total ? Math.round((spent / total) * 100) : 0}% of the week, no goal set`
        : over
          ? `${formatMoney(spent - goal)} over the ${formatMoney(goal)} goal`
          : `${formatMoney(goal - spent)} left of the ${formatMoney(goal)} goal`,
    onclick: () => {
      choose(o.objective.id);
      window.scrollTo(0, 0);
    },
  });
}
