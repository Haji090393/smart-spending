// The sums over objectives, wallets and labels.
import { addDays, addMonths, monthStart } from './dates.js';
import { limitState, sum } from './report.js';
import { KINDS } from './templates.js';

export const byPosition = (a, b) => a.position - b.position;

// Everything that belongs to one objective. The first objective is the main
// one, and also takes spending and labels that are in no wallet.
export function scopeOf(data, id) {
  const objectives = [...data.objectives].sort(byPosition);
  const objective = objectives.find((o) => o.id === id) ??
    objectives[0] ?? { id: null, kind: 'personal', monthly_amount: null, weekly_goal: null };
  const main = !objectives.length || objective === objectives[0];
  const walletOf = new Map(data.wallets.map((w) => [w.id, w]));
  const labelOf = new Map(data.labels.map((l) => [l.id, l]));
  const home = (row) => walletOf.get(labelOf.get(row.label_id)?.wallet_id);
  const known = new Set(objectives.map((o) => o.id));
  const has = (row) => {
    const place = home(row)?.objective_id ?? (known.has(row.objective_id) ? row.objective_id : null);
    return place ? place === objective.id : main;
  };
  const saved = (row) => home(row)?.kind === 'save';
  const mine = data.wallets.filter((w) => w.objective_id === objective.id).sort(byPosition);
  // What was paid for someone else counts in the Giving wallet, if there is one.
  const giving = mine.find((w) => w.giving) ?? null;
  const wallet = (row) => (row.given && giving && !saved(row) && has(row) ? giving : home(row));
  const loose = main ? data.labels.filter((l) => !l.wallet_id) : [];
  const labels = [
    ...mine.flatMap((w) => data.labels.filter((l) => l.wallet_id === w.id).sort(byPosition)),
    ...loose,
  ];
  return {
    objective,
    main,
    wallets: mine,
    labels,
    loose,
    wallet,
    giving,
    isGiven: (row) => Boolean(giving) && wallet(row) === giving && home(row) !== giving,
    name: KINDS[objective.kind].name,
    labelsIn: (w) => labels.filter((l) => l.wallet_id === w.id),
    spent: (rows) => rows.filter((r) => has(r) && !saved(r)),
    setAside: (rows) => rows.filter((r) => has(r) && saved(r)),
    all: (rows) => rows.filter(has),
    fixed: new Set(labels.filter((l) => l.fixed).map((l) => l.id)),
  };
}

// Every objective, the main one first.
export const scopes = (data) =>
  data.objectives.length
    ? [...data.objectives].sort(byPosition).map((o) => scopeOf(data, o.id))
    : [scopeOf(data)];

// Every objective seen as one, for a report over all of them. The weekly goal
// is only given when each objective has one, or it would look too easy to meet.
export function combine(scopes) {
  const goals = scopes.map((s) => s.objective.weekly_goal);
  const names = scopes.flatMap((s) => s.labels.map((l) => l.name));
  return {
    spent: (rows) => scopes.flatMap((s) => s.spent(rows)),
    setAside: (rows) => scopes.flatMap((s) => s.setAside(rows)),
    isGiven: (row) => scopes.some((s) => s.isGiven(row)),
    fixed: new Set(scopes.flatMap((s) => [...s.fixed])),
    // Two objectives can both have a label such as Rent.
    labels: scopes.flatMap((s) =>
      s.labels.map((l) => ({
        ...l,
        name: names.filter((n) => n === l.name).length > 1 ? `${l.name} (${s.name})` : l.name,
      })),
    ),
    limits: scopes.flatMap((s) => limitsOf(s).map((l) => ({ ...l, name: `${s.name}: ${l.name}` }))),
    goal: goals.every((g) => g !== null) ? goals.reduce((a, b) => a + b, 0) : null,
  };
}

export const inWallet = (scope, wallet, rows) => rows.filter((r) => scope.wallet(r)?.id === wallet.id);

