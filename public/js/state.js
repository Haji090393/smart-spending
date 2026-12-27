// What the app knows, and the helpers every screen uses.
import * as db from './db.js';
import { addDays, addMonths, monthStart, today, weekStart } from './dates.js';
import { suggestLabel } from './labels.js';
import { formatMoney, parseAmount } from './money.js';
import { pictureOf } from './icons.js';
import { KINDS, budgetAt, budgetRow, scopeOf } from './plan.js';
import { busy, field, h, tile } from './ui.js';

export const state = {};
export const reset = (user = null) => Object.assign(state, {
  user, tab: 'out', objective: null, reportAll: false, wallet: null, setup: null,
  objectives: [], wallets: [], labels: [], settings: {}, favourites: [], supplies: [], choices: [], totals: [],
  month: monthStart(today()), rows: [], thisMonth: [], thisWeek: [], filter: null, movements: [], balances: [],
  week: weekStart(today()), weekRows: [], pickedDay: null, budgets: [], plan: null,
});
reset();

// Filled in by app.js, so that screens can call each other.
export const app = { render() {}, go() {} };

export const scope = (id = state.objective) => scopeOf(state, id);
export const labelOf = (id) => state.labels.find((l) => l.id === id);
export const labelName = (id) => labelOf(id)?.name ?? 'No label';
export const walletOf = (id) => state.wallets.find((w) => w.id === labelOf(id)?.wallet_id);
// The objective a spending belongs to, and its picture in that colour.
export const scopeWith = (row) => state.objectives.map((o) => scope(o.id)).find((s) => s.all([row]).length) ?? scope();
export const labelTile = (label_id, look) => tile(pictureOf(labelOf(label_id)?.name, walletOf(label_id)?.name), look);
export const suggest = (text, inside = scope()) => suggestLabel(text, inside.labels, state.choices);
export const totalSaved = (label) => label.target_start + (state.totals.find((t) => t.label_id === label.id)?.total ?? 0);

// ---------- Loading ----------

// Objectives and wallets carry the amounts of this month.
export async function loadLists() {
  let objectives; let wallets; let labels;
  [objectives, wallets, labels, state.budgets, state.favourites, state.supplies, state.choices, state.totals] = await Promise.all([
    db.list('objectives', 'position'), db.list('wallets', 'position'), db.list('labels', 'position'), db.list('month_budgets', 'month'),
    db.list('favourites', 'created_at'), db.list('supplies', 'name'), db.recentChoices(), db.targetTotals(),
  ]);
  Object.assign(state, budgetAt({ objectives, wallets, labels }, state.budgets, monthStart(today())));
  if (!state.objectives.some((o) => o.id === state.objective)) state.objective = remembered() ?? state.objectives[0]?.id ?? null;
}

// Changes the amounts of one month, and of the months after it that have none.
export async function saveBudget(objective_id, changes, month = monthStart(today())) {
  await db.upsert('month_budgets', [budgetRow(budgetAt(state, state.budgets, month), objective_id, month, changes)]);
  await loadLists();
}

export async function loadSpending() {
  const now = monthStart(today());
  const week = weekStart(today());
  const month = (from) => db.spendingsBetween(from, addDays(addMonths(from, 1), -1));
  const [rows, thisMonth, weekRows, thisWeek, totals, movements, balances] = await Promise.all([
    month(state.month),
    state.month === now ? null : month(now),
    db.spendingsBetween(addDays(state.week, -7), addDays(state.week, 6)),
    state.week === week ? null : db.spendingsBetween(week, addDays(week, 6)),
    db.targetTotals(),
    db.movementsBetween(state.month, addDays(addMonths(state.month, 1), -1)),
    db.balances(),
  ]);
  Object.assign(state, { rows, movements, balances, thisMonth: thisMonth ?? rows, weekRows, totals, thisWeek: thisWeek ?? weekRows.filter((r) => r.spent_on >= week) });
}

export async function refresh() {
  await loadSpending();
  app.render();
}

