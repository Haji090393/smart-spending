// Turns the text read from a receipt, a payment screenshot or a transaction
// list into spending details, using fixed rules.
import { plain } from './money.js';

const AMOUNT = /([-–]\s?)?(?<![\d.,/:])(\d{1,3}(?:[.,]\d{3})+|\d{4,9}(?=\s?(?:d|vnd)\b))(?![\d/:]|[.,]\d)/g;
const TOTALS = [
  /tong (tien |cong )?(can )?thanh toan|khach (phai|can) tra|phai thanh toan|grand total/,
  /tong cong|tong tien(?! hang)|tong so tien|\btotal\b/,
  /so tien|thanh toan|thanh tien|tong tien hang|^tong\b/,
];
const IGNORE = /tien mat|tien thua|tien thoi|tra lai|khach dua|tien khach|so du|\bvat\b|\bthue\b|\bphi\b|hotline|\bmst\b|ma so thue|dien thoai|\bsdt\b|\btel\b|tich diem|\bdiem\b|cash|change|balance|\bfee\b/;
const DISCOUNT = /giam gia|khuyen mai|chiet khau|discount|voucher/;
const PAYEE = /^(ten )?(nguoi nhan|nguoi thu huong|don vi thu huong|chu tai khoan nhan|den tai khoan|cua hang|nha cung cap|recipient|merchant|to)\s*(:|$)/;
const MESSAGE = /^(noi dung( chuyen khoan| giao dich| chuyen tien)?|loi nhan|tin nhan|ghi chu|message|description)\s*(:|$)/;
const NOT_A_SHOP = /hoa don|phieu|giao dich|thanh cong|chuyen (tien|khoan)|ngay|receipt|invoice|successful|bien lai|lich su/;
const SURE = 70;

const letters = (text) => (text.match(/\p{L}/gu) ?? []).length;

function amountsIn(line) {
  return [...line.plain.matchAll(AMOUNT)]
    .map((m) => ({ value: Number(m[2].replace(/[.,]/g, '')), minus: Boolean(m[1]), index: m.index }))
    .filter((a) => a.value > 0 && a.value < 1e10);
}

