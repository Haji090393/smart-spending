// Rules shared by the app and the Telegram bot.
import { formatMoney, plain } from './money.js';
import { limitState, sum, supplyStatus, weeklyReport } from './report.js';
import { monthStart } from './dates.js';

// One line for each label that went past 80% or 100% of its limit between
// two lists of this month's spending.
export function crossedLimits(labels, before, after) {
  const spentIn = (rows, id) => sum(rows.filter((r) => r.label_id === id));
  return labels.flatMap((l) => {
    const spent = spentIn(after, l.id);
    const now = limitState(spent, l.monthly_limit);
    if (!['near', 'over'].includes(now) || now === limitState(spentIn(before, l.id), l.monthly_limit)) return [];
    return now === 'over'
      ? `${l.name} is ${formatMoney(spent - l.monthly_limit)} over its limit.`
      : `${l.name} is at ${Math.round((spent / l.monthly_limit) * 100)}% of its limit.`;
  });
}

// Supplies named by a spending, such as "gạo", with the day they were bought.
export function boughtSupplies(supplies, rows) {
  const words = (text) => ` ${plain(text).replace(/[^\p{L}\p{N}]+/gu, ' ').trim()} `;
  return supplies.flatMap((supply) => {
    const day = rows.filter((r) => words(`${r.shop} ${r.note}`).includes(words(supply.name))).map((r) => r.spent_on).sort().at(-1);
    return day && day > supply.last_bought ? { supply, day } : [];
  });
}

// The evening Telegram message, or '' when there is nothing to say. rows
// cover this month and the last two weeks; loggedToday says which rows were
// added today.
export function eveningMessage({ rows, loggedToday, labels, settings, supplies, today }) {
  const parts = [];
  const month = rows.filter((r) => r.spent_on >= monthStart(today) && r.spent_on <= today);
  if (settings.alert_evening && !rows.some((r) => r.spent_on === today)) {
    parts.push('📝 Nothing logged today. If you spent something, send it like “45k lunch”.');
  }
  if (settings.alert_limits) {
    const lines = crossedLimits(labels, month.filter((r) => !loggedToday(r)), month);
    if (lines.length) parts.push(`⚠️ ${lines.join('\n')}`);
  }
  if (settings.alert_supplies) {
    // On the day it is due, then every third day.
    const due = supplies.map((s) => ({ s, status: supplyStatus(s, today) })).filter(({ status }) => status.days <= 0 && status.days % 3 === 0);
    if (due.length) parts.push(`🧺 Time to restock:\n${due.map(({ s, status }) => `• ${s.name} (${status.text.toLowerCase()})`).join('\n')}`);
  }
  if (settings.alert_weekly && new Date(`${today}T00:00:00Z`).getUTCDay() === 0) parts.push(weekMessage({ rows, monthRows: month, labels, settings, today }));
  return parts.join('\n\n');
}

export function weekMessage({ rows, monthRows, labels, settings, today }) {
  const r = weeklyReport({ rows, monthRows, labels, settings, week: today, today });
  const lines = [`📊 This week: ${formatMoney(r.total)}`];
  if (r.goal) lines.push(r.total > r.goal ? `${formatMoney(r.total - r.goal)} over your ${formatMoney(r.goal)} goal.` : `${formatMoney(r.goal - r.total)} left of your ${formatMoney(r.goal)} goal.`);
  if (r.top.length) lines.push(r.top.slice(0, 3).map(({ id, amount }) => `• ${labels.find((l) => l.id === id)?.name ?? 'No label'}: ${formatMoney(amount)}`).join('\n'));
  // The goal is already stated above, so its tip is left out.
  const tips = r.tips.filter((t) => !/weekly goal|left for this week/.test(t));
  if (tips.length) lines.push(tips.map((t) => `💡 ${t}`).join('\n'));
  return lines.join('\n');
}
