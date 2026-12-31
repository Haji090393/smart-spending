// Reads the text of a bank, ride or e-wallet notification with fixed rules,
// and lists the money that moved. Shared by the app and the Telegram bot.
import { formatMoney, plain } from './money.js';

// Known apps, by the name or the identifier the phone sends. A bank's
// notification can name the app that was paid: Moca is Grab's payment service.
const APPS = [
  { key: 'techcombank', name: 'Techcombank', bank: true, is: /techcombank|\btcb\b/ },
  { key: 'msb', name: 'MSB', bank: true, is: /\bmsb\b/ },
  { key: 'grab', name: 'Grab', is: /grab/, named: /\bmoca\b|\bgrab/ },
  {
    key: 'be',
    name: 'Be',
    is: /^be\b|\bbe group\b|\bbegroup\b|xyz\.be\b/,
    named: /\bbe group\b|\bbegroup\b|\bbe ?(food|bike|car)\b/,
  },
  { key: 'greensm', name: 'Green SM', is: /(green|xanh) ?sm/, named: /(green|xanh) ?sm\b/ },
  { key: 'shopee', name: 'Shopee', is: /shopee/, named: /\bshopee/ },
  { key: 'tiktok', name: 'TikTok Shop', is: /tiktok/, named: /\btiktok/ },
  { key: 'momo', name: 'MoMo', is: /momo/, named: /\bmomo\b/ },
];
const KNOWN_FORMAT = new Set(['techcombank', 'grab']);

// Subscriptions, by the name on a card charge. A store such as Apple bills for
// many services, so its name alone doesn't say which one it was.
export const SERVICES = [
  { name: 'ChatGPT', is: /\bopenai\b|\bchatgpt\b/ },
  { name: 'Claude', is: /\banthropic\b|\bclaude\b/ },
  { name: 'iCloud', is: /\bicloud\b/ },
  { name: 'Google One', is: /google ?\*? ?(one|storage|photos)\b/ },
  { name: 'YouTube Premium', is: /google ?\*? ?youtube|\byoutube ?premium\b/ },
  { name: 'Netflix', is: /\bnetflix\b/ },
  { name: 'Spotify', is: /\bspotify\b/ },
  { name: 'Apple', store: true, is: /apple\.com|itunes\.com|\bapple services\b/ },
  { name: 'Google', store: true, is: /\bgoogle ?\*|\bgoogle ?play\b/ },
];
export const STORES = SERVICES.filter((s) => s.store).map((s) => s.name);

const NUMBER = String.raw`(\d{1,3}(?:[.,]\d{3})+|\d+)(?:[.,]\d{2})?(?![\d]|[.,]\d)`;
const MONEY = String.raw`(?:(?:\bvnd|\bd)\s*${NUMBER}|(?<![\d.,])${NUMBER}\s*(?:vnd|d)\b)`;
const SIGNED = new RegExp(String.raw`(?<![\p{L}\d])([+-])\s*${MONEY}`, 'u');
const UNSIGNED = new RegExp(MONEY, 'gu');
const toNumber = (text) => Number(text.replace(/[.,]/g, ''));

const CODE = /\botp\b|ma xac (thuc|nhan)|mat khau|verification code|passcode|security code/;
// Money that came back, in the shop's own words or in the bank's description.
const RETURNED = /\bhoan (tra|tien|lai)\b|\brefund|\breversal\b/;
const CASHBACK = /\bshopback\b|\bcash ?back\b/;
const NOT_CHARGED = /on hold|tam giu|khong thanh cong|that bai|payment failed|declined|da (bi )?huy/;
const REFUND =
  /(has been|was|been) refunded|da (duoc )?hoan (tien|tra|lai|\d)|refund (of|successful|issued|completed)|hoan (tien|tra)[^\n]{0,40}thanh cong/;
const PROMOTION =
  /uu dai|khuyen mai|giam (gia|ngay|den|toi)|voucher|promo|discount|\boff\b|cashback|tang ngay|chi tu/;
const CHARGED =
  /(has been|was|been) charged|da (thanh toan|tru|bi tru)|thanh toan thanh cong|payment (of|successful)|\bpaid\b|ghi no|debited/;
const RECEIVED = /ghi co|nhan duoc|credited|\breceived\b/;
const TOP_UP = /nap (tien )?(vao )?(vi|momo|zalopay|shopeepay)|cash ?in|top ?up/;
const FOOD = { grab: 'GrabFood', be: 'beFood', shopee: 'ShopeeFood' };
const WITHDRAWN = /\brut tien\b|\batm (wdl|withdrawal)\b|cash withdrawal/;
const DEPOSITED = /\bnop tien mat\b|\bnop tien (tai|qua) (atm|cdm)\b|\bcdm\b|cash deposit/;

