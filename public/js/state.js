// What the app knows, and the helpers every screen uses.
import * as db from './db.js';
import { addDays, addMonths, monthStart, today, weekStart } from './dates.js';
import { suggestLabel } from './labels.js';
import { formatMoney, parseAmount } from './money.js';
import { KINDS, scopeOf } from './plan.js';
import { busy, h } from './ui.js';

export const state = {};
export const reset = (user = null) => Object.assign(state, {
  user, tab: 'spending', objective: null, wallet: null, setup: null,
  objectives: [], wallets: [], labels: [], settings: {}, favourites: [], supplies: [], choices: [], totals: [],
  month: monthStart(today()), rows: [], thisMonth: [], thisWeek: [], filter: null,
  week: weekStart(today()), weekRows: [], pickedDay: null,
  report: 'month', reviewMonth: monthStart(today()), review: [], recent: [], cuts: [], quiet: [], idea: 0,
});
reset();

// Filled in by app.js, so that screens can call each other.
export const app = { render() {}, go() {} };

export const scope = (id = state.objective) => scopeOf(state, id);
export const labelOf = (id) => state.labels.find((l) => l.id === id);
export const labelName = (id) => labelOf(id)?.name ?? 'No label';
export const walletOf = (id) => state.wallets.find((w) => w.id === labelOf(id)?.wallet_id);
export const suggest = (text, inside = scope()) => suggestLabel(text, inside.labels, state.choices);
export const totalSaved = (label) => label.target_start + (state.totals.find((t) => t.label_id === label.id)?.total ?? 0);

// ---------- Loading ----------

export async function loadLists() {
  [state.objectives, state.wallets, state.labels, state.favourites, state.supplies, state.choices, state.totals, state.cuts, state.quiet] = await Promise.all([
    db.list('objectives', 'position'), db.list('wallets', 'position'), db.list('labels', 'position'),
    db.list('favourites', 'created_at'), db.list('supplies', 'name'), db.recentChoices(), db.targetTotals(),
    db.list('cuts', 'created_at'), db.list('quiet_days', 'day').then((rows) => rows.map((r) => r.day)),
  ]);
  if (!state.objectives.some((o) => o.id === state.objective)) state.objective = remembered() ?? state.objectives[0]?.id ?? null;
}

export async function loadSpending() {
  const now = monthStart(today());
  const week = weekStart(today());
  // This month and the 3 before it answer most screens. Older days are asked for.
  const since = addMonths(now, -3);
  const recent = db.spendingsBetween(since, addDays(addMonths(now, 1), -1));
  const range = async (from, to) => (from >= since ? (await recent).filter((r) => r.spent_on >= from && r.spent_on <= to) : db.spendingsBetween(from, to));
  const month = (from, before = 0) => range(addMonths(from, -before), addDays(addMonths(from, 1), -1));
  const [rows, thisMonth, weekRows, thisWeek, review, totals] = await Promise.all([
    month(state.month), month(now),
    range(addDays(state.week, -7), addDays(state.week, 6)), range(week, addDays(week, 6)),
    month(state.reviewMonth, 3), db.targetTotals(),
  ]);
  Object.assign(state, { rows, thisMonth, weekRows, thisWeek, review, totals, recent: await recent });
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
  Object.assign(state, { objective: id, filter: null, wallet: null });
  try { localStorage.setItem(KEY, id); } catch { /* private window */ }
  app.render();
}

// ---------- Shared inputs ----------

// Labels grouped by wallet, with the open objective first.
export function labelSelect(value, name = 'label') {
  const several = state.objectives.length > 1;
  const first = scope();
  const all = [first, ...state.objectives.filter((o) => o.id !== first.objective.id).map((o) => scope(o.id))];
  const option = (l) => h('option', { value: l.id }, l.name);
  const select = h('select', { name, 'aria-label': 'Label' }, h('option', { value: '' }, 'No label'), all.map((s) => [
    s.wallets.map((w) => { const inside = s.labelsIn(w); return inside.length > 0 && h('optgroup', { label: several ? `${s.name}: ${w.name}` : w.name }, inside.map(option)); }),
    s.loose.length > 0 && h('optgroup', { label: 'Not in a wallet' }, s.loose.map(option)),
  ]));
  select.value = value ?? '';
  return select;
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

// Tabs for the objectives a person has. With all, the others can be added.
export function objectiveTabs(add) {
  const own = Object.keys(KINDS).map((kind) => [kind, state.objectives.find((o) => o.kind === kind)]);
  return h('div', { class: 'objectives', role: 'group', 'aria-label': 'Objective' }, own.map(([kind, o]) => (o
    ? h('button', { type: 'button', 'aria-pressed': String(o.id === scope().objective.id), onclick: () => choose(o.id) }, KINDS[kind].name)
    : add && h('button', { type: 'button', 'aria-label': `Add ${KINDS[kind].name}`, onclick: () => add(kind) }, `+ ${KINDS[kind].name}`))));
}
