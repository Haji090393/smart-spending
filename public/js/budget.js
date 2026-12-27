// The Budget screen: objectives, their wallets, and the labels inside.
import * as db from './db.js';
import { addMonths, daysBetween, formatDay, monthStart, today } from './dates.js';
import { formatMoney } from './money.js';
import { safeToSpend } from './insight.js';
import { KINDS, inWallet, limitsOf, monthOf, paceOf, spentOf, targetPlan } from './plan.js';
import { limitState, sum } from './report.js';
import { beginSetup } from './setup.js';
import { amountInput, app, confirmDelete, loadLists, needAmount, objectiveTabs, optionalAmount, refresh, scope, state, totalSaved } from './state.js';
import { big, busy, closeSheet, field, form, h, icon, ruled, section, sheet, toast } from './ui.js';

const plainMoney = (n) => formatMoney(n).slice(0, -1);
const openWallet = (id) => { state.wallet = id; app.render(); window.scrollTo(0, 0); };

export function budgetView(addToLabel) {
  const wallet = state.wallets.find((w) => w.id === state.wallet);
  if (wallet) return walletView(wallet, addToLabel);
  const s = scope();
  const { objective } = s;
  const m = monthOf(s, state.thisMonth);
  const days = daysBetween(today(), addMonths(today(), 1)) - 1;
  const held = safeToSpend(s, state.recent, today())?.held;
  const spend = s.wallets.filter((w) => w.kind === 'spend');
  const save = s.wallets.filter((w) => w.kind === 'save');
  const unset = !s.wallets.some((w) => w.monthly_amount !== null);
  return [
    objectiveTabs((kind) => beginSetup('objective', kind)),
    h('p', { class: 'lead' }, m.left === null ? `Spent in ${monthName()}` : m.left < 0 ? `Over budget in ${monthName()}` : `Left to spend in ${monthName()}`),
    big(formatMoney(m.left === null ? m.spent : Math.abs(m.left)), 'h1'),
    m.planned !== null && h('p', { class: 'soft' }, `Spent ${formatMoney(m.spent)} of ${formatMoney(m.planned)}. ${days === 0 ? 'Last day.' : `${days} ${days === 1 ? 'day' : 'days'} to go.`}`),
    held > 0 && m.left > 0 && h('p', { class: 'soft' }, `${formatMoney(held)} of it is for fixed costs you haven’t paid yet.`),
    h('p', {}, 'Weekly goal: ', h('b', { class: 'number' }, objective.weekly_goal === null ? 'not set' : formatMoney(objective.weekly_goal))),
    m.unassigned < 0 && h('p', { class: 'notice' }, `Your wallets add up to ${formatMoney(-m.unassigned)} more than your monthly amount.`),
    m.unassigned > 0 && !unset && h('p', { class: 'soft' }, `${formatMoney(m.unassigned)} is not in a wallet yet.`),
    objective.id && h('button', { type: 'button', class: 'link', onclick: () => objectiveSheet(objective) }, objective.monthly_amount === null ? 'Set a monthly amount' : 'Change amounts'),
    unset && h('section', { class: 'prompt' }, h('h2', {}, 'Set up your wallets'), h('p', {}, 'Split your month in a few steps. Your spending and labels stay as they are.'),
      h('button', { type: 'button', class: 'main wide', onclick: () => beginSetup('objective', objective.kind) }, h('span', {}, 'Set up wallets'), icon('arrow'))),
    spend.length > 0 && [section('Spending wallets', 'Left'), h('ul', { class: 'list' }, spend.map((w) => walletRow(s, w)))],
    save.length > 0 && [section('Set aside', 'This month'), h('ul', { class: 'list' }, save.map((w) => walletRow(s, w)))],
    s.loose.length > 0 && [section('Labels in no wallet', 'Spent'), h('ul', { class: 'list' }, s.loose.map((l) => labelRow(s, l)))],
    h('div', { class: 'row' },
      objective.id && h('button', { type: 'button', class: 'grow', onclick: () => walletSheet() }, 'Add a wallet'),
      h('button', { type: 'button', class: 'grow', onclick: () => labelSheet() }, 'Add a label')),
  ];
}

const monthName = (day = monthStart(today())) => formatDay(day, { month: 'long' });