export const appOf = (text) => {
  const words = plain(text);
  const known = APPS.find((a) => a.is.test(words));
  return (
    known ?? {
      key: words.replace(/[^a-z0-9]+/g, '-').slice(0, 40) || 'unknown',
      name:
        String(text ?? '')
          .trim()
          .slice(0, 40) || 'Another app',
    }
  );
};

// What a bank wrote about a payment, without account, card and order numbers.
function description(lines) {
  const balance = lines.findIndex((l) => /so du|\bsd\b|balance/.test(plain(l)));
  const labelled = lines
    .map((l) => l.match(/(?:n[oộ]i dung|\bND|description)\s*:\s*(.+)$/iu)?.[1])
    .find(Boolean);
  const text = labelled ?? (balance >= 0 ? lines.slice(balance + 1).join(' ') : '');
  return text
    .replace(/[\p{L}\p{N}]*\d[\d.*x/:-]{5,}[\p{L}\p{N}]*/gu, ' ')
    .replace(/\s+/g, ' ')
    .replace(/[\s\-.]*(mã tham chiếu|ma tham chieu)[\s:\-.]*$/i, '')
    .replace(/^[\s\-.]+|[\s\-.]+$/g, '')
    .slice(0, 120);
}

// The balance after the movement, and the last digits of the account.
function bankState(words) {
  const balance = words.match(
    /(?:so du|\bsd|balance)[^\d\n-]{0,15}(-?)(\d{1,3}(?:[.,]\d{3})+|\d+)(?:[.,]\d{2})?(?!\d)/,
  );
  const account = words.match(/(?:tai khoan|\btk|account)[^\d\n]{0,8}([\dx*.]*\d{3,4})\b/);
  return {
    balance: balance ? toNumber(balance[2]) * (balance[1] ? -1 : 1) : null,
    account: account ? account[1].replace(/\D/g, '').slice(-4) : null,
    // Other account numbers, which can show a transfer between own accounts.
    mentions: [...words.matchAll(/(?<![\p{L}\d.*\/:-])\d{8,16}(?![\p{L}\d.*\/:-])/gu)]
      .map((m) => m[0].slice(-4))
      .filter((m) => m !== account?.[1].replace(/\D/g, '').slice(-4)),
  };
}

// The notification as shown to the person in Telegram. Login codes are left
// out, and account and phone numbers keep only their last 4 digits.
export function showNotification({ title, subtitle, text }) {
  const all = [title, subtitle, text]
    .map((part) => String(part ?? '').trim())
    .filter(Boolean)
    .join('\n');
  if (CODE.test(plain(all))) return '(It has a login code or password, so its text is hidden.)';
  return all.replace(/\d{4,}(?=\d{4}(?!\d))/g, '…').slice(0, 800);
}

// Returns { kind, app, amount, note, names, topUp, cash }. kind is 'out' (money
// spent), 'in' (money received), 'unsure' (looks like a payment, but can't be
// read) or 'ignore'. names lists the apps that the text says were paid. cash
// is true for money taken out as cash, or put in. returned is 'refund' or
// 'cashback' for money that came back. A bank also gives its balance and account.
export function readPayment({ app: source, title, subtitle, text }) {
  const app = appOf(source);
  const lines = [title, subtitle, text]
    .flatMap((part) =>
      String(part ?? '')
        .normalize('NFC')
        .split('\n'),
    )
    .map((l) => l.trim())
    .filter(Boolean);
  const words = plain(lines.join('\n')).replace(/₫/g, 'd').replace(/[−–]/g, '-');
  const named = APPS.filter((a) => a.key !== app.key && a.named?.test(words));
  const result = {
    app,
    kind: 'ignore',
    amount: null,
    note: '',
    names: named.map((a) => a.key),
    topUp: false,
    cash: false,
    returned: null,
    ...(app.bank && bankState(words)),
  };
  const signed = words.match(SIGNED);
  // A bank that writes the new balance did move the money, whatever the
  // description says, such as a refund for a cancelled order.
  // A shop that already gave the money back says so beside the cancelled order.
  const moved = (signed && result.balance != null) || (!app.bank && REFUND.test(words));
  if (CODE.test(words) || (NOT_CHARGED.test(words) && !moved)) return result;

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
  if (result.kind === 'in') {
    const note = description(lines);
    // Only a bank's description says what it was. Its other lines don't.
    const said = app.bank ? plain(note) : words;
    result.cash = DEPOSITED.test(said);
    if (!result.cash)
      result.returned = CASHBACK.test(said)
        ? 'cashback'
        : RETURNED.test(said) || (!app.bank && REFUND.test(said))
          ? 'refund'
          : null;
    return { ...result, note: result.cash ? 'Cash deposit' : note };
  }
  const food = words.match(/\b(grab|be|shopee) ?food\b/);
  if (food && !app.bank) result.note = FOOD[food[1]];
  else if (['grab', 'be', 'greensm'].includes(app.key))
    result.note = /\bride\b|\bdriver\b|chuyen (xe|di)|tai xe/.test(words) ? `${app.name} ride` : app.name;
  else if (app.bank) {
    result.topUp = TOP_UP.test(words);
    result.cash = !result.topUp && WITHDRAWN.test(words);
    const service = SERVICES.find((s) => s.is.test(words));
    result.note = result.cash
      ? 'Cash withdrawal'
      : (!result.topUp && ((food && FOOD[food[1]]) || named[0]?.name || service?.name)) ||
        description(lines) ||
        app.name;
  } else result.note = app.name;
  return result;
}

