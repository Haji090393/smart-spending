// What the app knows about the signed-in person, and how it is loaded.
import { addDays, addMonths, iso, joinRanges, monthStart, today, weekStart } from '../shared/dates.js';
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
    line: null, // one line of the budget, in Money out
    allLines: false,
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

// Asks for several ranges of days in as few requests as possible, and gives
// back the rows of each range. day is the day of a row.
async function inRanges(load, day, ranges) {
  const parts = await Promise.all(
    joinRanges(ranges).map(async ([from, to]) => ({ from, to, rows: await load(from, to) })),
  );
  return ranges.map(([from, to]) =>
    parts
      .find((p) => p.from <= from && p.to >= to)
      .rows.filter((r) => {
        const d = day(r);
        return d >= from && d <= to;
      }),
  );
}

export async function loadSpending() {
  const now = today();
  const week = weekStart(now);
  const month = (from) => [from, addDays(addMonths(from, 1), -1)];
  // What still needs the person is looked for in the last 30 days, as in Telegram.
  const recently = [addDays(now, -29), now];
  const [spendings, movements, totals, balances, debts, cash] = await Promise.all([
    inRanges(db.spendingsBetween, (r) => r.spent_on, [
      month(state.month),
      month(monthStart(now)),
      [addDays(state.week, -7), addDays(state.week, 6)],
      [week, addDays(week, 6)],
      // The monthly report compares with the 3 months before.
      [addMonths(state.reviewMonth, -3), month(state.reviewMonth)[1]],
      recently,
    ]),
    inRanges(db.movementsBetween, (m) => iso(new Date(m.created_at)), [month(state.month), recently]),
    db.targetTotals(),
    db.balances(),
    db.debts(),
    db.cashNow(),
  ]);
  const [rows, thisMonth, weekRows, thisWeek, review, recentRows] = spendings;
  Object.assign(state, {
    rows,
    thisMonth,
    weekRows,
    thisWeek,
    review,
    movements: movements[0],
    recent: { rows: recentRows, movements: movements[1] },
    totals,
    balances,
    debts,
    cash,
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
  Object.assign(state, { objective: id, reportAll: false, filter: null, line: null, wallet: null });
  try {
    localStorage.setItem(KEY, id);
  } catch {
    /* private window */
  }
  app.render();
}