function walletRow(s, w, rows = state.thisMonth, now = true) {
  const used = sum(inWallet(s, w, rows));
  const amount = w.monthly_amount;
  const base = { name: w.name, onclick: () => openWallet(w.id) };
  if (w.kind === 'save') {
    const right = amount === null ? formatMoney(used) : used >= amount ? 'Done' : `${formatMoney(amount - used)} to go`;
    return ruled({ ...base, right, sub: amount === null ? 'No amount set' : `${plainMoney(used)} of ${plainMoney(amount)}`, bar: amount !== null && [used, amount] });
  }
  const over = limitState(used, amount) === 'over';
  const pace = amount !== null && now ? paceOf(limitsOf(s).find((l) => l.id === w.id), rows, today()) : null;
  return ruled({
    ...base, state: over ? 'over' : '',
    right: amount === null ? formatMoney(used) : over ? `Over by ${formatMoney(used - amount)}` : formatMoney(amount - used),
    sub: amount === null ? 'Spent, no amount set' : `${plainMoney(used)} of ${plainMoney(amount)}${pace?.state === 'fast' ? ', going too fast' : ''}`, bar: amount !== null && [used, amount, over ? null : pace?.mark],
  });
}

function labelRow(s, l) {
  const limit = { limit: l.monthly_limit, ids: new Set([l.id]), paid: l.fixed };
  const used = spentOf(limit, state.thisMonth);
  const over = limitState(used, l.monthly_limit) === 'over';
  const saving = state.wallets.find((w) => w.id === l.wallet_id)?.kind === 'save';
  const note = l.fixed ? 'Fixed cost, outside the weekly goal' : '';
  if (l.monthly_limit === null) return ruled({ name: l.name, sub: note || (saving ? 'Set aside this month' : 'Spent, no limit'), right: formatMoney(used), onclick: () => labelSheet(l) });
  return ruled({
    name: l.name, state: over && !saving ? 'over' : '', bar: [used, l.monthly_limit], onclick: () => labelSheet(l),
    sub: `${l.fixed ? 'Fixed cost, ' : ''}${plainMoney(used)} of ${plainMoney(l.monthly_limit)}`,
    right: saving ? (used >= l.monthly_limit ? 'Done' : `${formatMoney(l.monthly_limit - used)} to go`)
      : over ? `Over by ${formatMoney(used - l.monthly_limit)}` : l.fixed && used >= l.monthly_limit ? 'Paid' : formatMoney(l.monthly_limit - used),
  });
}

function walletView(w, addToLabel) {
  const s = scope(w.objective_id);
  const used = sum(inWallet(s, w, state.thisMonth));
  const labels = s.labelsIn(w);
  const targets = labels.filter((l) => l.target_amount);
  const save = w.kind === 'save';
  const left = w.monthly_amount === null ? null : w.monthly_amount - used;
  return [
    h('button', { type: 'button', class: 'back', onclick: () => openWallet(null) }, icon('back'), `${s.name} budget`),
    h('h1', {}, w.name),
    save && targets.length ? targets.map((l) => targetBlock(l, w)) : [
      h('p', { class: 'lead' }, save ? `Set aside in ${monthName()}` : left === null ? `Spent in ${monthName()}` : left < 0 ? 'Over the limit by' : 'Left to spend'),
      big(formatMoney(save || left === null ? used : Math.abs(left))),
      w.monthly_amount !== null && h('p', { class: 'soft' }, save ? `of ${formatMoney(w.monthly_amount)} this month` : `Spent ${formatMoney(used)} of ${formatMoney(w.monthly_amount)}`),
    ],
    section(save ? 'This month' : 'Labels', save ? 'Set aside' : 'Left'),
    save && w.monthly_amount !== null && targets.length > 0 && h('ul', { class: 'list' }, ruled({ name: 'All of this wallet', sub: `${plainMoney(used)} of ${plainMoney(w.monthly_amount)}`, right: used >= w.monthly_amount ? 'Done' : `${formatMoney(left)} to go`, bar: [used, w.monthly_amount] })),
    labels.length ? h('ul', { class: 'list' }, labels.map((l) => labelRow(s, l))) : h('p', { class: 'empty' }, 'No labels in this wallet yet.'),
    save && h('p', { class: 'soft' }, 'Money you set aside doesn’t count as spending or use up your weekly goal.'),
    save && labels.length > 0 && h('button', { type: 'button', class: 'main wide', onclick: () => addToLabel((targets[0] ?? labels[0]).id) }, h('span', {}, 'Add money set aside'), icon('arrow')),
    h('div', { class: 'row' },
      h('button', { type: 'button', class: 'grow', onclick: () => labelSheet(null, w.id) }, 'Add a label'),
      h('button', { type: 'button', class: 'grow', onclick: () => walletSheet(w) }, 'Edit wallet')),
  ];
}

