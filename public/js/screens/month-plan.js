// Setting the budget of a new month.
import * as db from '../data/db.js';
import { app, loadLists, saveBudget, scope, state } from '../data/state.js';
import { addDays, addMonths, formatDay, today } from '../shared/dates.js';
import { formatMoney, parseAmount } from '../shared/money.js';
import { budgetAt, budgetDue, budgetRow, inWallet, scopeOf } from '../shared/plan.js';
import { sum } from '../shared/report.js';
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
    amounts: Object.fromEntries(s.wallets.map((w) => [w.id, w.monthly_amount])),
  };
  app.render();
}

export function planView() {
  const { plan } = state;
  const s = scopeOf(budgetAt(state, state.budgets, plan.last), plan.objective);
  const next = monthName(plan.month);
  const last = formatDay(plan.last, { month: 'short' });
  const money = (n) => (n === null ? '' : n.toLocaleString('vi-VN'));
  const step = [10000, 50000, 100000, 500000, 1000000].findLast(
    (n) => n <= Math.max(10000, (plan.total ?? 0) / 100),
  );
  const added = (kind) =>
    s.wallets.filter((w) => !kind || w.kind === kind).reduce((n, w) => n + (plan.amounts[w.id] ?? 0), 0);
  const word = h('span', {});
  const rest = h('b', {});
  const sides = { spend: h('span', {}), save: h('span', {}) };
  const sums = () => {
    const left = (plan.total ?? 0) - added();
    word.textContent = left < 0 ? 'Too much by' : 'Not in a wallet';
    rest.textContent = formatMoney(Math.abs(left));
    rest.className = `number figure ${left < 0 ? 'over' : ''}`;
    for (const kind of ['spend', 'save']) sides[kind].textContent = formatMoney(added(kind));
  };
  const typed = (input, set) => {
    input.addEventListener('input', () => {
      set(input.value.trim() === '' ? null : (parseAmount(input.value) ?? 0));
      sums();
    });
    return input;
  };
  const total = typed(
    h('input', {
      class: 'large',
      value: money(plan.total),
      'aria-label': `To use in ${next}`,
      inputMode: 'numeric',
      autocomplete: 'off',
      required: true,
    }),
    (n) => {
      plan.total = n;
    },
  );
  total.addEventListener('blur', () => {
    total.value = money(plan.total);
  });
  const goal = typed(
    h('input', {
      value: money(plan.goal),
      placeholder: 'No goal',
      inputMode: 'numeric',
      autocomplete: 'off',
    }),
    (n) => {
      plan.goal = n || null;
    },
  );
  goal.addEventListener('blur', () => {
    goal.value = money(plan.goal);
  });
  const row = (w) => {
    const used = sum(inWallet(s, w, plan.rows));
    const over = w.kind === 'spend' && w.monthly_amount !== null && used > w.monthly_amount;
    const detail =
      w.kind === 'spend' ? `${plainMoney(used)} in ${last}` : `${plainMoney(used)} set aside in ${last}`;
    const input = typed(
      h('input', {
        value: money(plan.amounts[w.id]),
        placeholder: 'None',
        'aria-label': `${w.name}, in ${next}`,
        inputMode: 'numeric',
        autocomplete: 'off',
      }),
      (n) => {
        plan.amounts[w.id] = n;
      },
    );
    const show = () => {
      input.value = money(plan.amounts[w.id]);
      sums();
    };
    input.addEventListener('blur', show);
    const by = (n) => () => {
      plan.amounts[w.id] = Math.max(0, (plan.amounts[w.id] ?? 0) + n);
      show();
    };
    return h(
      'li',
      { class: 'planned' },
      tile(pictureOf(w.name)),
      h(
        'div',
        { class: 'grow' },
        h(
          'div',
          { class: 'between' },
          h('b', {}, w.name),
          h('small', {}, detail, over && h('span', { class: 'pill' }, 'Over')),
        ),
        h(
          'div',
          { class: 'stepper' },
          h(
            'button',
            { type: 'button', class: 'step', 'aria-label': `Less for ${w.name}`, onclick: by(-step) },
            '−',
          ),
          input,
          h(
            'button',
            { type: 'button', class: 'step', 'aria-label': `More for ${w.name}`, onclick: by(step) },
            '+',
          ),
        ),
      ),
    );
  };
  const group = (kind, title) => {
    const list = s.wallets.filter((w) => w.kind === kind);
    return (
      list.length > 0 && [
        h('div', { class: 'section' }, h('h2', {}, title), sides[kind]),
        h('ul', { class: 'list' }, list.map(row)),
      ]
    );
  };
  sums();
  const several = state.objectives.length > 1;
  return [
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
      `Filled in from ${monthName(plan.last)}. Change what you want, or keep it as it is.`,
    ),
    form(
      { class: 'plan' },
      async () => {
        if (!plan.total) throw new Error('Please enter an amount for the month, such as 20tr.');
        const left = plan.total - added();
        if (left < 0) throw new Error(`Take ${formatMoney(-left)} off your wallets first.`);
        const { month } = plan;
        await saveBudget(
          plan.objective,
          { monthly_amount: plan.total, weekly_goal: plan.goal, wallets: plan.amounts },
          month,
        );
        state.plan = null;
        const more = budgetDue(state, state.budgets, today());
        if (more?.month === month) await openPlan(month, more.objectives[0].id);
        else app.render();
        window.scrollTo(0, 0);
        toast(`${next}’s budget is set${several ? ` for ${s.name}` : ''}.`);
      },
      h('label', { class: 'hero' }, h('span', { class: 'lead' }, `To use in ${next}`), total),
      group('spend', 'To spend'),
      group('save', 'To set aside'),
      h('p', { class: 'between total', 'aria-live': 'polite' }, word, rest),
      field(
        'Weekly spending goal',
        goal,
        h('span', { class: 'hint' }, 'Without fixed costs and money you set aside.'),
      ),
      h(
        'button',
        { type: 'submit', class: 'main wide' },
        h('span', {}, `Use this for ${next}`),
        icon('arrow'),
      ),
    ),
  ];
}
