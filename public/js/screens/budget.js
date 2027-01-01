// The Budget screen: objectives, their wallets, and the labels inside.
import { app, labelName, scope, state, totalSaved } from '../data/state.js';
import { addMonths, daysBetween, formatDay, monthStart, today } from '../shared/dates.js';
import { formatMoney } from '../shared/money.js';
import { inWallet, labelHas, monthOf, spentOf, stateOf, targetPlan } from '../shared/plan.js';
import { byLabel, limitState, sum } from '../shared/report.js';
import { labelSheet, makeMain, walletSheet } from '../sheets/budget.js';
import { spendingSheet } from '../sheets/spending.js';
import { pictureOf } from '../ui/icons.js';
import { labelTile, objectiveTabs } from '../ui/inputs.js';
import { big, busy, h, icon, meter, ruled, section, tile } from '../ui/ui.js';
import { budgetCard, openPlan, planView } from './month-plan.js';
import { beginSetup } from './setup-draft.js';

export const plainMoney = (n) => formatMoney(n).slice(0, -1);

const openWallet = (id) => {
  state.wallet = id;
  app.render();
  window.scrollTo(0, 0);
};

export function budgetView() {
  if (state.plan) return planView();
  const wallet = state.wallets.find((w) => w.id === state.wallet);
  if (wallet) return walletView(wallet);
  const s = scope();
  const { objective } = s;
  const m = monthOf(s, state.thisMonth);
  const days = daysBetween(today(), addMonths(today(), 1)) - 1;
  const spend = s.wallets.filter((w) => w.kind === 'spend');
  const save = s.wallets.filter((w) => w.kind === 'save');
  const unset = !s.wallets.some((w) => w.monthly_amount !== null);
  return [
    h('h1', {}, 'Budget'),
    objectiveTabs({ add: (kind) => beginSetup('objective', kind) }),
    budgetCard(),
    h(
      'section',
      { class: 'hero' },
      h(
        'p',
        { class: 'lead' },
        m.left === null
          ? `Spent in ${monthName()}`
          : m.left < 0
            ? `Over budget in ${monthName()}`
            : `Left to spend in ${monthName()}`,
      ),
      big(formatMoney(m.left === null ? m.spent : Math.abs(m.left))),
      m.planned !== null &&
        meter(
          m.spent,
          m.planned,
          `${objective.kind} ${m.left < 0 ? 'over' : ''}`,
          `Spent ${formatMoney(m.spent)} of ${formatMoney(m.planned)}`,
        ),
      m.planned !== null &&
        h(
          'p',
          { class: 'soft' },
          `Spent ${formatMoney(m.spent)} of ${formatMoney(m.planned)}. ${days === 0 ? 'Last day.' : `${days} ${days === 1 ? 'day' : 'days'} to go.`}`,
        ),
      h(
        'p',
        {},
        'Weekly goal: ',
        h(
          'b',
          { class: 'number' },
          objective.weekly_goal === null ? 'not set' : formatMoney(objective.weekly_goal),
        ),
      ),
    ),
    m.unassigned < 0 &&
      h(
        'p',
        { class: 'notice' },
        `Your wallets add up to ${formatMoney(-m.unassigned)} more than your monthly amount.`,
      ),
    m.unassigned > 0 &&
      !unset &&
      h('p', { class: 'soft' }, `${formatMoney(m.unassigned)} is not in a wallet yet.`),
    objective.id &&
      h(
        'button',
        {
          type: 'button',
          class: 'link',
          onclick: (e) => busy(e.currentTarget, () => openPlan(monthStart(today()), objective.id)),
        },
        objective.monthly_amount === null ? 'Set a monthly amount' : `Change ${monthName()}’s budget`,
      ),
    !s.main &&
      h(
        'button',
        { type: 'button', class: 'link', onclick: (e) => busy(e.currentTarget, () => makeMain(objective)) },
        `Make ${s.name} the main one`,
      ),
    unset &&
      h(
        'section',
        { class: 'prompt' },
        h('h2', {}, 'Set up your wallets'),
        h('p', {}, 'Split your month in a few steps. Your spending and labels stay as they are.'),
        h(
          'button',
          { type: 'button', class: 'main wide', onclick: () => beginSetup('objective', objective.kind) },
          h('span', {}, 'Set up wallets'),
          icon('arrow'),
        ),
      ),
    spend.length > 0 && [
      section('Spending wallets', 'Left'),
      h(
        'ul',
        { class: 'list' },
        spend.map((w) => walletRow(s, w)),
      ),
    ],
    save.length > 0 && [
      section('Set aside', 'This month'),
      h(
        'ul',
        { class: 'list' },
        save.map((w) => walletRow(s, w)),
      ),
    ],
    s.loose.length > 0 && [
      section('Labels in no wallet', 'Spent'),
      h(
        'ul',
        { class: 'list' },
        s.loose.map((l) => labelRow(s, l)),
      ),
    ],
    h(
      'div',
      { class: 'row' },
      objective.id &&
        h('button', { type: 'button', class: 'grow', onclick: () => walletSheet() }, 'Add a wallet'),
      h('button', { type: 'button', class: 'grow', onclick: () => labelSheet() }, 'Add a label'),
    ),
  ];
}

