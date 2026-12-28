// What the app knows about the signed-in person, and how it is loaded.
import { addDays, addMonths, monthStart, today, weekStart } from '../shared/dates.js';
import { suggestLabel } from '../shared/labels.js';
import { budgetAt, budgetRow, scopeOf } from '../shared/plan.js';
import * as db from './db.js';

export const state = {};

export const reset = (user = null) =>
  Object.assign(state, {
    user,
    tab: 'out',
    objective: null,
    reportAll: true,
    period: 'month',
    reviewMonth: monthStart(today()),
    review: [],
    wallet: null,
    setup: null,
    objectives: [],
    wallets: [],
    labels: [],
    settings: {},
    favourites: [],
    supplies: [],
    choices: [],
    totals: [],
    month: monthStart(today()),
    rows: [],
    thisMonth: [],
    thisWeek: [],
    filter: null,
    movements: [],
    balances: [],
    recent: { rows: [], movements: [] },
    debts: [],
    cash: null,
    week: weekStart(today()),
    weekRows: [],
    pickedDay: null,
    budgets: [],
    plan: null,
  });

reset();

// Filled in by app.js, so that screens can call each other.
export const app = { render() {}, go() {} };

export const scope = (id = state.objective) => scopeOf(state, id);

export const labelOf = (id) => state.labels.find((l) => l.id === id);

export const labelName = (id) => labelOf(id)?.name ?? 'No label';

export const walletOf = (id) => state.wallets.find((w) => w.id === labelOf(id)?.wallet_id);

// The objective a spending belongs to, and its picture in that colour.
export const scopeWith = (row) =>
  state.objectives.map((o) => scope(o.id)).find((s) => s.all([row]).length) ?? scope();

export const suggest = (text, inside = scope()) => suggestLabel(text, inside.labels, state.choices);

export const totalSaved = (label) =>
  label.target_start + (state.totals.find((t) => t.label_id === label.id)?.total ?? 0);

// Objectives and wallets carry the amounts of this month.
export async function loadLists() {
  let objectives;
  let wallets;
  let labels;
  [
    objectives,
    wallets,
    labels,
    state.budgets,
    state.favourites,
    state.supplies,
    state.choices,
    state.totals,
  ] = await Promise.all([
    db.list('objectives', 'position'),
    db.list('wallets', 'position'),
    db.list('labels', 'position'),
    db.list('month_budgets', 'month'),
    db.list('favourites', 'created_at'),
    db.list('supplies', 'name'),
    db.recentChoices(),
    db.targetTotals(),
  ]);
  Object.assign(state, budgetAt({ objectives, wallets, labels }, state.budgets, monthStart(today())));
  if (!state.objectives.some((o) => o.id === state.objective))
    state.objective = remembered() ?? state.objectives[0]?.id ?? null;
}

// Changes the amounts of one month, and of the months after it that have none.
export async function saveBudget(objective_id, changes, month = monthStart(today())) {
  await db.upsert('month_budgets', [
    budgetRow(budgetAt(state, state.budgets, month), objective_id, month, changes),
  ]);
  await loadLists();
}

export async function loadSpending() {
  const now = monthStart(today());
  const week = weekStart(today());
  const month = (from) => db.spendingsBetween(from, addDays(addMonths(from, 1), -1));
  // What still needs the person is looked for in the last 30 days, as in Telegram.
  const from = addDays(today(), -29);
  const [
    rows,
    thisMonth,
    weekRows,
    thisWeek,
    totals,
    movements,
    balances,
    review,
    recentRows,
    recentMovements,
    debts,
    cash,
  ] = await Promise.all([
    month(state.month),
    state.month === now ? null : month(now),
    db.spendingsBetween(addDays(state.week, -7), addDays(state.week, 6)),
    state.week === week ? null : db.spendingsBetween(week, addDays(week, 6)),
    db.targetTotals(),
    db.movementsBetween(state.month, addDays(addMonths(state.month, 1), -1)),
    db.balances(),
    // The monthly report compares with the 3 months before.
    db.spendingsBetween(addMonths(state.reviewMonth, -3), addDays(addMonths(state.reviewMonth, 1), -1)),
    db.spendingsBetween(from, today()),
    db.movementsBetween(from, today()),
    db.debts(),
    db.lastCash(),
  ]);
  Object.assign(state, {
    rows,
    movements,
    balances,
    review,
    recent: { rows: recentRows, movements: recentMovements },
    debts,
    cash,
    thisMonth: thisMonth ?? rows,
    weekRows,
    totals,
    thisWeek: thisWeek ?? weekRows.filter((r) => r.spent_on >= week),
  });
}

export async function refresh() {
  await loadSpending();
  app.render();
}

// The chosen objective is kept on this device only.
const KEY = 'objective';

function remembered() {
  try {
    const id = localStorage.getItem(KEY);
    return state.objectives.some((o) => o.id === id) ? id : null;
  } catch {
    return null;
  }
}

export function choose(id) {
  Object.assign(state, { objective: id, reportAll: false, filter: null, wallet: null });
  try {
    localStorage.setItem(KEY, id);
  } catch {
    /* private window */
  }
  app.render();
}
