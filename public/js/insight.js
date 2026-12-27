// What the monthly report says: what is safe to spend, where the month is
// heading, what changed, and one habit to cut. Shared with the Telegram bot.
import { addDays, addMonths, daysBetween, daysInMonth, monthStart, weekStart } from './dates.js';
import { formatMoney, plain } from './money.js';
import { monthOf } from './plan.js';
import { sum } from './report.js';

const dayOf = (day) => Number(day.slice(8));
const between = (rows, from, to) => rows.filter((r) => r.spent_on >= from && r.spent_on <= to);
const everyday = (scope, rows) => scope.spent(rows).filter((r) => !scope.fixed.has(r.label_id));

// Fixed costs still to pay this month. One without an amount is expected to
// cost what it did last month. rows must cover last month too.
export function unpaid(scope, rows, today) {
  const month = monthStart(today);
  const of = (l, list) => sum(list.filter((r) => r.label_id === l.id));
  const last = between(rows, addMonths(month, -1), addDays(month, -1));
  const now = between(rows, month, today);
  return scope.labels.filter((l) => l.fixed).map((l) => {
    const paid = of(l, now);
    const expected = l.monthly_limit ?? of(l, last);
    return { name: l.name, amount: Math.max(0, expected - paid), known: (l.monthly_limit ?? null) !== null || expected > 0 || paid > 0 };
  });
}

// What is left of the month after unpaid fixed costs, spread over its days.
// Today's part goes down as today's spending is logged.
export function safeToSpend(scope, rows, today) {
  const { left } = monthOf(scope, between(rows, monthStart(today), today));
  if (left === null) return null;
  const costs = unpaid(scope, rows, today);
  const held = sum(costs);
  const spentToday = sum(everyday(scope, between(rows, today, today)));
  const days = daysInMonth(today) - dayOf(today) + 1;
  const perDay = Math.max(0, Math.floor((left - held + spentToday) / days / 1000) * 1000);
  return {
    left: left - held, held, days, perDay, spentToday, today: perDay - spentToday,
    heldFor: costs.filter((c) => c.amount).map((c) => c.name), unknown: costs.filter((c) => !c.known).map((c) => c.name),
  };
}

export function safeLine(scope, rows, today) {
  const safe = safeToSpend(scope, rows, today);
  if (!safe) return '';
  if (safe.left < 0) return `This month is ${formatMoney(-safe.left)} over its plan${safe.held ? ', counting fixed costs still to pay' : ''}.`;
  return safe.today < 0 ? `${formatMoney(-safe.today)} over what was safe to spend today.` : `Safe to spend today: ${formatMoney(safe.today)}`;
}

// Where the month ends at this pace. A purchase of a tenth of the month or
// more counts once. In the first week it would swing with every purchase.
export function forecast(scope, rows, today) {
  if (dayOf(today) < 7) return null;
  const month = between(rows, monthStart(today), today);
  const { planned, spent } = monthOf(scope, month);
  const usual = everyday(scope, month).filter((r) => !planned || r.amount < planned / 10);
  const total = spent + sum(unpaid(scope, rows, today)) + (sum(usual) / dayOf(today)) * (daysInMonth(today) - dayOf(today));
  const about = Math.round(total / 10000) * 10000;
  return { total: about, planned, left: planned === null ? null : planned - about };
}

// The labels that moved most against the usual month: the average of up to 3
// months before it, over the same days. A month logged only in part is left out.
export function changes(scope, rows, month, today) {
  const running = month === monthStart(today);
  const part = (start) => everyday(scope, between(rows, start, running ? addDays(start, Math.min(dayOf(today), daysInMonth(start)) - 1) : addDays(addMonths(start, 1), -1)));
  const first = scope.all(rows).reduce((a, r) => (r.spent_on < a ? r.spent_on : a), '9999');
  const past = [1, 2, 3].map((n) => addMonths(month, -n)).filter((start) => first <= addDays(start, 4)).map(part);
  if (!past.length) return null;
  const current = part(month);
  const stats = (list, id, n) => { const mine = list.filter((r) => r.label_id === id); return { amount: sum(mine) / n, times: mine.length / n }; };
  const list = [...new Set([...current, ...past.flat()].map((r) => r.label_id))].map((id) => {
    const now = stats(current, id, 1);
    const usual = stats(past.flat(), id, past.length);
    const change = Math.round(now.amount - usual.amount);
    const each = [now, usual].map((x) => (x.times ? x.amount / x.times : 0));
    // Split the change into how often, and how much each time.
    const often = (now.times - usual.times) * each[1];
    const price = now.times * (each[0] - each[1]);
    const why = !usual.times || !now.times ? 'new' : (often - price) * Math.sign(change) >= 0 ? 'often' : 'price';
    return { id, change, now, usual, each, why };
  });
  return { months: past.length, list: list.filter((c) => Math.abs(c.change) >= 50000 && Math.abs(c.change) >= c.usual.amount * 0.2).sort((a, b) => Math.abs(b.change) - Math.abs(a.change)).slice(0, 3) };
}

