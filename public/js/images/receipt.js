// Turns the text read from a receipt, a payment screenshot or a transaction
// list into spending details, using fixed rules.
import { daysBetween } from '../shared/dates.js';
import { plain } from '../shared/money.js';

// 45.000 and 1,250,000, or plain digits beside a currency. The reader can put
// a space beside a separator, and can take a small raised đ for a 5 or an 8.
const AMOUNT =
  /([-–−]\s?[d₫]?\s?)?(?<![\d.,/:])(?!0)(\d{1,3}(?:[.,]\d{3})+(?=[58]?(?!\d))|\d{1,3}(?:\s?[.,]\d{3}|[.,]\s?\d{3})*(?:\s[.,]|[.,]\s)\d\d[09]|(?<=vnd ?)\d{4,9}|\d{4,9}(?=\s?(?:d|vnd)\b))(?![/:]|[.,]?\d{2}|[.,]\d)/g;
const TOTALS = [
  /tong (tien |cong )?(can )?thanh toan|(khach|tien) (phai|can) tra|phai (thanh toan|t\.? ?toan)|grand total/,
  /tong cong|tong tien(?! hang)|tong so tien|(?<!sub ?)\btotal\b/,
  /so tien|thanh toan|thanh tien|tong tien hang|^tong\b/,
];
const IGNORE =
  /tien mat|tien thua|tien thoi|tra lai|thoi lai|khach (dua|tra)|tien khach|so du|\bvat\b|\bthue\b|\bphi\b|hotline|\bmst\b|ma so thue|dien thoai|\bs?dt\b|\btel\b|tich diem|\bdiem\b|cash|change|balance|\bfee\b|\bship\b/;
const EXTRA = /\bvat\b|\bthue\b|\bphi\b|\bfee\b|\btax\b|\bship\b/;
const SUBTOTAL = /tam tinh|sub ?total|^(tong|cong)\b/;
const DISCOUNT = /giam gia|khuyen mai|chiet khau|uu dai|discount|voucher/;
const PAID = /thanh cong|ma giao dich|nguon tien|tai khoan (nguon|thu huong)|successful|transaction id/;
const PAYEE =
  /^(ten )?(nguoi nhan(?! hang)|nguoi thu huong|don vi thu huong|chu tai khoan nhan|den tai khoan|cua hang|nha cung cap|recipient|merchant|to(?=\s*(:|$)))/;
const PAID_TO =
  /^(thanh toan|chuyen tien|chuyen khoan)( cho| toi| den| tai)? (?=\p{Lu}{2})|^(thanh toan|chuyen tien|chuyen khoan) (cho|toi|den|tai) |^(toi|den) (?=\p{Lu}{2})/u;
const MESSAGE =
  /^(noi dung(?! hang)( chuyen khoan| giao dich| chuyen tien| thanh toan)?|loi nhan|tin nhan|ghi chu|message|description)/;
const NOT_A_SHOP =
  /hoa don|phieu|bien nhan|giao dich|thanh cong|chuyen (tien|khoan)|thanh toan|ngay|receipt|invoice|successful|bien lai|lich su|thong (tin|bao)|chi tiet|dia chi|\badd\b|\bs?dt\b|\btel\b|hotline|cam on|quy khach|cong hoa xa hoi|doc lap|https?|www|\d:\d\d|^(ban|quay|so)\b/;
const HEADER = /^(ten|mat) (mon|hang)|\bd\.? ?gia\b|don gia|\bsl\b|^(thanh )?tien$|^thanh$/;
const SURE = 70;

