// Planned and actual share of a month's amount, for each line of the budget.
import { budgetLines } from './plan.js';

const LOGGED_DAYS = 10;

const planned = (scope) =>
  Boolean(scope.objective.monthly_amount) && scope.labels.some((l) => (l.monthly_limit ?? null) !== null);

// Whether a month says enough to plan the next one from it: its labels had
// amounts, and there were enough days with spending. Otherwise the amounts
// would follow what was forgotten.
export const canLearn = (scope, rows) =>
  planned(scope) && new Set(scope.all(rows).map((r) => r.spent_on)).size >= LOGGED_DAYS;

// The lines with the largest difference first. Shares are in percent of the
// whole amount, and rest is what was left, below zero when it was overspent.
// Null where labels had no amounts. rows cover the month.
export function monthShares(scope, rows) {
  if (!planned(scope)) return null;
  const total = scope.objective.monthly_amount;
  const percent = (n) => Math.round((n / total) * 100);
  const lines = budgetLines(scope, rows)
    .map((l) => ({ ...l, plan: percent(l.limit ?? 0), actual: percent(l.used) }))
    .map((l) => ({ ...l, off: l.actual - l.plan, by: l.used - (l.limit ?? 0) }))
    .sort((a, b) => Math.abs(b.by) - Math.abs(a.by));
  const rest = total - lines.reduce((n, l) => n + l.used, 0);
  return {
    total,
    off: lines.filter((l) => l.off),
    same: lines.filter((l) => !l.off),
    rest,
    restShare: percent(rest),
  };
}
