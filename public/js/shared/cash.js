// The weekly cash check. Shared by the app and the Telegram bot.
import { parseAmount, plain } from './money.js';
import { paidOf } from './payments.js';

// "cash 200k" says how much cash there is now. Returns null for other texts.
export function readCash(text) {
  const said = plain(text).match(/^(?:cash|tien mat)\s*[:=]?\s*(.+)$/)?.[1];
  if (!said) return null;
  return /^0(k|d)?$/.test(said) ? 0 : parseAmount(said);
}

// How much cash went out without being logged since the last count. spendings,
// withdrawals and paidBack (by friends, in cash) are those since that count.
// A spending with a bank record was not paid in cash.
export function unloggedCash({ last, now, spendings, withdrawals, paidBack, recorded }) {
  if (!last) return 0;
  const sum = (list, of) => list.reduce((total, x) => total + of(x), 0);
  const expected =
    last.amount +
    sum(withdrawals, (w) => w.amount) +
    sum(paidBack, (b) => b.amount) -
    sum(
      spendings.filter((s) => !recorded.has(s.id)),
      paidOf,
    );
  return Math.max(0, expected - now);
}