// The chosen objective is kept on this device only.
const KEY = 'objective';
function remembered() {
  try { const id = localStorage.getItem(KEY); return state.objectives.some((o) => o.id === id) ? id : null; } catch { return null; }
}
export function choose(id) {
  Object.assign(state, { objective: id, reportAll: false, filter: null, wallet: null });
  try { localStorage.setItem(KEY, id); } catch { /* private window */ }
  app.render();
}

// ---------- Shared inputs ----------

// Labels grouped by wallet, with the open objective first. With an objective,
// only its own labels, and those in no wallet.
export function labelSelect(value, objective) {
  const select = h('select', { name: 'label', 'aria-label': 'Label' });
  fillLabels(select, value, objective);
  return select;
}
export function fillLabels(select, value, objective) {
  const several = !objective && state.objectives.length > 1;
  const first = scope(objective);
  const all = [first, ...(several ? state.objectives.filter((o) => o.id !== first.objective.id).map((o) => scope(o.id)) : [])];
  const option = (l) => h('option', { value: l.id }, l.name);
  const loose = state.labels.filter((l) => !l.wallet_id);
  select.replaceChildren(h('option', { value: '' }, 'No label'),
    ...all.flatMap((s) => s.wallets.filter((w) => s.labelsIn(w).length).map((w) => h('optgroup', { label: several ? `${s.name}: ${w.name}` : w.name }, s.labelsIn(w).map(option)))),
    ...(loose.length ? [h('optgroup', { label: 'Not in a wallet' }, loose.map(option))] : []));
  select.value = value ?? '';
  if (select.selectedIndex < 0) select.value = '';
}

// Which objective a spending is for. Left out while there is only one.
export function objectivePicker(id, onchange) {
  const select = h('select', { name: 'objective', onchange: () => onchange(select.value) },
    state.objectives.map((o) => scope(o.id)).map((s) => h('option', { value: s.objective.id }, s.name)));
  select.value = id;
  return state.objectives.length > 1 && field('Objective', select);
}

// Shows how the typed amount is understood, so 45 is not mistaken for 45k.
export function amountInput(value, props = {}) {
  const hint = h('span', { class: 'hint', 'aria-live': 'polite' });
  const input = h('input', { name: 'amount', autocomplete: 'off', placeholder: '45k or 45.000', value: value ? value.toLocaleString('vi-VN') : '', ...props });
  const show = () => { const n = parseAmount(input.value); hint.textContent = n ? formatMoney(n) : input.value && input.value.trim() !== '0' ? 'Type an amount, such as 45k or 45.000' : ''; };
  input.addEventListener('input', show);
  show();
  return { input, hint };
}

export function needAmount(text, what = 'an amount') {
  const amount = parseAmount(text);
  if (!amount) throw new Error(`Please enter ${what}, such as 45k or 45.000.`);
  if (amount > 1e11) throw new Error('That amount is too large. Please check it.');
  return amount;
}
export const optionalAmount = (text) => (text.trim() === '' ? null : text.trim() === '0' ? 0 : needAmount(text));

export function confirmDelete(button, task) {
  if (button.dataset.sure) return busy(button, task);
  button.dataset.sure = '1';
  button.textContent = 'Tap again to delete';
}

// Tabs for the objectives a person has. With add, the missing ones can be
// added. With all, they can also be seen together: { on, pick }.
export function objectiveTabs({ add, all } = {}) {
  const own = Object.keys(KINDS).map((kind) => [kind, state.objectives.find((o) => o.kind === kind)]);
  const tab = (on, name, kind, onclick) => h('button', { type: 'button', 'aria-pressed': String(on), onclick }, kind && h('i', { class: `dot ${kind}` }), name);
  return h('div', { class: 'chips wrap', role: 'group', 'aria-label': 'Objective' }, all && tab(all.on, 'All', null, all.pick), own.map(([kind, o]) => (o
    ? tab(!all?.on && o.id === scope().objective.id, KINDS[kind].name, kind, () => choose(o.id))
    : add && h('button', { type: 'button', 'aria-label': `Add ${KINDS[kind].name}`, onclick: () => add(kind) }, `+ ${KINDS[kind].name}`))));
}
