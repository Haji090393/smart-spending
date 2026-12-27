// Reads the text of a bank, ride or e-wallet notification with fixed rules,
// and lists the money that moved. Shared by the app and the Telegram bot.
import { formatMoney, plain } from './money.js';

// Known apps, by the name or the identifier the phone sends. A bank's
// notification can name the app that was paid: Moca is Grab's payment service.
const APPS = [
  { key: 'techcombank', name: 'Techcombank', bank: true, is: /techcombank|\btcb\b/ },
  { key: 'msb', name: 'MSB', bank: true, is: /\bmsb\b/ },
  { key: 'grab', name: 'Grab', is: /grab/, named: /\bmoca\b|\bgrab/ },
  { key: 'be', name: 'Be', is: /^be\b|\bbe group\b|\bbegroup\b|xyz\.be\b/, named: /\bbe group\b|\bbegroup\b/ },
  { key: 'momo', name: 'MoMo', is: /momo/, named: /\bmomo\b/ },
];
const KNOWN_FORMAT = new Set(['techcombank', 'grab']);

const NUMBER = String.raw`(\d{1,3}(?:[.,]\d{3})+|\d+)(?:[.,]\d{2})?(?![\d]|[.,]\d)`;
const MONEY = String.raw`(?:(?:\bvnd|\bd)\s*${NUMBER}|(?<![\d.,])${NUMBER}\s*(?:vnd|d)\b)`;
const SIGNED = new RegExp(String.raw`(?<![\p{L}\d])([+-])\s*${MONEY}`, 'u');
const UNSIGNED = new RegExp(MONEY, 'gu');
const toNumber = (text) => Number(text.replace(/[.,]/g, ''));

const CODE = /\botp\b|ma xac (thuc|nhan)|mat khau|verification code|passcode|security code/;
const NOT_CHARGED = /on hold|tam giu|khong thanh cong|that bai|payment failed|declined|da (bi )?huy/;
const REFUND = /(has been|was|been) refunded|da (duoc )?hoan (tien|lai)|refund (of|successful)/;
const PROMOTION = /uu dai|khuyen mai|giam (gia|ngay|den|toi)|voucher|promo|discount|\boff\b|cashback|tang ngay|chi tu/;
const CHARGED = /(has been|was|been) charged|da (thanh toan|tru|bi tru)|thanh toan thanh cong|payment (of|successful)|\bpaid\b|ghi no|debited/;
const RECEIVED = /ghi co|nhan duoc|credited|\breceived\b/;
const TOP_UP = /nap (tien )?(vao )?(vi|momo|zalopay)|cash ?in|top ?up/;

export const appOf = (text) => {
  const words = plain(text);
  const known = APPS.find((a) => a.is.test(words));
  return known ?? { key: words.replace(/[^a-z0-9]+/g, '-').slice(0, 40) || 'unknown', name: String(text ?? '').trim().slice(0, 40) || 'Another app' };
};

// What a bank wrote about a payment, without account, card and order numbers.
function description(lines) {
  const balance = lines.findIndex((l) => /so du|\bsd\b|balance/.test(plain(l)));
  const labelled = lines.map((l) => l.match(/(?:n[oộ]i dung|\bND|description)\s*:\s*(.+)$/iu)?.[1]).find(Boolean);
  const text = labelled ?? (balance >= 0 ? lines.slice(balance + 1).join(' ') : '');
  return text.replace(/[\p{L}\p{N}]*\d[\d.*x/:-]{5,}[\p{L}\p{N}]*/gu, ' ').replace(/\s+/g, ' ').replace(/^[\s\-.]+|[\s\-.]+$/g, '').slice(0, 120);
}

// The balance after the movement, and the last digits of the account.
function bankState(words) {
  const balance = words.match(/(?:so du|\bsd|balance)[^\d\n-]{0,15}(-?)(\d{1,3}(?:[.,]\d{3})+|\d+)(?:[.,]\d{2})?(?!\d)/);
  const account = words.match(/(?:tai khoan|\btk|account)[^\d\n]{0,8}([\dx*.]*\d{3,4})\b/);
  return {
    balance: balance ? toNumber(balance[2]) * (balance[1] ? -1 : 1) : null,
    account: account ? account[1].replace(/\D/g, '').slice(-4) : null,
  };
}

// The notification as shown to the person in Telegram. Login codes are left
// out, and account and phone numbers keep only their last 4 digits.
export function showNotification({ title, subtitle, text }) {
  const all = [title, subtitle, text].map((part) => String(part ?? '').trim()).filter(Boolean).join('\n');
  if (CODE.test(plain(all))) return '(It has a login code or password, so its text is hidden.)';
  return all.replace(/\d{4,}(?=\d{4}(?!\d))/g, '…').slice(0, 800);
}

