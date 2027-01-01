// Setting the budget of a new month.
import * as db from '../data/db.js';
import { app, loadLists, saveBudget, scope, state } from '../data/state.js';
import { addDays, addMonths, formatDay, today } from '../shared/dates.js';
import { formatMoney, parseAmount } from '../shared/money.js';
import {
  budgetAt,
  budgetDue,
  budgetLines,
  budgetRow,
  labelHas,
  scopeOf,
  walletAmount,
  weeklyGoal,
} from '../shared/plan.js';
import { sum } from '../shared/report.js';
import { KINDS } from '../shared/templates.js';
import { labelSheet } from '../sheets/budget.js';
import { pictureOf } from '../ui/icons.js';
import { busy, field, form, h, icon, tile, toast } from '../ui/ui.js';
import { monthName, plainMoney } from './budget.js';

// Shown from the last day of a month until the next one has a budget.
export function budgetCard() {
  const due = budgetDue(state, state.budgets, today());
  const next = monthName(due?.month ?? addMonths(today(), 1));
  if (!due) {
    // On the last day, an answer can still be changed before the month starts.
    const { objective } = scope();
    return (
      addDays(today(), 1) === addMonths(today(), 1) &&
      objective.monthly_amount !== null &&
      h(
        'button',
        {
          type: 'button',
          class: 'link',
          onclick: (e) => busy(e.currentTarget, () => openPlan(addMonths(today(), 1), objective.id)),
        },
        `Change ${next}’s budget`,
      )
    );
  }
  return h(
    'section',
    { class: 'notice due' },
    h(
      'div',
      {},
      h('b', {}, due.day === 0 ? `${next} starts tomorrow` : `${next} has no budget yet`),
      h(
        'p',
        { class: 'soft' },
        due.day === 0
          ? 'What is your budget?'
          : `${monthName(addMonths(due.month, -1))}’s budget goes on until you choose.`,
      ),
    ),
    h(
      'div',
      { class: 'row' },
      h(
        'button',
        {
          type: 'button',
          class: 'main grow',
          onclick: (e) => busy(e.currentTarget, () => openPlan(due.month)),
        },
        'Set budget',
      ),
      h(
        'button',
        { type: 'button', class: 'grow', onclick: (e) => busy(e.currentTarget, () => keepBudget(due)) },
        'Keep the same',
      ),
    ),
  );
}

async function keepBudget({ month, objectives }) {
  const data = budgetAt(state, state.budgets, month);
  await db.upsert(
    'month_budgets',
    objectives.map((o) => budgetRow(data, o.id, month)),
  );
  await loadLists();
  app.render();
  toast(`${monthName(month)} has the same budget as ${monthName(addMonths(month, -1))}.`);
}

// Starts from the amounts that would go on. With no objective named, the first
// one that is still open.
export async function openPlan(month, id) {
  const objective = id ?? budgetDue(state, state.budgets, today())?.objectives[0].id;
  if (!objective) return;
  const last = addMonths(month, -1);
  const rows = await db.spendingsBetween(last, addDays(month, -1));
  const s = scopeOf(budgetAt(state, state.budgets, month), objective);
  app.go('budget');
  state.plan = {
    month,
    objective,
    rows,
    last,
    total: s.objective.monthly_amount,
    goal: s.objective.weekly_goal,
    labels: Object.fromEntries(s.labels.map((l) => [l.id, l.monthly_limit ?? null])),
    // A wallet with more than its labels need keeps that amount.
    wallets: Object.fromEntries(
      s.wallets.map((w) => {
        const split = s.labelsIn(w).reduce((n, l) => n + (l.monthly_limit ?? 0), 0);
        return [w.id, (w.monthly_amount ?? 0) > split ? w.monthly_amount : null];
      }),
    ),
  };
  app.render();
}

