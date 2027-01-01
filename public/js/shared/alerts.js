// Rules shared by the app and the Telegram bot.
import { formatMoney, plain } from './money.js';
import { monthShares } from './shares.js';
import { sum, supplyStatus, weeklyReport } from './report.js';
import { addDays, addMonths, formatDay, monthStart, weekStart } from './dates.js';
import {
  budgetAt,
  budgetDue,
  budgetLines,
  inWallet,
  limitsOf,
  monthOf,
  scopeOf,
  scopes,
  spentOf,
  stateOf,
} from './plan.js';

// One line for each wallet or label that went past 80% or 100% of its limit
// between two lists of this month's spending.
export function crossedLimits(limits, before, after) {
  return limits.flatMap((l) => {
    const spent = spentOf(l, after);
    const now = stateOf(l, spent);
    if (!['near', 'over'].includes(now) || now === stateOf(l, spentOf(l, before))) return [];
    return now === 'over'
      ? `${l.name} is ${formatMoney(spent - l.limit)} over its limit.`
      : `${l.name} is at ${Math.round((spent / l.limit) * 100)}% of its limit.`;
  });
}

// What is left of the budget a spending belongs to, such as "Eating out:
// 550.000đ left of 1.500.000đ", or '' without one. Going over has its own line.
export function leftLine(scope, row, rows) {
  const line = budgetLines(scope, rows).find((l) => !l.saving && l.limit && l.has(row));
  return line && line.used <= line.limit
    ? `${line.name}: ${formatMoney(line.limit - line.used)} left of ${formatMoney(line.limit)}.`
    : '';
}

// Supplies named by a spending, such as "gạo", with the day they were bought.
export function boughtSupplies(supplies, rows) {
  const words = (text) =>
    ` ${plain(text)
      .replace(/[^\p{L}\p{N}]+/gu, ' ')
      .trim()} `;
  return supplies.flatMap((supply) => {
    const day = rows
      .filter((r) => words(`${r.shop} ${r.note}`).includes(words(supply.name)))
      .map((r) => r.spent_on)
      .sort()
      .at(-1);
    return day && day > supply.last_bought ? { supply, day } : [];
  });
}

// The evening Telegram message, or '' when there is nothing to say. rows
// cover this month and the last two weeks; loggedToday says which rows were
// added today.
export function eveningMessage({ rows, loggedToday, data, settings, supplies, today }) {
  const all = scopes(data);
  const named = (scope, line) => (all.length > 1 ? `${scope.name}: ${line}` : line);
  const parts = [];
  const month = rows.filter((r) => r.spent_on >= monthStart(today) && r.spent_on <= today);
  if (settings.alert_evening && !rows.some((r) => r.spent_on === today)) {
    parts.push('📝 Nothing logged today. If you spent something, send it like “45k lunch”.');
  }
  if (settings.alert_limits) {
    const lines = all.flatMap((s) =>
      crossedLimits(
        limitsOf(s),
        month.filter((r) => !loggedToday(r)),
        month,
      ).map((line) => named(s, line)),
    );
    if (lines.length) parts.push(`⚠️ ${lines.join('\n')}`);
  }
  if (settings.alert_supplies) {
    // On the day it is due, then every third day.
    const due = supplies
      .map((s) => ({ s, status: supplyStatus(s, today) }))
      .filter(({ status }) => status.days <= 0 && status.days % 3 === 0);
    if (due.length)
      parts.push(
        `🧺 Time to restock:\n${due.map(({ s, status }) => `• ${s.name} (${status.text.toLowerCase()})`).join('\n')}`,
      );
  }
  if (settings.alert_weekly && new Date(`${today}T00:00:00Z`).getUTCDay() === 0)
    parts.push(weekMessage({ rows, monthRows: month, data, today }));
  return parts.join('\n\n');
}

// The two labels furthest from their planned share of the month.
const offPlan = (shares) =>
  shares?.off.length
    ? `\nFurthest from plan: ${shares.off
        .slice(0, 2)
        .map((l) => `${l.name} ${l.actual}% instead of ${l.plan}%`)
        .join(', ')}.`
    : '';

