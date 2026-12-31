// The sums of the monthly report: the speed of spending, what is left over at
// the end of the month, and what changed in each category.
import { addDays, addMonths, daysInMonth, monthStart } from './dates.js';
import { formatMoney } from './money.js';
import { monthOf } from './plan.js';
import { sum } from './report.js';

// The first days of a month say too little about the rest of it.
export const FORECAST_FROM = 7;

const between = (rows, from, to) => rows.filter((r) => r.spent_on >= from && r.spent_on <= to);
const wholeMonth = (rows, month) => between(rows, month, addDays(addMonths(month, 1), -1));

// One objective's month. rows must also cover the month before it. Without a
// monthly amount, only spent and speed are given.
export function monthInsight(scope, rows, month, today) {
  const running = month === monthStart(today);
  const length = daysInMonth(month);
  const days = running ? Number(today.slice(8)) : length;
  const current = wholeMonth(rows, month);
  const last = wholeMonth(rows, addMonths(month, -1));
  const { planned, spent } = monthOf(scope, current);
  const paidFor = (list, l) => sum(scope.spent(list).filter((r) => r.label_id === l.id));
  // A fixed cost without an amount is expected to cost what it did last month.
  const bills = running
    ? scope.labels
        .filter((l) => scope.fixed.has(l.id))
        .reduce(
          (total, l) => total + Math.max(0, (l.monthly_limit ?? paidFor(last, l)) - paidFor(current, l)),
          0,
        )
    : 0;
  // A purchase of a tenth of the month or more happens once, so it says
  // nothing about the days to come.
  const everyday = scope.spent(current).filter((r) => !scope.fixed.has(r.label_id));
  const large = planned ? sum(everyday.filter((r) => r.amount >= planned / 10)) : 0;
  const speed = (sum(everyday) - large) / days;
  const base = { running, days, daysLeft: length - days, spent, speed, large, planned, bills };
  if (planned === null) return { ...base, planSpeed: null, toSpend: null, left: null, ahead: null };
  const once = spent - sum(everyday) + large + bills;
  const toSpend = planned - spent - bills;
  // Rounded, because it is a forecast. ahead is what makes the sum add up.
  const left =
    running && length > days ? Math.round((toSpend - speed * (length - days)) / 10000) * 10000 : toSpend;
  return { ...base, planSpeed: Math.max(0, planned - once) / length, toSpend, left, ahead: toSpend - left };
}

// Several objectives together. Those without a monthly amount only count in
// the speed, and are named in without.
export function together(list) {
  const add = (rows, key) => rows.reduce((total, x) => total + x[key], 0);
  const planned = list.filter((x) => x.planned !== null);
  const { running, days, daysLeft } = list[0];
  const base = { running, days, daysLeft, spent: add(list, 'spent'), speed: add(list, 'speed') };
  if (!planned.length)
    return { ...base, planned: null, bills: 0, large: 0, planSpeed: null, toSpend: null, left: null };
  return {
    ...base,
    ...Object.fromEntries(
      ['planned', 'bills', 'large', 'toSpend', 'left', 'ahead'].map((k) => [k, add(planned, k)]),
    ),
    planSpent: add(planned, 'spent'),
    forecastSpeed: add(planned, 'speed'),
    planSpeed: planned.length === list.length ? add(planned, 'planSpeed') : null,
  };
}

// The most to spend each day after today to end the month on plan.
export const dailyLimit = ({ toSpend, daysLeft }) =>
  daysLeft > 0 ? Math.max(0, Math.floor(toSpend / daysLeft / 1000) * 1000) : null;

// Each category against its usual month: the average of up to 3 months before
// it, over the same days. A month that was logged only in part is left out.
// While the month runs, fixed costs are too, because they come on any day.
export function categoryChanges(scope, rows, month, today) {
  const running = month === monthStart(today);
  const days = running ? Number(today.slice(8)) : 31;
  const part = (start) =>
    scope
      .spent(between(rows, start, addDays(start, Math.min(days, daysInMonth(start)) - 1)))
      .filter((r) => !running || !scope.fixed.has(r.label_id));
  const first = scope.all(rows).reduce((day, r) => (r.spent_on < day ? r.spent_on : day), '9999');
  const past = [1, 2, 3].map((n) => addMonths(month, -n)).filter((start) => first <= addDays(start, 4));
  const current = part(month);
  const before = past.flatMap(part);
  const stats = (list, id, months) => {
    const mine = list.filter((r) => r.label_id === id && r.amount > 0);
    return { amount: Math.round(sum(mine) / months), times: mine.length / months };
  };
  const all = [...new Set([...current, ...before].map((r) => r.label_id))].map((id) => {
    const now = stats(current, id, 1);
    const usual = stats(before, id, past.length || 1);
    return { id, now, usual, change: now.amount - usual.amount };
  });
  if (!past.length) return { known: false, moved: all.sort((a, b) => b.now.amount - a.now.amount), same: [] };
  const moved = (c) => Math.abs(c.change) > 50000 && Math.abs(c.change) >= c.usual.amount * 0.1;
  return {
    known: true,
    moved: all.filter(moved).sort((a, b) => b.change - a.change),
    same: all.filter((c) => !moved(c)).sort((a, b) => b.now.amount - a.now.amount),
  };
}

// 250k, or 1,2tr from a million.
export function shortMoney(n) {
  const k = Math.round(Math.abs(n) / 1000);
  return k < 1000 ? `${k}k` : `${(Math.round(k / 100) / 10).toLocaleString('vi-VN')}tr`;
}

// Why a category moved: how often it was paid, or how much each time.
export function whyChanged({ now, usual, change }) {
  const times = (n) => (n === 1 ? 'once' : `${n} times`);
  if (!now.times) return `None, usually ${formatMoney(usual.amount)}`;
  const count = Math.round(now.times);
  if (!usual.times) return `${count === 1 ? 'Once' : times(count)}, new this month`;
  const each = now.amount / now.times;
  const usualEach = usual.amount / usual.times;
  const often = (now.times - usual.times) * usualEach;
  const price = now.times * (each - usualEach);
  const usually = Math.round(usual.times);
  if ((often - price) * Math.sign(change) >= 0 && count !== usually)
    return `${count === 1 ? 'Once' : times(count)}, usually ${usually ? times(usually).replace(' times', '') : 'less than once'}`;
  if (shortMoney(each) === shortMoney(usualEach)) return formatMoney(now.amount);
  return `${shortMoney(each)} each, usually ${shortMoney(usualEach)}`;
}