// One block for each month of saving, as long as they stay wide enough to see.
export function blocks(count, filled) {
  return h('div', { class: 'blocks', 'aria-hidden': 'true' }, Array.from({ length: count }, (_, i) => h('i', { class: i < filled ? 'on' : null })));
}

function targetBlock(l, w) {
  const saved = totalSaved(l);
  const rate = l.monthly_limit ?? w.monthly_amount ?? 0;
  const plan = targetPlan({ target: l.target_amount, saved, rate, today: today() });
  return h('section', { class: 'target' },
    h('p', { class: 'lead' }, l.name), big(formatMoney(saved)), h('p', { class: 'soft' }, `of a ${formatMoney(l.target_amount)} target`),
    plan.blocks && plan.blocks <= 24 ? blocks(plan.blocks, Math.floor((saved / l.target_amount) * plan.blocks)) : h('div', { class: 'thick' }, ruledBar(saved, l.target_amount, l.name)),
    h('p', {}, plan.left === 0 ? 'You have reached this target.' : plan.by ? `At ${formatMoney(rate)} a month, you get there in ${formatDay(plan.by, { month: 'long', year: 'numeric' })}.` : 'Give this wallet a monthly amount to see when you get there.'));
}
const ruledBar = (value, max, name) => ruled({ name: 'Saved', right: `${Math.floor((value / max) * 100)}%`, bar: [value, max], sub: name });

// ---------- Editing ----------

function objectiveSheet(o) {
  const amount = amountInput(o.monthly_amount, { name: 'budget', placeholder: '20tr' });
  const goal = amountInput(o.weekly_goal, { name: 'goal', placeholder: '2tr' });
  sheet(`${KINDS[o.kind].name} amounts`, form({}, async (f) => {
    Object.assign(state.objectives.find((x) => x.id === o.id), await db.update('objectives', o.id, { monthly_amount: optionalAmount(f.budget.value), weekly_goal: optionalAmount(f.goal.value) }));
    closeSheet();
    app.render();
    toast('Saved.');
  },
  field('Monthly amount', amount.input, amount.hint),
  field('Weekly spending goal', goal.input, goal.hint),
  h('p', { class: 'hint' }, 'The goal leaves out fixed costs and money you set aside. Leave a box empty for no target.'),
  h('div', { class: 'actions' }, h('button', { type: 'submit', class: 'main' }, 'Save'))),
  o.id !== scope(null).objective.id && h('div', { class: 'field' }, h('p', { class: 'hint' }, 'Telegram messages and spending without a label go to your main objective.'),
    h('button', { type: 'button', onclick: (e) => busy(e.currentTarget, async () => {
      await db.update('objectives', o.id, { position: Math.min(...state.objectives.map((x) => x.position)) - 1 });
      await loadLists();
      closeSheet();
      app.render();
    }) }, `Make ${KINDS[o.kind].name} the main one`)));
}