// Returns { kind, app, amount, note, names, topUp }. kind is 'out' (money
// spent), 'in' (money received), 'unsure' (looks like a payment, but can't be
// read) or 'ignore'. names lists the apps that the text says were paid. A bank
// also gives its balance and account.
export function readPayment({ app: source, title, subtitle, text }) {
  const app = appOf(source);
  const lines = [title, subtitle, text].flatMap((part) => String(part ?? '').normalize('NFC').split('\n')).map((l) => l.trim()).filter(Boolean);
  const words = plain(lines.join('\n')).replace(/₫/g, 'd').replace(/[−–]/g, '-');
  const named = APPS.filter((a) => a.key !== app.key && a.named?.test(words));
  const result = { app, kind: 'ignore', amount: null, note: '', names: named.map((a) => a.key), topUp: false, ...(app.bank && bankState(words)) };
  const signed = words.match(SIGNED);
  // A bank that writes the new balance did move the money, whatever the
  // description says, such as a refund for a cancelled order.
  if (CODE.test(words) || (NOT_CHARGED.test(words) && !(signed && result.balance != null))) return result;

  const amounts = [...words.matchAll(UNSIGNED)]
    .filter((m) => !/(so du|\bsd|balance)[^\n]{0,12}$/.test(words.slice(0, m.index)))
    .map((m) => toNumber(m[1] ?? m[2]));
  const amount = signed ? toNumber(signed[2] ?? signed[3]) : amounts[0];
  if (!amount || amount > 1e11) return result;
  if (signed) result.kind = signed[1] === '-' ? 'out' : 'in';
  else if (REFUND.test(words)) result.kind = 'in';
  else if (PROMOTION.test(words)) return result;
  else if (CHARGED.test(words)) result.kind = 'out';
  else if (RECEIVED.test(words)) result.kind = 'in';
  else return { ...result, kind: KNOWN_FORMAT.has(app.key) ? 'ignore' : 'unsure' };

  result.amount = amount;
  if (result.kind === 'in') return { ...result, note: description(lines) };
  if (app.key === 'grab') result.note = /grabfood/.test(words) ? 'GrabFood' : /\bride\b|\bdriver\b|chuyen xe|tai xe/.test(words) ? 'Grab ride' : 'Grab';
  else if (app.bank) {
    result.topUp = TOP_UP.test(words);
    result.note = (!result.topUp && named[0]?.name) || description(lines) || app.name;
  } else result.note = app.name;
  return result;
}

// Money in and out, newest first. movements come from the database view of that
// name. spendings adds what was logged by hand. dayOf turns a time into a day.
// check marks what doesn't match between the notifications and the spending.
export function moneyList(movements, spendings, dayOf) {
  const rows = [];
  const byId = new Map();
  const counted = new Map();
  const spendingOf = new Map(spendings.map((s) => [s.id, s]));
  // Spending that a late notification counted again.
  const twice = new Set(movements.filter((m) => m.gap_spending && spendingOf.has(m.gap_spending) && spendingOf.get(m.gap_spending).amount !== -m.gap).map((m) => m.gap_spending));
  for (const m of [...movements].sort((a, b) => (a.placed_at < b.placed_at ? -1 : 1))) {
    const app = appOf(m.app).name;
    const row = { id: m.id, at: m.created_at, day: dayOf(m.created_at), app, apps: [app] };
    if (m.gap && !m.gap_spending) {
      rows.push({ ...row, id: `gap-${m.id}`, type: m.gap > 0 ? 'in' : 'out', amount: Math.abs(m.gap), name: 'Missing', status: 'No notification arrived', check: true });
    }
    // Two apps announced the same payment, so it is listed once.
    const first = byId.get(m.twin) ?? (m.spending && counted.get(m.spending.id));
    if (first && (m.state === 'same' || m.state === 'skipped') && first.type === 'out') {
      if (!first.apps.includes(app)) first.apps.push(app);
      continue;
    }
    const spending = m.spending;
    const type = m.state === 'in' ? 'in' : 'out';
    const status = type === 'in' ? ''
      : spending ? (spending.amount === m.amount ? 'In your spending' : `In your spending as ${formatMoney(spending.amount)}`)
      : m.state === 'asked' ? 'Answer in Telegram'
      : m.state === 'skipped' ? 'Not counted, as you answered' : 'Removed from your spending';
    const full = { ...row, type, amount: m.amount, name: spending?.shop || spending?.note || m.note || app, spending, status, check: type === 'out' && (spending ? spending.amount !== m.amount : m.state === 'asked') };
    rows.push(full);
    byId.set(m.id, full);
    if (spending) counted.set(spending.id, full);
  }
  const known = new Set(movements.map((m) => m.spending?.id));
  const answered = new Set(movements.flatMap((m) => [m.twin, m.gap_spending]));
  // The same amount, logged by hand soon after its notification was saved.
  const repeated = (s) => !answered.has(s.id) && movements.some((m) => m.state === 'saved' && !m.twin && m.spending && m.amount === s.amount && dayOf(m.created_at) === s.spent_on
    && new Date(s.created_at) > new Date(m.created_at) && new Date(s.created_at) - new Date(m.created_at) < 2 * 3600e3);
  for (const s of spendings) {
    if (known.has(s.id)) continue;
    const check = twice.has(s.id) || repeated(s);
    rows.push({ id: s.id, at: s.created_at, day: s.spent_on, app: null, apps: [], type: 'out', amount: s.amount, name: s.shop || s.note, spending: s, status: check ? 'Logged by you, may be counted twice' : 'Logged by you', check });
  }
  // Rows of one day keep the bank's order, which can differ from the arrival.
  const order = new Map(rows.map((r, i) => [r, i]));
  rows.sort((a, b) => (a.day === b.day ? (a.app && b.app ? order.get(b) - order.get(a) : a.at < b.at ? 1 : -1) : a.day < b.day ? 1 : -1));
  const total = (type) => rows.filter((r) => r.type === type).reduce((sum, r) => sum + r.amount, 0);
  return { rows, in: total('in'), out: total('out') };
}