// What was paid. amount is only the person's own share, owed is the part that
// friends pay back, and refunded what the shop gave back.
export const paidOf = (spending) => spending.amount + (spending.owed ?? 0) + (spending.refunded ?? 0);

// Money in and out, newest first. movements come from the database view of that
// name. spendings adds what was logged by hand, and what notifications saved.
// dayOf turns a time into a day. Each row has:
//   type      'out', 'in' or 'transfer' (between the person's own accounts)
//   counted   whether it is in the totals
//   apps      the apps whose notifications it matches
//   check     whether the notifications and the spending disagree
//   todo      what the person still has to look at, or ''
// isAside tells whether a spending is money set aside, which never counts.
export function moneyList(movements, spendings, dayOf, isAside = () => false) {
  const rows = [];
  const byId = new Map();
  const bySpending = new Map();
  const all = new Map(movements.map((m) => [m.id, m]));
  const spendingOf = new Map(spendings.map((s) => [s.id, s]));
  // Spending that a late notification counted again.
  const twice = new Set(
    movements
      .filter(
        (m) =>
          m.gap_spending &&
          spendingOf.has(m.gap_spending) &&
          paidOf(spendingOf.get(m.gap_spending)) !== -m.gap,
      )
      .map((m) => m.gap_spending),
  );
  for (const m of [...movements].sort((a, b) => (a.placed_at < b.placed_at ? -1 : 1))) {
    const app = appOf(m.app).name;
    const row = {
      id: m.id,
      movement: m.id,
      at: m.created_at,
      day: dayOf(m.created_at),
      apps: [app],
      spending: null,
      counted: false,
      check: false,
      status: '',
    };
    if (m.gap && !m.gap_spending) {
      rows.push({
        ...row,
        id: `gap-${m.id}`,
        movement: null,
        type: m.gap > 0 ? 'in' : 'out',
        amount: Math.abs(m.gap),
        name: 'Missing',
        status: 'No notification arrived',
        check: true,
      });
    }
    if (m.cash && m.state === 'transfer') {
      rows.push({
        ...row,
        type: 'transfer',
        amount: m.amount,
        cash: true,
        name: m.incoming ? 'Cash deposit' : 'Cash withdrawal',
        status: m.incoming ? 'From your pocket' : 'Now in your pocket',
      });
      continue;
    }
    if (m.state === 'transfer') {
      const other = all.get(m.twin);
      if (byId.has(m.twin)) continue; // listed with its other side
      const [from, to] = m.incoming ? [other, m] : [m, other];
      const names = [from, to].map((x) => x && appOf(x.app).name);
      rows.push(
        byId
          .set(m.id, {
            ...row,
            apps: names.filter(Boolean),
            type: 'transfer',
            amount: m.amount,
            name: `${names[0] ?? 'Your account'} to ${names[1] ?? 'your account'}`,
            status: 'Between your accounts',
          })
          .get(m.id),
      );
      continue;
    }
    if (m.incoming) {
      // The shop's app and the bank told the same refund.
      if (m.state === 'same') {
        const first = byId.get(m.twin);
        if (first && !first.apps.includes(app)) first.apps.push(app);
        continue;
      }
      // What friends pay back is not income, and neither is money that a shop
      // gives back.
      const back = m.paid_back ?? 0;
      const refunded = m.refunded ?? 0;
      const ask = m.returned === 'refund' && !m.settled;
      const full = {
        ...row,
        type: 'in',
        amount: m.amount - back - refunded,
        full: m.amount,
        back,
        refunded,
        returned: m.returned ?? null,
        name: m.note || app,
        counted: !m.returned && m.amount > back + refunded,
        check: ask,
        status: [
          back > 0 && `${formatMoney(back)} paid back for ${m.paid_for || 'a bill'}`,
          refunded > 0 && `Refund for ${m.refund_for || 'a spending'}`,
          ask && 'Refund for which spending?',
          !ask &&
            !refunded &&
            { refund: 'Refund, not counted', cashback: 'Cashback, not counted' }[m.returned],
        ]
          .filter(Boolean)
          .join(', '),
      };
      rows.push(full);
      byId.set(m.id, full);
      continue;
    }
    // Two apps announced the same payment, so it is listed once.
    const first = byId.get(m.twin) ?? (m.spending && bySpending.get(m.spending.id));
    if (first?.type === 'out' && (m.state === 'same' || m.state === 'skipped')) {
      if (!first.apps.includes(app)) first.apps.push(app);
      continue;
    }
    const s = m.spending;
    const status = s
      ? paidOf(s) === m.amount
        ? ''
        : `${app} says ${formatMoney(m.amount)}`
      : m.state === 'asked'
        ? 'Answer in Telegram'
        : m.state === 'skipped'
          ? 'Not counted, as you answered'
          : 'Removed from your spending';
    // It keeps the day the person chose for it.
    const full = {
      ...row,
      day: s?.spent_on ?? row.day,
      type: 'out',
      amount: s?.amount ?? m.amount,
      name: s?.shop || s?.note || m.note || app,
      spending: s,
      counted: Boolean(s),
      status,
      check: s ? paidOf(s) !== m.amount : m.state === 'asked',
    };
    rows.push(full);
    byId.set(m.id, full);
    if (s) bySpending.set(s.id, full);
  }
  const answered = new Set(movements.flatMap((m) => [m.twin, m.gap_spending]));
  // The same amount, logged by hand soon after its notification was saved.
  const repeated = (s) =>
    !answered.has(s.id) &&
    movements.some(
      (m) =>
        m.state === 'saved' &&
        !m.twin &&
        m.spending &&
        m.amount === paidOf(s) &&
        dayOf(m.created_at) === s.spent_on &&
        new Date(s.created_at) > new Date(m.created_at) &&
        new Date(s.created_at) - new Date(m.created_at) < 2 * 3600e3,
    );
  for (const s of spendings) {
    if (bySpending.has(s.id)) continue;
    const check = twice.has(s.id) || repeated(s);
    rows.push({
      id: s.id,
      movement: null,
      at: s.created_at,
      day: s.spent_on,
      apps: [],
      type: 'out',
      amount: s.amount,
      name: s.shop || s.note,
      spending: s,
      counted: true,
      status: check ? 'May be counted twice' : '',
      check,
    });
  }
  // Rows of one day keep the bank's order, which can differ from the arrival.
  const order = new Map(rows.map((r, i) => [r, i]));
  rows.sort((a, b) =>
    a.day === b.day
      ? a.apps.length && b.apps.length
        ? order.get(b) - order.get(a)
        : a.at < b.at
          ? 1
          : -1
      : a.day < b.day
        ? 1
        : -1,
  );
  for (const r of rows) {
    const s = r.spending;
    if (s && isAside(s)) Object.assign(r, { counted: false, aside: true, status: r.status || 'Set aside' });
    if (s && !r.status)
      r.status = [
        s.owed > 0 && `Your share of ${formatMoney(paidOf(s))}`,
        s.refunded > 0 && `${formatMoney(s.refunded)} of ${formatMoney(paidOf(s))} refunded`,
      ]
        .filter(Boolean)
        .join(', ');
    // Nothing is left to look at once the person said it is right.
    if (s?.checked) r.check = false;
    r.todo = r.check
      ? r.status
      : !s || s.checked
        ? ''
        : !s.label_id
          ? 'Needs a label'
          : s.guessed
            ? 'Is this label right?'
            : '';
  }
  const total = (type) =>
    rows.filter((r) => r.type === type && r.counted).reduce((sum, r) => sum + r.amount, 0);
  return { rows, in: total('in'), out: total('out') };
}

// The spending, the gaps and the refunds that still need the person.
export const toCheck = (rows) => rows.filter((r) => r.todo && (r.type !== 'in' || r.movement));

// The newest balance of each account, and what they add up to with the cash.
// Cash that was never counted is only a guess, so it is left out.
export function balancesOf(movements, cash = null) {
  const newest = new Map();
  for (const m of [...movements].sort((a, b) => (a.placed_at < b.placed_at ? -1 : 1))) {
    if (m.balance !== null && m.balance !== undefined)
      newest.set(`${m.name ? 'own' : 'bank'} ${m.app} ${m.account}`, {
        name: m.name ?? `${appOf(m.app).name}${m.account ? ` …${m.account}` : ''}`,
        app: m.app,
        account: m.account ?? null,
        manual: Boolean(m.name), // it has no notifications
        entered: Boolean(m.entered), // the person typed this balance
        balance: m.balance,
        at: m.created_at,
      });
  }
  const accounts = [...newest.values()].sort((a, b) => b.balance - a.balance);
  return { accounts, total: accounts.reduce((sum, a) => sum + a.balance, cash?.counted ? cash.amount : 0) };
}