export const monthName = (day = monthStart(today())) => formatDay(day, { month: 'long' });

function walletRow(s, w) {
  const used = sum(inWallet(s, w, state.thisMonth));
  const amount = w.monthly_amount;
  const base = { lead: tile(pictureOf(w.name)), name: w.name, onclick: () => openWallet(w.id) };
  if (w.kind === 'save') {
    const right =
      amount === null ? formatMoney(used) : used >= amount ? 'Done' : `${formatMoney(amount - used)} to go`;
    return ruled({
      ...base,
      right,
      sub: amount === null ? 'No amount set' : `${plainMoney(used)} of ${plainMoney(amount)}`,
      bar: amount !== null && [used, amount],
    });
  }
  const over = limitState(used, amount) === 'over';
  return ruled({
    ...base,
    state: over ? 'over' : '',
    right:
      amount === null
        ? formatMoney(used)
        : over
          ? `Over by ${formatMoney(used - amount)}`
          : formatMoney(amount - used),
    sub: amount === null ? 'Spent, no amount set' : `${plainMoney(used)} of ${plainMoney(amount)}`,
    bar: amount !== null && [used, amount],
  });
}

function labelRow(s, l) {
  const limit = { limit: l.monthly_limit, has: labelHas(s, l), paid: l.fixed };
  const used = spentOf(limit, state.thisMonth);
  const over = stateOf(limit, used) === 'over';
  const saving = state.wallets.find((w) => w.id === l.wallet_id)?.kind === 'save';
  const note = l.fixed ? 'Fixed cost, outside the weekly goal' : '';
  const lead = labelTile(l.id);
  if (l.monthly_limit === null)
    return ruled({
      lead,
      name: l.name,
      sub: note || (saving ? 'Set aside this month' : 'Spent, no limit'),
      right: formatMoney(used),
      onclick: () => labelSheet(l),
    });
  return ruled({
    lead,
    name: l.name,
    state: over && !saving ? 'over' : '',
    bar: [used, l.monthly_limit],
    onclick: () => labelSheet(l),
    sub: `${l.fixed ? 'Fixed cost, ' : ''}${plainMoney(used)} of ${plainMoney(l.monthly_limit)}`,
    right: saving
      ? used >= l.monthly_limit
        ? 'Done'
        : `${formatMoney(l.monthly_limit - used)} to go`
      : over
        ? `Over by ${formatMoney(used - l.monthly_limit)}`
        : l.fixed && used >= l.monthly_limit
          ? 'Paid'
          : formatMoney(l.monthly_limit - used),
  });
}

