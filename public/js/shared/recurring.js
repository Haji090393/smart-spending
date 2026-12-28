// Payments that come back every month, such as a subscription or a water bill.
// Shared by the app and the Telegram bot.
import { addDays, addMonths, daysBetween, daysInMonth, monthStart } from './dates.js';
import { formatMoney, plain } from './money.js';
import { STORES, paidOf } from './payments.js';

// What a monthly payment is recognised by: its description without numbers.
export const matchOf = (note) =>
  plain(note)
    .replace(/[^\p{L}]+/gu, ' ')
    .trim();

const near = (a, b, share) => Math.abs(a - b) <= b * share;
const isStore = (match) => STORES.some((s) => matchOf(s) === match);

// The person's monthly payment that this charge belongs to. A store bills for
// many services, so there the amount must be about the same. A second charge
// in the same month is something else.
export function monthlyFor(monthly, { note, amount, day }) {
  const match = matchOf(note);
  return (
    monthly
      .filter(
        (m) =>
          m.active &&
          m.match === match &&
          daysBetween(m.last_on, day) >= 20 &&
          near(amount, m.amount, isStore(match) ? 0.15 : 0.6),
      )
      .sort((a, b) => Math.abs(a.amount - amount) - Math.abs(b.amount - amount))[0] ?? null
  );
}

// Whether a payment looks monthly: the same payee was paid about a month
// before, a similar amount, and not in between.
export function looksMonthly(rows, { note, amount, day }) {
  const match = matchOf(note);
  if (match.length < 3 || isStore(match)) return false;
  const before = rows
    .filter((r) => matchOf(r.note) === match && r.spent_on < day)
    .map((r) => ({ ago: daysBetween(r.spent_on, day), paid: paidOf(r) }));
  return !before.some((b) => b.ago < 25) && before.some((b) => b.ago <= 36 && near(amount, b.paid, 0.4));
}

// A new price. Small differences come from the exchange rate.
export function priceChange(monthly, amount) {
  if (near(amount, monthly.amount, 0.05)) return '';
  return `${monthly.name} went ${amount > monthly.amount ? 'up' : 'down'} from ${formatMoney(monthly.amount)} to ${formatMoney(amount)}.`;
}

// The same day a month later, or the last day of a shorter month.
export function nextDue(monthly) {
  const month = addMonths(monthly.last_on, 1);
  return addDays(monthStart(month), Math.min(monthly.day, daysInMonth(month)) - 1);
}

// Monthly payments that should have come three days ago. Each is told once.
export const notArrived = (monthly, today) =>
  monthly.filter((m) => m.active && daysBetween(nextDue(m), today) === 3);