const number = (n) => String(Math.round(n * 10) / 10);
const times = (n) => (number(n) === '1' ? 'once' : `${number(n)} times`);
export function whyText({ change, now, usual, each, why }) {
  if (why === 'new') return now.times ? `${times(now.times)}, not in a usual month` : `Nothing yet, usually ${formatMoney(usual.amount)}`;
  if (why === 'often') return `${change > 0 ? 'More' : 'Less'} often: ${times(now.times)}, usually ${number(usual.times)}`;
  return `${change > 0 ? 'More' : 'Less'} each time: ${formatMoney(each[0])}, usually ${formatMoney(each[1])}`;
}

// ---------- One habit to cut ----------

const CUT_DAYS = 28;
// Cutting back on these is poor advice.
const NEEDS = new Set(['Groceries', 'Medicine', 'Check-ups', 'Health', 'Childcare', 'School fees', 'Parents', 'Charity', 'Laundry & home']);
const keyOf = (r) => plain(r.shop || r.note);
const matches = (cut) => (r) => (cut.label_id ? r.label_id === cut.label_id : keyOf(r) === cut.key);

// Frequent spending of the last 4 weeks, largest saving first: the same shop
// or note at least twice a week, else a label.
export function ideas(scope, rows, today) {
  if (scope.objective.kind === 'business') return [];
  const need = new Set(scope.labels.filter((l) => NEEDS.has(l.name)).map((l) => l.id));
  const recent = everyday(scope, between(rows, addDays(today, 1 - CUT_DAYS), today)).filter((r) => !need.has(r.label_id));
  const first = recent.reduce((a, r) => (r.spent_on < a ? r.spent_on : a), today);
  const weeks = (daysBetween(first, today) + 1) / 7;
  if (weeks < 2) return [];
  const groups = (key, make) => {
    const found = new Map();
    for (const r of recent) if (key(r)) found.set(key(r), [...(found.get(key(r)) ?? []), r]);
    return [...found].flatMap(([k, list]) => {
      const before = list.length / weeks;
      if (before < 2) return [];
      const weekly_times = Math.round(before) - (before >= 6 ? 2 : 1);
      const average = Math.round(sum(list) / list.length);
      return { ...make(k, list), weekly_before: Math.round(before * 100) / 100, weekly_times, average, saves: Math.floor(((Math.round(before) - weekly_times) * average * 52) / 12 / 10000) * 10000 };
    }).filter((i) => i.saves >= 50000).sort((a, b) => b.saves - a.saves);
  };
  const names = groups(keyOf, (key, list) => ({ key, label_id: null, name: list[0].shop || list[0].note }));
  const covered = new Set(names.flatMap((n) => recent.filter(matches(n)).map((r) => r.label_id)));
  const labels = groups((r) => r.label_id, (id) => ({ key: '', label_id: id, name: scope.labels.find((l) => l.id === id)?.name ?? '' })).filter((i) => i.name && !covered.has(i.label_id));
  return [...names, ...labels];
}

// How a chosen cut is going. It runs for 4 weeks.
export function cutProgress(cut, scope, rows, today) {
  const age = Math.max(0, daysBetween(cut.started_on, today));
  const days = Math.min(CUT_DAYS, age + 1);
  const end = addDays(cut.started_on, CUT_DAYS - 1);
  const mine = everyday(scope, between(rows, cut.started_on, today < end ? today : end)).filter(matches(cut));
  const from = addDays(cut.started_on, Math.floor((days - 1) / 7) * 7);
  return {
    days, done: age >= CUT_DAYS, week: mine.filter((r) => r.spent_on >= from).length, times: mine.length,
    allowed: cut.weekly_times * 4, saved: Math.round(((Number(cut.weekly_before) * days) / 7 - mine.length) * cut.average),
  };
}

// ---------- The habit of logging ----------

// Days of one week or month, up to today, with a spending or marked as quiet.
export function logged(rows, quiet, from, to, today) {
  const seen = new Set([...rows.map((r) => r.spent_on), ...quiet]);
  const days = Array.from({ length: daysBetween(from, to) + 1 }, (_, i) => addDays(from, i)).map((day) => ({ day, done: seen.has(day), future: day > today }));
  return { days, done: days.filter((d) => d.done && !d.future).length, of: days.filter((d) => !d.future).length };
}
export const loggedWeek = (rows, quiet, today) => logged(rows, quiet, weekStart(today), addDays(weekStart(today), 6), today);