function walletSheet(w) {
  const s = scope(w?.objective_id);
  const amount = amountInput(w?.monthly_amount, { name: 'limit', placeholder: 'No amount' });
  const kind = h('select', { name: 'kind' }, h('option', { value: 'spend' }, 'Money to spend'), h('option', { value: 'save' }, 'Money to set aside'));
  kind.value = w?.kind ?? 'spend';
  sheet(w ? 'Edit wallet' : 'Add a wallet', form({}, async (f) => {
    const values = { name: f.title.value.trim(), kind: kind.value, monthly_amount: optionalAmount(f.limit.value) };
    if (w) Object.assign(w, await db.update('wallets', w.id, values));
    else state.wallets.push(...await db.insert('wallets', [{ ...values, objective_id: s.objective.id, position: 1 + Math.max(0, ...s.wallets.map((x) => x.position)) }]));
    closeSheet();
    app.render();
    toast('Saved.');
  },
  field('Name', h('input', { name: 'title', required: true, maxLength: 40, pattern: '.*\\S.*', value: w?.name ?? '' })),
  field('Use', kind, h('span', { class: 'hint' }, 'Money you set aside, such as savings, never counts as spending.')),
  field('Monthly amount', amount.input, amount.hint),
  w && h('p', { class: 'hint' }, 'Deleting a wallet keeps its labels and spending.'),
  h('div', { class: 'actions' },
    w && h('button', { type: 'button', class: 'danger', onclick: (e) => confirmDelete(e.currentTarget, async () => { await db.remove('wallets', w.id); state.wallet = null; await loadLists(); closeSheet(); await refresh(); toast('Wallet deleted.'); }) }, 'Delete'),
    h('button', { type: 'submit', class: 'main' }, 'Save'))));
}

function labelSheet(label, walletId) {
  const several = state.objectives.length > 1;
  const limit = amountInput(label?.monthly_limit, { name: 'limit', placeholder: 'No limit' });
  const target = amountInput(label?.target_amount, { name: 'target', placeholder: 'No target' });
  const start = amountInput(label?.target_start, { name: 'start', placeholder: '0' });
  const wallet = h('select', { name: 'wallet' }, h('option', { value: '' }, 'No wallet'),
    state.objectives.map((o) => scope(o.id)).map((s) => s.wallets.map((w) => h('option', { value: w.id }, several ? `${s.name}: ${w.name}` : w.name))));
  wallet.value = label ? label.wallet_id ?? '' : walletId ?? scope().wallets[0]?.id ?? '';
  const saving = () => state.wallets.find((w) => w.id === wallet.value)?.kind === 'save';
  const fixed = h('label', { class: 'check' }, h('input', { type: 'checkbox', name: 'fixed', checked: label?.fixed ?? false }), 'Fixed cost, such as rent. It stays out of the weekly goal.');
  const targets = h('div', {}, field('Savings target', target.input, target.hint), field('Already saved before using the app', start.input, start.hint));
  const show = () => { fixed.hidden = saving(); targets.hidden = !saving(); };
  wallet.addEventListener('change', show);
  show();
  sheet(label ? 'Edit label' : 'Add a label', form({}, async (f) => {
    const values = {
      name: f.title.value.trim(), wallet_id: wallet.value || null, monthly_limit: optionalAmount(f.limit.value), fixed: !saving() && f.fixed.checked,
      target_amount: saving() && f.target.value.trim() ? needAmount(f.target.value, 'a target') : null, target_start: saving() ? optionalAmount(f.start.value) ?? 0 : 0,
    };
    if (label) Object.assign(label, await db.update('labels', label.id, values));
    else state.labels.push(...await db.insert('labels', [{ ...values, position: 1 + Math.max(0, ...state.labels.map((l) => l.position)) }]));
    closeSheet();
    await refresh();
    toast('Saved.');
  },
  field('Name', h('input', { name: 'title', required: true, maxLength: 40, pattern: '.*\\S.*', value: label?.name ?? '' })),
  field('Wallet', wallet),
  field('Monthly amount', limit.input, limit.hint),
  fixed, targets,
  label && h('p', { class: 'hint' }, 'Deleting a label keeps its spending, without a label.'),
  h('div', { class: 'actions' },
    label && h('button', { type: 'button', class: 'danger', onclick: (e) => confirmDelete(e.currentTarget, async () => { await db.remove('labels', label.id); await loadLists(); closeSheet(); await refresh(); toast('Label deleted.'); }) }, 'Delete'),
    h('button', { type: 'submit', class: 'main' }, 'Save'))));
}

// Planned against actual for each wallet, for the report.
export function walletReport(s, rows, month) {
  const now = month === monthStart(today());
  const marked = now && s.wallets.some((w) => w.kind === 'spend' && w.monthly_amount !== null);
  return s.wallets.length > 0 && [section(`Wallets in ${monthName(month)}`, 'Left'), h('ul', { class: 'list' }, s.wallets.map((w) => walletRow(s, w, rows, now))),
    marked && h('p', { class: 'soft' }, 'The line on each bar is where an even pace would be today.')];
}