export function planView() {
  const { plan } = state;
  const s = scopeOf(state, plan.objective);
  // A label that was added from here starts with the amount it was given.
  for (const l of s.labels) if (!(l.id in plan.labels)) plan.labels[l.id] = l.monthly_limit ?? null;
  const before = budgetLines(scopeOf(budgetAt(state, state.budgets, plan.last), plan.objective), plan.rows);
  const next = monthName(plan.month);
  const last = formatDay(plan.last, { month: 'short' });
  const several = state.objectives.length > 1;
  const isSet = state.budgets.some((b) => b.objective_id === plan.objective && b.month === plan.month);
  const due = budgetDue(state, state.budgets, today());
  const after = due?.month === plan.month && due.objectives.find((o) => o.id !== plan.objective);
  const money = (n) => (n === null ? '' : n.toLocaleString('vi-VN'));
  const split = (w) => s.labelsIn(w).map((l) => plan.labels[l.id] ?? null);
  const amount = (w) => walletAmount(plan.wallets[w.id] ?? null, split(w));
  const added = (kind) =>
    s.wallets.filter((w) => !kind || w.kind === kind).reduce((n, w) => n + (amount(w) ?? 0), 0);

  // What changes while an amount is typed.
  const shown = [];
  const sums = () => shown.forEach((show) => show());
  const live = (el, text) => {
    shown.push(() => {
      el.textContent = text();
    });
    return el;
  };
  const input = (get, set, props) => {
    const box = h('input', {
      value: money(get()),
      inputMode: 'text',
      autocomplete: 'off',
      enterKeyHint: 'next',
      ...props,
      oninput: () => {
        set(box.value.trim() === '' ? null : (parseAmount(box.value) ?? 0));
        sums();
      },
      // Shows how it was understood, so 45 is not mistaken for 45k.
      onblur: () => {
        box.value = money(get());
      },
    });
    shown.push(() => {
      if (document.activeElement !== box) box.value = money(get());
    });
    return box;
  };

  const left = () => (plan.total ?? 0) - added();
  const rest = h('b', {});
  shown.push(() => {
    rest.textContent = formatMoney(Math.abs(left()));
    rest.className = `number figure ${left() < 0 ? 'over' : ''}`;
  });

  const row = (picture, name, used, over, box) =>
    h(
      'li',
      { class: 'planned' },
      tile(picture, s.objective.kind),
      h(
        'label',
        { class: 'grow row' },
        h(
          'span',
          { class: 'grow' },
          h('b', {}, name),
          h('small', {}, `${plainMoney(used)} in ${last}`, over && h('span', { class: 'pill' }, 'Over')),
        ),
        box,
      ),
    );
  const over = (key) => before.some((l) => l.key === key && !l.saving && l.limit && l.used > l.limit);
  const labelRow = (l) =>
    row(
      pictureOf(l.name, state.wallets.find((w) => w.id === l.wallet_id)?.name),
      l.name,
      sum(plan.rows.filter(labelHas(s, l))),
      over(l.id),
      input(
        () => plan.labels[l.id] ?? null,
        (n) => {
          plan.labels[l.id] = n;
        },
        { placeholder: 'None', 'aria-label': `${l.name}, in ${next}` },
      ),
    );
  // What the wallet has on top of its labels. Labels take from it first.
  const restRow = (w) => {
    const labelled = () => split(w).reduce((n, x) => n + (x ?? 0), 0);
    return row(
      pictureOf(w.name),
      s.labelsIn(w).length ? 'Not split yet' : w.name,
      before.find((l) => l.key === w.id)?.used ?? 0,
      over(w.id),
      input(
        () => (plan.wallets[w.id] === null ? null : Math.max(0, plan.wallets[w.id] - labelled())),
        (n) => {
          plan.wallets[w.id] = n ? labelled() + n : null;
        },
        { placeholder: 'None', 'aria-label': `Not split in ${w.name}, in ${next}` },
      ),
    );
  };
  const wallet = (w) => [
    h(
      'div',
      { class: 'section' },
      h('h2', {}, w.name),
      live(h('span', {}), () => `${w.kind === 'save' ? 'Set aside ' : ''}${formatMoney(amount(w) ?? 0)}`),
    ),
    h(
      'ul',
      { class: 'list' },
      s.labelsIn(w).map(labelRow),
      (plan.wallets[w.id] !== null || !s.labelsIn(w).length) && restRow(w),
    ),
    h(
      'button',
      {
        type: 'button',
        class: 'link',
        'aria-label': `Add a label to ${w.name}`,
        onclick: () => labelSheet(null, w.id),
      },
      'Add a label',
    ),
  ];

  const goal = input(
    () => plan.goal,
    (n) => {
      plan.goal = n || null;
    },
    { placeholder: 'No goal' },
  );
  const fitting = () =>
    weeklyGoal(
      plan.total ?? 0,
      added('save'),
      s.labels.filter((l) => l.fixed).reduce((n, l) => n + (plan.labels[l.id] ?? 0), 0),
    );
  const fit = h('button', {
    type: 'button',
    class: 'link',
    onclick: () => {
      plan.goal = fitting();
      sums();
    },
  });
  shown.push(() => {
    fit.hidden = !fitting() || fitting() === plan.goal;
    fit.textContent = `Use ${formatMoney(fitting() ?? 0)}, which fits this budget`;
  });

  const view = [
    h(
      'button',
      {
        type: 'button',
        class: 'back',
        onclick: () => {
          state.plan = null;
          app.render();
        },
      },
      icon('back'),
      'Budget',
    ),
    h('h1', {}, `${next} budget${several ? `, ${s.name}` : ''}`),
    h(
      'p',
      { class: 'soft' },
      isSet
        ? 'Change what you want. Months before stay as they were.'
        : `Filled in from ${monthName(plan.last)}. Give each label an amount, such as 500k or 1tr5.`,
    ),
    form(
      { class: 'plan' },
      async () => {
        if (!plan.total) throw new Error('Please enter an amount for the month, such as 20tr.');
        if (left() < 0)
          throw new Error(`Take ${formatMoney(-left())} off your labels, or raise the month’s amount.`);
        const { month } = plan;
        await saveBudget(
          plan.objective,
          {
            monthly_amount: plan.total,
            weekly_goal: plan.goal,
            wallets: Object.fromEntries(s.wallets.map((w) => [w.id, amount(w)])),
            labels: plan.labels,
          },
          month,
        );
        state.plan = null;
        if (after) await openPlan(month, after.id);
        else app.render();
        window.scrollTo(0, 0);
        toast(`${next}’s budget is set${several ? ` for ${s.name}` : ''}.`);
      },
      h(
        'label',
        { class: 'hero' },
        h('span', { class: 'lead' }, `To use in ${next}`),
        input(
          () => plan.total,
          (n) => {
            plan.total = n;
          },
          { class: 'large', 'aria-label': `To use in ${next}`, required: true },
        ),
      ),
      s.wallets.map(wallet),
      field(
        'Weekly spending goal',
        goal,
        h('span', { class: 'hint' }, 'Without fixed costs and money you set aside.'),
      ),
      fit,
      h(
        'div',
        { class: 'settle' },
        h(
          'p',
          { class: 'between', 'aria-live': 'polite' },
          live(h('span', {}), () => (left() < 0 ? 'Too much by' : 'Left to give out')),
          rest,
        ),
        h(
          'button',
          { type: 'submit', class: 'main wide' },
          h('span', {}, after ? `Save, then ${KINDS[after.kind].name}` : `Use this for ${next}`),
          icon('arrow'),
        ),
      ),
    ),
  ];
  sums();
  return view;
}