const letters = (text) => (text.match(/\p{L}/gu) ?? []).length;
const trim = (text) => text.replace(/^[^\p{L}\p{N}(]+|[\s|~_:;,.\-–—“”„"'‘’]+$/gu, '');

function amountsIn(line) {
  return [...line.plain.matchAll(AMOUNT)]
    .map((m) => ({
      value: Number(m[2].replace(/[\s.,]/g, '')),
      minus: Boolean(m[1]),
      index: m.index,
      end: m.index + m[0].length,
    }))
    .filter((a) => a.value > 0 && a.value < 1e10);
}

const DATES = [
  [/\b(\d{4})-(\d{1,2})-(\d{1,2})\b/, [1, 2, 3]],
  [/\b(\d{1,2})[/.-]\s?(\d{1,2})(?:\s?[/.-]\s?|\s)(\d{4}|\d{2}(?!\d|:))\b/, [3, 2, 1]],
  [/\b(\d{1,2}) ?(?:thang|thg|th)\.? ?(\d{1,2}),? ?(?:nam )?(\d{4})/, [3, 2, 1]],
];
function findDate(lines, today) {
  // A date can also run over the end of a line.
  const clear = lines.filter((l) => l.confidence >= 50);
  const texts = [...clear.map((l) => l.plain), ...clear.slice(1).map((l, i) => clear[i].plain + l.plain)];
  for (const text of texts) {
    for (const [pattern, order] of DATES) {
      const m = text.match(pattern);
      if (!m) continue;
      const [y, mo, d] = order.map((i) => Number(m[i])).map((n, i) => (i === 0 && n < 100 ? 2000 + n : n));
      const real = new Date(y, mo - 1, d);
      if (real.getMonth() !== mo - 1 || real.getDate() !== d) continue;
      const day = `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
      // A future or very old date is a misreading or an expiry date.
      if (day <= today && y >= Number(today.slice(0, 4)) - 2) return day;
    }
  }
  return null;
}

// The value beside a heading such as "Người nhận", or on the line below it.
// Without a colon this needs loose, because "Cửa hàng Mẫu" can be a name.
function valueOf(lines, heading, loose) {
  for (const [i, line] of lines.entries()) {
    const m = line.plain.match(heading);
    if (!m) continue;
    const rest = line.text.slice(m[0].length);
    if (/^\s*:/.test(rest) || !rest.trim() || (loose && /^\s/.test(rest))) {
      const below = lines[i + 1];
      const from = trim(rest)
        ? { ...line, text: trim(rest) }
        : below && !PAYEE.test(below.plain) && !MESSAGE.test(below.plain)
          ? below
          : null;
      if (from && from.confidence >= 50 && letters(from.text) > 1) return from.text;
    }
  }
  return '';
}

const itemName = (text) =>
  trim(text.replace(/^\s*\d{1,2}[.)]\s+/, '').replace(/[\s|]+(x\s?)?\d{0,3}(\s?x)?[\s|]*$/i, ''));

// The last amount of an item's line. When unit price times quantity gives
// nearly the same number, the rounder of the two is the one read correctly.
function itemAmount(line) {
  const last = line.amounts.at(-1);
  const unit = line.amounts.at(-2);
  // The quantity is between the two amounts, or just before both.
  const count =
    unit &&
    Number(
      (line.plain.slice(unit.end, last.index).match(/\d{1,3}/) ??
        line.plain.slice(0, unit.index).match(/(?<=\s|^)\d{1,3}(?=\s*$)/))?.[0],
    );
  if (!count) return last.value;
  const product = String(unit.value * count);
  const read = String(last.value);
  const wrong = [...product].filter((digit, i) => digit !== read[i]).length;
  const zeros = (text) => text.match(/0*$/)[0].length;
  return product.length === read.length && wrong <= 2 && zeros(product) > zeros(read)
    ? Number(product)
    : last.value;
}

function readItems(lines) {
  const found = { items: [], used: [], discount: 0, extras: [], subtotals: [] };
  let waiting = []; // lines without an amount, which can start the next name
  let table = false;
  for (const line of lines) {
    if (line.amounts.length) {
      const amount = itemAmount(line);
      if (DISCOUNT.test(line.plain)) found.discount += amount;
      else if (EXTRA.test(line.plain)) found.extras.push(amount);
      else if (SUBTOTAL.test(line.plain) || TOTALS.some((t) => t.test(line.plain)))
        found.subtotals.push(amount);
      else if (!IGNORE.test(line.plain)) {
        const own = itemName(line.text.slice(0, line.amounts[0].index));
        const above =
          table || found.items.length
            ? waiting
            : letters(own) < 2 || /^\p{Ll}/u.test(own)
              ? waiting.slice(-1)
              : [];
        found.items.push({
          name: [...above, letters(own) > 1 ? own : ''].filter(Boolean).join(' ').slice(0, 120),
          amount,
        });
        found.used.push(line);
      }
      waiting = [];
    } else if (HEADER.test(line.plain)) {
      table = true;
      waiting = [];
    } else if (found.items.length && /^[(+*]/.test(line.text)) {
      found.items.at(-1).name += ` ${trim(line.text)}`;
    } else if (letters(line.text) > 1 && line.confidence >= 45) waiting.push(trim(line.text));
  }
  return found;
}

// rawLines: [{ text, confidence }]. Returns { kind, shop, note, date, total,
// items: [{ name, amount }], itemsTotal, doubts }, where doubts can hold
// 'total', 'date', 'sum' (the items don't add up), 'days' (a list covers
// several days) and 'blurry'.
function read(rawLines, today) {
  const lines = rawLines
    .map((l) => ({ text: l.text.replace(/\s+/g, ' ').trim(), confidence: l.confidence ?? 100 }))
    .filter((l) => l.text && l.confidence >= 15)
    // The accent-free copy keeps its length, so positions match the original.
    .map((l) => {
      const text =
        trim(l.text.normalize('NFC')) &&
        l.text.normalize('NFC').replace(/^[|“”„"'`.\s]+(?=[\p{L}\p{N}])/u, '');
      return { ...l, text, plain: plain(text) };
    })
    .filter((l) => l.text);
  lines.forEach((l) => {
    l.amounts = amountsIn(l);
  });

  const doubts = [];
  const date = findDate(lines, today);
  if (!date) doubts.push('date');

  let total = null;
  let totalAt = lines.length;
  let totalLine = null;
  let labelled = false;
  search: for (const pattern of TOTALS) {
    for (let i = lines.length - 1; i >= 0; i -= 1) {
      const line = lines[i];
      if (!pattern.test(line.plain) || IGNORE.test(line.plain)) continue;
      const next = lines[i + 1];
      const from = line.amounts.length ? line : next && letters(next.text) <= 4 ? next : null;
      if (!from?.amounts.length) continue;
      total = from.amounts.at(-1).value;
      totalAt = i;
      totalLine = from;
      labelled = true;
      break search;
    }
  }

  // A transaction list: several amounts with a minus sign and no total.
  const spent = lines.filter(
    (l) => l.amounts.some((a) => a.minus) && !DISCOUNT.test(l.plain) && !EXTRA.test(l.plain),
  );
  if (total === null && spent.length > 1) {
    const items = spent.map((line) => {
      const amount = line.amounts.find((a) => a.minus);
      const before = line.text.slice(0, amount.index).trim();
      const above = lines[lines.indexOf(line) - 1];
      return {
        name: letters(before) > 1 ? before : above && !above.amounts.length ? above.text : '',
        amount: amount.value,
      };
    });
    if (new Set(lines.map((l) => findDate([l], today)).filter(Boolean)).size > 1) doubts.push('days');
    if (spent.some((l) => l.confidence < SURE)) doubts.push('blurry');
    const all = items.reduce((s, i) => s + i.amount, 0);
    return {
      kind: 'list',
      shop: '',
      note: '',
      date,
      total: all,
      items,
      itemsTotal: all,
      doubts,
      labelled,
      fits: () => true,
    };
  }

  const paid = lines.some((l) => PAID.test(l.plain));
  let payee = valueOf(lines, PAYEE, paid);
  if (!payee && paid) {
    for (const line of lines) {
      // The capitals of the name are only in the original text.
      const m = [...line.plain]
        .map((c, i) => (/\p{Lu}/u.test(line.text[i]) ? c.toUpperCase() : c))
        .join('')
        .replace(/^\p{Lu}/u, (c) => c.toLowerCase())
        .match(PAID_TO);
      if (m && !NOT_A_SHOP.test(line.plain.slice(m[0].length))) {
        payee = trim(line.text.slice(m[0].length));
        break;
      }
    }
  }
  const { items, used, discount, extras, subtotals } =
    !payee && labelled
      ? readItems(lines.slice(0, totalAt))
      : { items: [], used: [], discount: 0, extras: [], subtotals: [] };

  // The items, with any of the fees and taxes, less a discount, give the
  // total. A printed subtotal that matches also shows the items are right.
  const gross = items.reduce((s, i) => s + i.amount, 0);
  const itemsTotal = gross - discount;
  const sums = extras
    .slice(0, 6)
    .reduce((all, extra) => [...all, ...all.map((s) => s + extra)], [itemsTotal]);
  const exact = (value) => sums.includes(value);
  const fits = (value) =>
    exact(value) || (subtotals.includes(gross) && value > gross * 0.5 && value < gross * 1.4);

  if (total === null) {
    const candidates = lines
      .flatMap((line) => line.amounts.map((a) => ({ ...a, line })))
      .filter(
        (a) =>
          !DISCOUNT.test(a.line.plain) &&
          !EXTRA.test(a.line.plain) &&
          (a.minus || !IGNORE.test(a.line.plain)),
      )
      .sort((a, b) => b.minus - a.minus || b.value - a.value);
    if (candidates.length) {
      total = candidates[0].value;
      totalLine = candidates[0].line;
    }
    if (!candidates.length || (candidates.length > 1 && !paid && !candidates[0].minus)) doubts.push('total');
  } else if (items.length && !fits(total)) {
    doubts.push('sum');
  }
  if ([totalLine, ...used].some((l) => l && l.confidence < SURE)) doubts.push('blurry');

  const name = (l) => trim(l.text.slice(0, l.plain.search(/cong hoa xa hoi|$/)));
  const title = lines.find(
    (l) =>
      l.confidence >= 55 &&
      !l.amounts.length &&
      letters(name(l)) >= 3 &&
      letters(name(l)) >= name(l).replace(/\s/g, '').length * 0.6 &&
      !NOT_A_SHOP.test(plain(name(l))),
  );
  return {
    kind: items.length ? 'receipt' : 'payment',
    shop: (payee || (title ? name(title) : '')).slice(0, 120),
    note: valueOf(lines, MESSAGE, paid).slice(0, 500),
    date,
    total,
    items,
    itemsTotal,
    doubts,
    labelled,
    exact,
    fits,
    sure: { shop: payee ? 2 : 1, note: 1 },
  };
}

const clean = ({ kind, shop, note, date, total, items, itemsTotal, doubts }) => ({
  kind,
  shop,
  note,
  date,
  total,
  items,
  itemsTotal,
  doubts,
});
export const readReceipt = (lines, today) => clean(read(lines, today));

// The value most readings give. weigh returns how much a reading counts.
function vote(results, valueIn, weigh, key = String) {
  const votes = new Map();
  for (const r of results) {
    const value = valueIn(r);
    if (value === null || value === '') continue;
    const same = votes.get(key(value)) ?? { value, count: 0, weight: 0 };
    same.count += 1;
    same.weight += weigh(r, value);
    votes.set(key(value), same);
  }
  return [...votes.values()].reduce((a, b) => (b.weight > a.weight ? b : a), {
    value: null,
    count: 0,
    weight: 0,
  });
}

// Some printers put a dot or a line in a zero, which then reads as a 9.
const zeroed = (n) => Math.floor(n / 1000) * 1000 + Number(String(n % 1000).replaceAll('9', '0'));

const COST = { total: 4, sum: 2, date: 1, blurry: 0, days: 0 };

// Several readings of one image, each of which can miss or misread something
// else. Every detail is the one most readings agree on. The money is trusted
// when the items add up to the total or two readings agree, and is marked as
// 'blurry' otherwise.
export function bestReading(readings, today) {
  const cost = (r) => r.doubts.reduce((s, d) => s + COST[d], 0);
  const cheapest = (list) => list.reduce((a, b) => (cost(b) < cost(a) ? b : a));
  const results = readings.map((lines) => read(lines, today));
  const lists = results.filter((r) => r.kind === 'list');
  // A date from the last month beats an older one, where a digit is misread.
  const recent = (day) => daysBetween(day, today) <= 31;
  const dates = vote(
    results,
    (r) => r.date,
    (_, day) => (recent(day) ? 10 : 1),
  );
  const date =
    dates.value && (recent(dates.value) || dates.count > 1 || results.length === 1) ? dates.value : null;

  if (lists.length * 2 > results.length) {
    const money = (r) => r.items.map((i) => i.amount).join();
    const { value, count } = vote(lists, money, () => 1);
    const best = cheapest(lists.filter((r) => money(r) === value));
    return {
      ...clean(best),
      date,
      doubts: [!date && 'date', best.doubts.includes('days') && 'days', count < 2 && 'blurry'].filter(
        Boolean,
      ),
    };
  }

  const others = results.filter((r) => r.kind !== 'list');
  const proves = (r, total) => r.items.length > 1 && r.fits(total);
  const voted = vote(
    others,
    (r) => r.total,
    (r, value) =>
      (r.labelled ? 2 : 1) + (value % 500 === 0 ? 0.5 : 0) + (others.some((o) => proves(o, value)) ? 3 : 0),
  );
  // Only trusts a repaired zero when the items then add up.
  const repaired = voted.value && zeroed(voted.value);
  const exact = (value) => others.some((r) => r.items.length > 1 && r.exact(value));
  const total = !exact(voted.value) && exact(repaired) ? repaired : voted.value;
  const { count } = voted;
  // The items come from a reading where they add up to that total.
  let fitting = others.filter((r) => proves(r, total));
  if (!fitting.length) {
    fitting = others
      .map((r) => {
        const items = r.items.map((i) => ({ ...i, amount: zeroed(i.amount) }));
        const itemsTotal = r.itemsTotal + items.reduce((s, i, n) => s + i.amount - r.items[n].amount, 0);
        return { ...r, items, itemsTotal, fits: (value) => value === itemsTotal };
      })
      .filter((r) => proves(r, total));
  }
  const best = cheapest(fitting.length ? fitting : others.filter((r) => r.total === total));
  const text = (field) =>
    vote(
      others,
      (r) => r[field],
      (r) => r.sure[field],
      (t) => plain(t).replace(/[^\p{L}\p{N}]/gu, ''),
    ).value ?? '';
  const doubts = [
    !date && 'date',
    !fitting.length &&
      others.filter((r) => r.total === total).every((r) => r.total === null || r.doubts.includes('total')) &&
      'total',
    best.items.length > 0 && !best.fits(total) && 'sum',
    !fitting.length && (total === null || count < 2) && 'blurry',
  ].filter(Boolean);
  return { ...clean(best), shop: text('shop'), note: text('note'), date, total, doubts };
}