// Asks for the budget of a month that starts tomorrow, or has just started, or
// '' when none is open. rows cover the month before it. Asked at most 4 times.
export function budgetMessage({ rows, data, budgets, today }) {
  const due = budgetDue(data, budgets, today);
  if (!due || due.day > 3) return '';
  const last = addMonths(due.month, -1);
  const name = (day) => formatDay(day, { month: 'long' });
  const then = budgetAt(data, budgets, last);
  const month = rows.filter((r) => r.spent_on >= last && r.spent_on < due.month);
  const lines = due.objectives.map((o) => {
    const s = scopeOf(then, o.id);
    const m = monthOf(s, month);
    const over = s.wallets
      .filter((w) => w.kind === 'spend' && w.monthly_amount !== null)
      .map((w) => ({ w, by: sum(inWallet(s, w, month)) - w.monthly_amount }))
      .filter((x) => x.by > 0)
      .sort((a, b) => b.by - a.by)[0];
    return `${data.objectives.length > 1 ? `${s.name}: ` : ''}${formatMoney(m.spent)} spent in ${name(last)}${m.planned === null ? '' : ` of ${formatMoney(m.planned)}`}.${over ? ` ${over.w.name} went over by ${formatMoney(over.by)}.` : ''}${offPlan(monthShares(s, month))}`;
  });
  return [
    `🗓 ${name(due.month)} ${due.day === 0 ? 'starts tomorrow' : 'has started'}. What is your budget?`,
    '',
    ...lines,
    '',
    `Until you choose, ${name(last)}'s budget goes on.`,
  ].join('\n');
}

export function weekMessage({ rows, monthRows, data, today }) {
  const start = weekStart(today);
  const all = scopes(data);
  // Other objectives only appear in a week they were used.
  return all
    .filter((s, i) => !i || s.all(rows).some((r) => r.spent_on >= start && r.spent_on <= addDays(start, 6)))
    .map((s) => oneWeek(s, { rows, monthRows, today, title: all.length > 1 ? `, ${s.name}` : '' }))
    .join('\n\n');
}

function oneWeek(scope, { rows, monthRows, today, title }) {
  const { labels, fixed, objective } = scope;
  const r = weeklyReport({
    rows: scope.spent(rows),
    monthRows: scope.spent(monthRows),
    labels,
    limits: limitsOf(scope),
    fixed,
    goal: objective.weekly_goal,
    week: today,
    today,
  });
  const lines = [`📊 This week${title}: ${formatMoney(r.total)}`];
  if (r.goal)
    lines.push(
      r.total > r.goal
        ? `${formatMoney(r.total - r.goal)} over your ${formatMoney(r.goal)} goal.`
        : `${formatMoney(r.goal - r.total)} left of your ${formatMoney(r.goal)} goal.`,
    );
  if (r.fixedTotal) lines.push(`Fixed costs, not in the goal: ${formatMoney(r.fixedTotal)}`);
  const given = sum(
    scope.spent(rows).filter((x) => x.spent_on >= r.start && x.spent_on <= r.end && scope.isGiven(x)),
  );
  if (given) lines.push(`Paid for other people: ${formatMoney(given)}`);
  const aside = scope.setAside(rows).filter((x) => x.spent_on >= r.start && x.spent_on <= r.end);
  if (aside.length) lines.push(`Set aside: ${formatMoney(aside.reduce((s, x) => s + x.amount, 0))}`);
  if (r.top.length)
    lines.push(
      r.top
        .slice(0, 3)
        .map(
          ({ id, amount }) =>
            `• ${labels.find((l) => l.id === id)?.name ?? 'No label'}: ${formatMoney(amount)}`,
        )
        .join('\n'),
    );
  // The goal is already stated above, so its tip is left out.
  const tips = r.tips.filter((t) => !/weekly goal|left for this week/.test(t));
  if (tips.length) lines.push(tips.map((t) => `💡 ${t}`).join('\n'));
  return lines.join('\n');
}
