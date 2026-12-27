// Rules shared by the app and the Telegram bot.
import { formatMoney, plain } from './money.js';
import { supplyStatus, weeklyReport } from './report.js';
import { addDays, daysInMonth, monthStart, weekStart } from './dates.js';
import { safeLine, safeToSpend } from './insight.js';
import { limitsOf, paceOf, scopeOf } from './plan.js';

// One line for each wallet or label that went over its limit, or began to go
// too fast for the day, between two lists of this month's spending.
export function crossedLimits(limits, before, after, today) {
  const days = daysInMonth(today) - Number(today.slice(8));
  return limits.flatMap((l) => {
    const { spent, state } = paceOf(l, after, today);
    if (!['fast', 'over'].includes(state) || state === paceOf(l, before, today).state) return [];
    return state === 'over'
      ? `${l.name} is ${formatMoney(spent - l.limit)} over its limit.`
      : `${l.name} is going fast: ${Math.round((spent / l.limit) * 100)}% used, ${days} ${days === 1 ? 'day' : 'days'} to go.`;
  });
}

// Every objective, the main one first.
export const scopes = (data) => (data.objectives.length
  ? [...data.objectives].sort((a, b) => a.position - b.position).map((o) => scopeOf(data, o.id))
  : [scopeOf(data)]);

// Supplies named by a spending, such as "gạo", with the day they were bought.
export function boughtSupplies(supplies, rows) {
  const words = (text) => ` ${plain(text).replace(/[^\p{L}\p{N}]+/gu, ' ').trim()} `;
  return supplies.flatMap((supply) => {
    const day = rows.filter((r) => words(`${r.shop} ${r.note}`).includes(words(supply.name))).map((r) => r.spent_on).sort().at(-1);
    return day && day > supply.last_bought ? { supply, day } : [];
  });
}

// The evening Telegram message, or '' when there is nothing to say. rows
// cover this month and the last one; loggedToday says which rows were added
// today, and quiet holds the days marked as having no spending.
export function eveningMessage({ rows, loggedToday, data, settings, supplies, today, quiet = [] }) {
  const all = scopes(data);
  const named = (scope, line) => (all.length > 1 ? `${scope.name}: ${line}` : line);
  const parts = [];
  const month = rows.filter((r) => r.spent_on >= monthStart(today) && r.spent_on <= today);
  if (nothingLogged({ rows, settings, today, quiet })) {
    parts.push('📝 Nothing logged today. If you spent something, send it like “45k lunch”.');
  }
  if (settings.alert_limits) {
    const lines = all.flatMap((s) => crossedLimits(limitsOf(s), month.filter((r) => !loggedToday(r)), month, today).map((line) => named(s, line)));
    if (lines.length) parts.push(`⚠️ ${lines.join('\n')}`);
  }
  if (settings.alert_supplies) {
    // On the day it is due, then every third day.
    const due = supplies.map((s) => ({ s, status: supplyStatus(s, today) })).filter(({ status }) => status.days <= 0 && status.days % 3 === 0);
    if (due.length) parts.push(`🧺 Time to restock:\n${due.map(({ s, status }) => `• ${s.name} (${status.text.toLowerCase()})`).join('\n')}`);
  }
  if (settings.alert_weekly && new Date(`${today}T00:00:00Z`).getUTCDay() === 0) parts.push(weekMessage({ rows, monthRows: month, data, today, quiet }));
  return parts.join('\n\n');
}
export const nothingLogged = ({ rows, settings, today, quiet = [] }) => Boolean(settings.alert_evening) && !quiet.includes(today) && !rows.some((r) => r.spent_on === today);

export function weekMessage({ rows, monthRows, data, today, quiet = [] }) {
  const start = weekStart(today);
  const all = scopes(data);
  // Other objectives only appear in a week they were used.
  return all.filter((s, i) => !i || s.all(rows).some((r) => r.spent_on >= start && r.spent_on <= addDays(start, 6)))
    .map((s) => oneWeek(s, { rows, monthRows, today, quiet, title: all.length > 1 ? `, ${s.name}` : '' })).join('\n\n');
}

function oneWeek(scope, { rows, monthRows, today, quiet, title }) {
  const { labels, fixed, objective } = scope;
  const r = weeklyReport({ rows: scope.spent(rows), monthRows: scope.spent(monthRows), labels, limits: limitsOf(scope), fixed, goal: objective.weekly_goal, week: today, today, quiet, safe: safeToSpend(scope, rows, today) });
  const lines = [`📊 This week${title}: ${formatMoney(r.total)}`];
  if (r.goal) lines.push(r.total > r.goal ? `${formatMoney(r.total - r.goal)} over your ${formatMoney(r.goal)} goal.` : `${formatMoney(r.goal - r.total)} left of your ${formatMoney(r.goal)} goal.`);
  if (r.fixedTotal) lines.push(`Fixed costs, not in the goal: ${formatMoney(r.fixedTotal)}`);
  lines.push(safeLine(scope, rows, today));
  const aside = scope.setAside(rows).filter((x) => x.spent_on >= r.start && x.spent_on <= r.end);
  if (aside.length) lines.push(`Set aside: ${formatMoney(aside.reduce((s, x) => s + x.amount, 0))}`);
  if (r.top.length) lines.push(r.top.slice(0, 3).map(({ id, amount }) => `• ${labels.find((l) => l.id === id)?.name ?? 'No label'}: ${formatMoney(amount)}`).join('\n'));
  // The goal is already stated above, so its tip is left out.
  const tips = r.tips.filter((t) => !/weekly goal|left for this week/.test(t));
  if (tips.length) lines.push(tips.map((t) => `💡 ${t}`).join('\n'));
  return lines.filter(Boolean).join('\n');
}
