import { addDays, daysBetween, daysInMonth, weekStart } from './dates.js';
import { formatMoney, plain } from './money.js';

export const sum = (rows) => rows.reduce((s, r) => s + r.amount, 0);

export function byLabel(rows) {
  const totals = new Map();
  for (const r of rows) totals.set(r.label_id, (totals.get(r.label_id) ?? 0) + r.amount);
  return [...totals].map(([id, amount]) => ({ id, amount })).sort((a, b) => b.amount - a.amount);
}

// 'ok', 'near' from 80% and 'over' above 100% of a limit.
export const limitState = (spent, limit) => {
  if (limit === null || limit === undefined) return 'none';
  return spent > limit ? 'over' : spent >= limit * 0.8 && spent > 0 ? 'near' : 'ok';
};

// rows must cover the week shown and the week before it; monthRows is the
// current month so far. Neither includes money set aside. Labels in fixed,
// such as rent, are left out of the total and the goal. limits come from
// limitsOf in plan.js, safe from safeToSpend in insight.js, and quiet holds
// the days marked as having no spending.
export function weeklyReport({ rows, monthRows, labels, limits = [], fixed = new Set(), goal = null, week, today, safe = null, quiet = [] }) {
  const start = weekStart(week);
  const end = addDays(start, 6);
  const running = today >= start && today <= end;
  const lastDay = running ? today : end;
  const inRange = (from, to) => rows.filter((r) => r.spent_on >= from && r.spent_on <= to);
  const logged = inRange(start, end);
  const everyday = (list) => list.filter((r) => !fixed.has(r.label_id));
  const current = everyday(logged);
  // While the week is running, compare with the same days of last week.
  const previous = everyday(inRange(addDays(start, -7), addDays(lastDay, -7)));
  const total = sum(current);
  const before = sum(previous);
  const days = Array.from({ length: 7 }, (_, i) => {
    const day = addDays(start, i);
    return { day, amount: sum(current.filter((r) => r.spent_on === day)), logged: quiet.includes(day) || logged.some((r) => r.spent_on === day) };
  });
  const labelName = (id) => labels.find((l) => l.id === id)?.name ?? 'No label';
  const top = byLabel(current);
  const tips = [];

  if (goal) {
    const left = goal - total;
    const daysLeft = running ? daysBetween(today, end) : 0;
    if (left < 0) tips.push(`You are ${formatMoney(-left)} over your weekly goal. ${labelName(top[0].id)} is the largest part, at ${formatMoney(top[0].amount)}.`);
    else if (running && daysLeft > 0 && safe && safe.perDay < left / daysLeft) tips.push(`Your weekly goal has ${formatMoney(left)} left, but the month ${safe.perDay ? `only allows about ${formatMoney(safe.perDay)} a day` : 'has nothing left to spend'}.`);
    else if (running && daysLeft > 0) tips.push(`You have ${formatMoney(left)} left for this week. That is about ${formatMoney(Math.floor(left / daysLeft / 1000) * 1000)} a day for the next ${daysLeft} ${daysLeft === 1 ? 'day' : 'days'}.`);
    else if (!running && current.length) tips.push(`You stayed ${formatMoney(left)} under your weekly goal. You could move that into savings.`);
  }

  if (previous.length) {
    const rise = top
      .map(({ id, amount }) => ({ id, more: amount - sum(previous.filter((r) => r.label_id === id)) }))
      .sort((a, b) => b.more - a.more)[0];
    const old = rise ? sum(previous.filter((r) => r.label_id === rise.id)) : 0;
    if (rise && old && rise.more >= 50000 && rise.more >= old * 0.2) {
      tips.push(`${labelName(rise.id)} is up ${formatMoney(rise.more)} on ${running ? 'the same days last week' : 'the week before'}.`);
    }
  }

  // Too early in the month, the forecast would swing with every purchase.
  const dayOfMonth = Number(today.slice(8));
  if (running && dayOfMonth >= 7) {
    const risk = limits
      .filter((l) => l.limit && !l.paid)
      .map((l) => {
        const inside = monthRows.filter((r) => l.ids.has(r.label_id));
        const once = sum(inside.filter((r) => l.fixed.has(r.label_id)));
        return { l, spent: sum(inside), forecast: once + ((sum(inside) - once) / dayOfMonth) * daysInMonth(today) };
      })
      .filter((x) => x.forecast > x.l.limit)
      .sort((a, b) => b.forecast / b.l.limit - a.forecast / a.l.limit)[0];
    if (risk) {
      tips.push(risk.spent > risk.l.limit
        ? `${risk.l.name} is already over its monthly limit by ${formatMoney(risk.spent - risk.l.limit)}.`
        : `At this pace, ${risk.l.name} will pass its monthly limit of ${formatMoney(risk.l.limit)}.`);
    }
  }

  const habits = new Map();
  for (const r of current) {
    const name = r.shop || r.note;
    if (!name) continue;
    const habit = habits.get(plain(name)) ?? { name, times: 0, amount: 0 };
    habit.times += 1;
    habit.amount += r.amount;
    habits.set(plain(name), habit);
  }
  const habit = [...habits.values()].filter((h) => h.times >= 3).sort((a, b) => b.amount - a.amount)[0];
  if (habit) tips.push(`You paid for “${habit.name}” ${habit.times} times, ${formatMoney(habit.amount)} in total. Skipping one would save about ${formatMoney(habit.amount / habit.times)}.`);

  const empty = days.filter((d) => d.day <= lastDay && !d.logged).length;
  if (current.length && empty >= 2) tips.push(`${empty} days have no spending logged. If you forgot some, add them so this report is right.`);
  const unlabelled = current.filter((r) => !r.label_id).length;
  if (unlabelled) tips.push(`${unlabelled} ${unlabelled === 1 ? 'spending has' : 'spendings have'} no label yet.`);

  return { start, end, running, total, before, hasBefore: previous.length > 0, goal, days, top, tips: tips.slice(0, 4), count: current.length, fixedTotal: sum(logged) - total };
}

export function supplyStatus(supply, today) {
  const due = addDays(supply.last_bought, supply.every_days);
  const days = daysBetween(today, due);
  const text = days < 0 ? `${-days} ${days === -1 ? 'day' : 'days'} overdue` : days === 0 ? 'Due today' : days === 1 ? 'Due tomorrow' : `Due in ${days} days`;
  return { due, days, text, state: days <= 0 ? 'over' : days <= 2 ? 'near' : 'ok' };
}