function walletView(w) {
  const s = scope(w.objective_id);
  const used = sum(inWallet(s, w, state.thisMonth));
  const labels = s.labelsIn(w);
  const targets = labels.filter((l) => l.target_amount);
  const save = w.kind === 'save';
  const left = w.monthly_amount === null ? null : w.monthly_amount - used;
  return [
    h(
      'button',
      { type: 'button', class: 'back', onclick: () => openWallet(null) },
      icon('back'),
      `${s.name} budget`,
    ),
    h('h1', {}, w.name),
    save && targets.length
      ? targets.map((l) => targetBlock(l, w))
      : [
          h(
            'section',
            { class: 'hero' },
            h(
              'p',
              { class: 'lead' },
              save
                ? `Set aside in ${monthName()}`
                : left === null
                  ? `Spent in ${monthName()}`
                  : left < 0
                    ? 'Over the limit by'
                    : 'Left to spend',
            ),
            big(formatMoney(save || left === null ? used : Math.abs(left))),
            w.monthly_amount !== null &&
              h(
                'p',
                { class: 'soft' },
                save
                  ? `of ${formatMoney(w.monthly_amount)} this month`
                  : `Spent ${formatMoney(used)} of ${formatMoney(w.monthly_amount)}`,
              ),
          ),
        ],
    section(save ? 'This month' : 'Labels', save ? 'Set aside' : 'Left'),
    save &&
      w.monthly_amount !== null &&
      targets.length > 0 &&
      h(
        'ul',
        { class: 'list' },
        ruled({
          name: 'All of this wallet',
          sub: `${plainMoney(used)} of ${plainMoney(w.monthly_amount)}`,
          right: used >= w.monthly_amount ? 'Done' : `${formatMoney(left)} to go`,
          bar: [used, w.monthly_amount],
        }),
      ),
    labels.length
      ? h(
          'ul',
          { class: 'list' },
          labels.map((l) => labelRow(s, l)),
          forOthers(s, w),
        )
      : h('p', { class: 'empty' }, 'No labels in this wallet yet.'),
    save &&
      h('p', { class: 'soft' }, 'Money you set aside doesn’t count as spending or use up your weekly goal.'),
    save &&
      labels.length > 0 &&
      h(
        'button',
        {
          type: 'button',
          class: 'main wide',
          onclick: () => spendingSheet(undefined, (targets[0] ?? labels[0]).id),
        },
        h('span', {}, 'Add money set aside'),
        icon('arrow'),
      ),
    h(
      'div',
      { class: 'row' },
      h('button', { type: 'button', class: 'grow', onclick: () => labelSheet(null, w.id) }, 'Add a label'),
      h('button', { type: 'button', class: 'grow', onclick: () => walletSheet(w) }, 'Edit wallet'),
    ),
  ];
}

// One block for each month of saving, as long as they stay wide enough to see.
export function blocks(count, filled) {
  return h(
    'div',
    { class: 'blocks', 'aria-hidden': 'true' },
    Array.from({ length: count }, (_, i) => h('i', { class: i < filled ? 'on' : null })),
  );
}

function targetBlock(l, w) {
  const saved = totalSaved(l);
  const rate = l.monthly_limit ?? w.monthly_amount ?? 0;
  const plan = targetPlan({ target: l.target_amount, saved, rate, today: today() });
  return h(
    'section',
    { class: 'hero target' },
    h('p', { class: 'lead' }, l.name),
    big(formatMoney(saved)),
    h('p', { class: 'soft' }, `of a ${formatMoney(l.target_amount)} target`),
    plan.blocks && plan.blocks <= 24
      ? blocks(plan.blocks, Math.floor((saved / l.target_amount) * plan.blocks))
      : h('div', { class: 'thick' }, ruledBar(saved, l.target_amount, l.name)),
    h(
      'p',
      {},
      plan.left === 0
        ? 'You have reached this target.'
        : plan.by
          ? `At ${formatMoney(rate)} a month, you get there in ${formatDay(plan.by, { month: 'long', year: 'numeric' })}.`
          : 'Give this wallet a monthly amount to see when you get there.',
    ),
  );
}

const ruledBar = (value, max, name) =>
  ruled({ name: 'Saved', right: `${Math.floor((value / max) * 100)}%`, bar: [value, max], sub: name });

// What was paid for other people is in Giving, next to its own labels.
function forOthers(s, w) {
  const rows = w === s.giving ? state.thisMonth.filter(s.isGiven) : [];
  return (
    rows.length > 0 &&
    ruled({
      lead: tile('heart'),
      name: 'Paid for other people',
      right: formatMoney(sum(rows)),
      sub: byLabel(rows)
        .map(({ id }) => labelName(id))
        .join(', '),
    })
  );
}

// Planned against actual for each wallet, for the report.
export function walletReport(s, title = 'Wallets') {
  const rows = [...s.wallets.map((w) => walletRow(s, w))];
  return rows.length > 0 && [section(`${title} in ${monthName()}`, 'Left'), h('ul', { class: 'list' }, rows)];
}
