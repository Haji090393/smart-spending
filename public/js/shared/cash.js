// Cash: how much there is, and what is paid with it. Shared by the app and the
// Telegram bot. The view cash_now in the database keeps the sum.
import { parseAmount, plain } from './money.js';

// "cash 200k" says how much cash there is now. Returns null for other texts.
export function readCash(text) {
  const said = plain(text).match(/^(?:cash|tien mat)\s*[:=]?\s*(.+)$/)?.[1];
  if (!said) return null;
  return /^0(k|d)?$/.test(said) ? 0 : parseAmount(said);
}

// Whether a spending logged by hand was paid in cash, unless it names an
// e-wallet, a card or a bank transfer.
const NOT_CASH =
  /\b(momo|zalo ?pay|shopee ?pay|vn ?pay|apple pay|chuyen khoan|ck|qr|card|visa|mastercard|the (tin dung|ngan hang|visa)|quet the)\b/;
export const paidInCash = (text) => !NOT_CASH.test(plain(text));

// What went out unlogged: there should be more cash than was counted. Before
// the first count there is nothing to compare with.
export const unloggedCash = (expected, now) => (expected?.counted ? Math.max(0, expected.amount - now) : 0);