function findDate(lines, today) {
  for (const { plain: text } of lines) {
    let parts = null;
    let m = text.match(/\b(\d{4})-(\d{1,2})-(\d{1,2})\b/);
    if (m) parts = [m[1], m[2], m[3]];
    m = !parts && text.match(/\b(\d{1,2})[/.-](\d{1,2})[/.-](\d{4}|\d{2})\b/);
    if (m) parts = [m[3].length === 2 ? `20${m[3]}` : m[3], m[2], m[1]];
    m = !parts && text.match(/(\d{1,2}) thang (\d{1,2}),? (?:nam )?(\d{4})/);
    if (m) parts = [m[3], m[2], m[1]];
    if (!parts) continue;
    const [y, mo, d] = parts.map(Number);
    const real = new Date(y, mo - 1, d);
    if (real.getMonth() !== mo - 1 || real.getDate() !== d) continue;
    const day = `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    // A future or very old date is a misreading or an expiry date.
    if (day <= today && y >= Number(today.slice(0, 4)) - 2) return day;
  }
  return null;
}

// The value beside a heading such as "Người nhận", or on the line below it.
function valueOf(lines, heading) {
  const i = lines.findIndex((l) => heading.test(l.plain));
  if (i < 0) return '';
  const colon = lines[i].text.indexOf(':');
  const beside = colon >= 0 ? lines[i].text.slice(colon + 1).trim() : '';
  return beside || lines[i + 1]?.text || '';
}

const itemName = (text) => text.replace(/^\s*\d{1,2}[.)]\s+/, '').replace(/[\s|]+(x\s?)?\d{0,3}(\s?x)?[\s|]*$/i, '').trim();

// rawLines: [{ text, confidence }]. Returns { kind, shop, note, date, total,
// items: [{ name, amount }], doubts }, where doubts can hold 'total', 'date',
// 'sum' (the items don't add up) and 'blurry'.
export function readReceipt(rawLines, today) {
  const lines = rawLines
    .map((l) => ({ text: l.text.replace(/\s+/g, ' ').trim(), confidence: l.confidence ?? 100 }))
    .filter((l) => l.text)
    // The accent-free copy keeps its length, so positions match the original.
    .map((l) => { const text = l.text.normalize('NFC'); return { ...l, text, plain: plain(text) }; });
  lines.forEach((l) => { l.amounts = amountsIn(l); });

  const doubts = [];
  const date = findDate(lines, today);
  if (!date) doubts.push('date');

  let total = null;
  let totalAt = lines.length;
  let totalLine = null;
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
      break search;
    }
  }

  // A transaction list: several amounts with a minus sign and no total.
  const spent = lines.filter((l) => l.amounts.some((a) => a.minus) && !IGNORE.test(l.plain));
  if (total === null && spent.length > 1) {
    const items = spent.map((line) => {
      const amount = line.amounts.find((a) => a.minus);
      const before = line.text.slice(0, amount.index).trim();
      const above = lines[lines.indexOf(line) - 1];
      return { name: letters(before) > 1 ? before : above && !above.amounts.length ? above.text : '', amount: amount.value };
    });
    if (spent.some((l) => l.confidence < SURE)) doubts.push('blurry');
    return { kind: 'list', shop: '', note: '', date, total: items.reduce((s, i) => s + i.amount, 0), items, doubts };
  }

  const payee = valueOf(lines, PAYEE);
  const items = [];
  let discount = 0;
  const used = [];
  if (!payee && totalAt < lines.length) {
    for (let i = 0; i < totalAt; i += 1) {
      const line = lines[i];
      if (!line.amounts.length || IGNORE.test(line.plain) || TOTALS.some((t) => t.test(line.plain))) continue;
      const amount = line.amounts.at(-1).value;
      used.push(line);
      if (DISCOUNT.test(line.plain)) { discount += amount; continue; }
      let name = itemName(line.text.slice(0, line.amounts[0].index));
      const above = lines[i - 1];
      if (letters(name) < 2 && above && !above.amounts.length) name = above.text;
      items.push({ name, amount });
    }
  }

  const sum = items.reduce((s, i) => s + i.amount, 0) - discount;
  if (total === null) {
    const candidates = lines
      .filter((l) => !IGNORE.test(l.plain))
      .flatMap((l) => l.amounts.map((a) => ({ value: a.value, line: l })))
      .sort((a, b) => b.value - a.value);
    if (candidates.length) { total = candidates[0].value; totalLine = candidates[0].line; }
    if (!candidates.length || (candidates.length > 1 && !payee)) doubts.push('total');
  } else if (items.length && sum !== total) {
    doubts.push('sum');
  }
  if ([totalLine, ...used].some((l) => l && l.confidence < SURE)) doubts.push('blurry');

  const shop = payee || lines.find((l) => letters(l.text) >= 3 && !l.amounts.length && !NOT_A_SHOP.test(l.plain))?.text || '';
  return {
    kind: items.length ? 'receipt' : 'payment',
    shop: shop.replace(/[\s|~_-]+$/, '').slice(0, 120), note: valueOf(lines, MESSAGE).slice(0, 500),
    date, total, items, itemsTotal: sum, doubts,
  };
}

const COST = { total: 4, sum: 2, date: 1, blurry: 0 };

// Several readings of one image: keeps the most complete one. Its money is
// trusted when the items add up to the total or another reading agrees, and
// is marked as 'blurry' otherwise.
export function bestReading(readings, today) {
  const cost = (r) => r.doubts.reduce((s, d) => s + COST[d], 0);
  const money = (r) => (r.kind === 'list' ? r.items.map((i) => i.amount).join() : String(r.total));
  const results = readings.map((lines) => readReceipt(lines, today));
  const best = results.reduce((a, b) => (cost(b) < cost(a) ? b : a));
  const addsUp = best.kind === 'receipt' && best.items.length > 1 && !best.doubts.includes('sum') && !best.doubts.includes('total');
  const agreed = best.total !== null && results.some((r) => r !== best && money(r) === money(best));
  const doubts = best.doubts.filter((d) => d !== 'blurry');
  if (!addsUp && !agreed) doubts.push('blurry');
  return { ...best, doubts };
}