// What is left of a month: money set aside is taken off before spending.
export function monthOf(scope, rows) {
  const total = scope.objective.monthly_amount;
  const amounts = (kind) =>
    scope.wallets.filter((w) => w.kind === kind).reduce((s, w) => s + (w.monthly_amount ?? 0), 0);
  const planned = total === null ? null : Math.max(0, total - amounts('save'));
  const spent = sum(scope.spent(rows));
  return {
    planned,
    spent,
    left: planned === null ? null : planned - spent,
    unassigned: total === null ? null : total - amounts('save') - amounts('spend'),
    saved: sum(scope.setAside(rows)),
  };
}

// What a wallet gets when its labels have amounts of their own. set is an amount
// for the whole wallet, which stays until the labels need more.
export const walletAmount = (set, labels) =>
  set === null && labels.every((n) => n === null)
    ? null
    : Math.max(
        set ?? 0,
        labels.reduce((all, n) => all + (n ?? 0), 0),
      );

// A month's spending against its budget, in lines that add up to all of it:
// labels with an amount, what is left of each wallet for its other labels, and
// labels without any budget that were used. has tells whether a spending is in
// a line.
export function budgetLines(scope, rows) {
  const line = (values) => {
    const used = sum(rows.filter(values.has));
    return { limit: null, saving: false, paid: false, ...values, used };
  };
  const ofLabel = (l, w) =>
    line({
      key: l.id,
      label: l,
      wallet: w,
      name: l.name,
      limit: l.monthly_limit ?? null,
      saving: w?.kind === 'save',
      paid: l.fixed,
      has: w
        ? (r) => r.label_id === l.id && scope.wallet(r)?.id === w.id
        : (r) => r.label_id === l.id && !scope.wallet(r),
    });
  const inWallets = scope.wallets.flatMap((w) => {
    const all = scope.labelsIn(w).map((l) => ofLabel(l, w));
    const planned = all.filter((x) => x.limit !== null);
    const own = new Set(planned.map((x) => x.key));
    const rest = (w.monthly_amount ?? 0) - planned.reduce((n, x) => n + x.limit, 0);
    if (rest > 0)
      return [
        ...planned,
        line({
          key: w.id,
          wallet: w,
          name: planned.length ? `Other in ${w.name}` : w.name,
          limit: rest,
          saving: w.kind === 'save',
          has: (r) => scope.wallet(r)?.id === w.id && (!own.has(r.label_id) || scope.isGiven(r)),
        }),
      ];
    const given =
      w === scope.giving && line({ key: w.id, wallet: w, name: 'Paid for other people', has: scope.isGiven });
    return [...all, given].filter((x) => x && (x.limit !== null || x.used > 0));
  });
  const loose = [
    ...scope.loose.map((l) => ofLabel(l, null)),
    line({
      key: 'none',
      name: 'No label',
      has: (r) => !r.label_id && !scope.wallet(r) && scope.all([r]).length > 0,
    }),
  ].filter((x) => x.limit !== null || x.used > 0);
  return [...inWallets, ...loose];
}

// The limits to watch: spending wallets first, then labels. has tells whether a
// spending uses a limit. What was paid for someone else leaves its own label's.
export function limitsOf(scope) {
  return [
    ...scope.wallets
      .filter((w) => w.kind === 'spend' && w.monthly_amount !== null)
      .map((w) => ({
        name: `${w.name} wallet`,
        limit: w.monthly_amount,
        has: (r) => scope.wallet(r)?.id === w.id,
        fixed: scope.fixed,
      })),
    ...scope.labels
      .filter(
        (l) =>
          l.monthly_limit !== null &&
          l.monthly_limit !== undefined &&
          scope.wallets.find((w) => w.id === l.wallet_id)?.kind !== 'save',
      )
      .map((l) => ({
        name: l.name,
        limit: l.monthly_limit,
        has: labelHas(scope, l),
        fixed: scope.fixed,
        paid: l.fixed,
      })),
  ];
}

export const labelHas = (scope, label) => (r) => r.label_id === label.id && !scope.isGiven(r);

export const spentOf = (limit, rows) => sum(rows.filter(limit.has));

// A fixed cost is expected to reach its limit, so only going over counts.
export const stateOf = (limit, spent) => {
  const state = limitState(spent, limit.limit);
  return limit.paid && state === 'near' ? 'ok' : state;
};

// The objective a label's amount is planned in. A label in no wallet belongs to
// the main one.
export function homeOf(data) {
  const walletOf = new Map(data.wallets.map((w) => [w.id, w]));
  const main = [...data.objectives].sort(byPosition)[0]?.id;
  return (label) => walletOf.get(label.wallet_id)?.objective_id ?? main;
}

// The same plan with the amounts of one month: those of the newest month that
// was set up to then. budgets are the rows of month_budgets.
export function budgetAt(data, budgets, month) {
  const home = homeOf(data);
  const rows = new Map();
  for (const b of [...budgets].sort((x, y) => (x.month < y.month ? -1 : 1)))
    if (b.month <= month) rows.set(b.objective_id, b);
  return {
    ...data,
    objectives: data.objectives.map((o) => {
      const b = rows.get(o.id);
      return b ? { ...o, monthly_amount: b.monthly_amount, weekly_goal: b.weekly_goal } : o;
    }),
    wallets: data.wallets.map((w) => {
      const b = rows.get(w.objective_id);
      return b && w.id in b.wallets ? { ...w, monthly_amount: b.wallets[w.id] } : w;
    }),
    labels: data.labels.map((l) => {
      const amounts = rows.get(home(l))?.labels ?? {};
      return l.id in amounts ? { ...l, monthly_limit: amounts[l.id] } : l;
    }),
  };
}

// The row that keeps one objective's amounts for a month. data has the amounts
// to start from, and changes has the new ones.
export function budgetRow(data, objective_id, month, changes = {}) {
  const o = data.objectives.find((x) => x.id === objective_id);
  const home = homeOf(data);
  const labels = Object.fromEntries(
    data.labels.filter((l) => home(l) === objective_id).map((l) => [l.id, l.monthly_limit ?? null]),
  );
  const wallets = Object.fromEntries(
    data.wallets.filter((w) => w.objective_id === objective_id).map((w) => [w.id, w.monthly_amount]),
  );
  return {
    objective_id,
    month,
    monthly_amount: o?.monthly_amount ?? null,
    weekly_goal: o?.weekly_goal ?? null,
    ...changes,
    wallets: { ...wallets, ...changes.wallets },
    labels: { ...labels, ...changes.labels },
  };
}

// The month to set a budget for, and the objectives still without one. It is
// asked from the last day of the month before. Null when nothing is open.
export function budgetDue(data, budgets, today) {
  const next = addMonths(today, 1);
  const month = addDays(today, 1) === next ? next : monthStart(today);
  const open = budgetAt(data, budgets, month).objectives.filter(
    (o) => o.monthly_amount !== null && !budgets.some((b) => b.objective_id === o.id && b.month === month),
  );
  return open.length
    ? { month, objectives: open.sort(byPosition), day: month === next ? 0 : Number(today.slice(8)) }
    : null;
}

// A week's share of what is left after setting aside and fixed costs.
export function weeklyGoal(amount, setAside, fixed) {
  const goal = Math.floor(((amount - setAside - fixed) * 12) / 52 / 50000) * 50000;
  return goal > 0 ? goal : null;
}

// When a target is reached, if the same amount is added from next month on.
export function targetPlan({ target, saved, rate, today }) {
  const left = Math.max(0, target - saved);
  const months = left === 0 ? 0 : rate > 0 ? Math.ceil(left / rate) : null;
  return {
    left,
    months,
    by: months ? addMonths(today, months) : null,
    blocks: rate > 0 ? Math.ceil(target / rate) : null,
  };
}
