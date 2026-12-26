import test from 'node:test';
import assert from 'node:assert/strict';
import { formatMoney, parseAmount, parseQuick } from '../public/js/money.js';
import { suggestLabel, DEFAULT_LABELS } from '../public/js/labels.js';
import { bestReading, readReceipt } from '../public/js/receipt.js';
import { boughtSupplies, crossedLimits, eveningMessage } from '../public/js/alerts.js';
import { limitState, supplyStatus, weeklyReport } from '../public/js/report.js';
import { addMonths, weekStart } from '../public/js/dates.js';

const lines = (text, confidence = 95) => text.trim().split('\n').map((t) => ({ text: t, confidence }));
const TODAY = '2026-12-26';

test('amounts are read as people type them', () => {
  const cases = { '45k': 45000, '45K': 45000, '1tr2': 1200000, '1tr250': 1250000, '1.5tr': 1500000, '2,5k': 2500, '1.250k': 1250000, '35.500': 35500, '125,000đ': 125000, '125000 VND': 125000, 45: 45 };
  for (const [text, value] of Object.entries(cases)) assert.equal(parseAmount(text), value, text);
  for (const text of ['', 'abc', '0', '5kg', '1.2.3k', '-5']) assert.equal(parseAmount(text), null, text);
  assert.equal(formatMoney(1250000), '1.250.000đ');
});

test('quick text finds the amount and keeps the rest as the note', () => {
  assert.deepEqual(parseQuick('45k lunch'), { amount: 45000, note: 'lunch' });
  assert.deepEqual(parseQuick('2 coffees 70k'), { amount: 70000, note: '2 coffees' });
  assert.deepEqual(parseQuick('gạo 5kg 185.000'), { amount: 185000, note: 'gạo 5kg' });
  assert.equal(parseQuick('lunch'), null);
});

test('labels come from past choices, then names, then keywords', () => {
  const labels = DEFAULT_LABELS.map((l) => ({ ...l, id: l.name }));
  assert.equal(suggestLabel('Nước giặt túi 3,6L', labels), 'Laundry & home');
  assert.equal(suggestLabel('Cà phê sữa', labels), 'Food & drink');
  assert.equal(suggestLabel('Cà phê sữa', labels, [{ shop: '', note: 'cà phê sữa', label_id: 'Fun' }]), 'Fun');
  assert.equal(suggestLabel('Pets food', [{ id: 'p', name: 'Pets' }]), 'p');
  assert.equal(suggestLabel('xyz', labels), null);
});

const receipt = `SIÊU THỊ MẪU
12 Đường Ví Dụ, Quận 1
HÓA ĐƠN BÁN HÀNG
Ngày: 25/12/2026 18:42
Gạo thơm ST25 5kg 1 185.000
Nước giặt túi 3,6L 1 142.000
Sữa tươi 1L 2 72.000
TÔÑG CỘNG 399.000
Tiền mặt: 500.000
Tiền thừa: 101.000`;

test('a clean receipt gives shop, date, total and items', () => {
  const r = readReceipt(lines(receipt), TODAY);
  assert.deepEqual([r.kind, r.shop, r.date, r.total], ['receipt', 'SIÊU THỊ MẪU', '2026-12-25', 399000]);
  assert.deepEqual(r.items, [{ name: 'Gạo thơm ST25 5kg', amount: 185000 }, { name: 'Nước giặt túi 3,6L', amount: 142000 }, { name: 'Sữa tươi 1L', amount: 72000 }]);
  assert.deepEqual(r.doubts, []);
});

test('a misread total, a blurry line and a missing date are flagged', () => {
  assert.deepEqual(readReceipt(lines(receipt.replace('399.000', '399.080')), TODAY).doubts, ['sum']);
  assert.deepEqual(readReceipt(lines(receipt, 60), TODAY).doubts, ['blurry']);
  assert.deepEqual(readReceipt(lines(receipt.replace('25/12/2026', '25/12/2029')), TODAY).doubts, ['date']);
});

test('names above the numbers, quantity times price, and discounts', () => {
  const r = readReceipt(lines(`CỬA HÀNG MẪU
Ngày 24-12-2026
Trứng gà hộp 10
2 x 35.500 71.000
Giảm giá 11.000
Tổng tiền thanh toán: 60.000đ`), TODAY);
  assert.deepEqual(r.items, [{ name: 'Trứng gà hộp 10', amount: 71000 }]);
  assert.equal(r.total, 60000);
  assert.deepEqual(r.doubts, []);
});

test('a payment screenshot gives the payee and message', () => {
  const r = readReceipt(lines(`Giao dịch thành công
125.000 VND
12:34 Thứ Sáu 25/12/2026
Tên người nhận
NGUYEN VAN MAU
Nội dung
Tiền ăn trưa
Mã giao dịch
FT26360123456
Số dư: 9.500.000 VND`), TODAY);
  assert.deepEqual([r.kind, r.shop, r.note, r.date, r.total], ['payment', 'NGUYEN VAN MAU', 'Tiền ăn trưa', '2026-12-25', 125000]);
  assert.deepEqual(r.doubts, []);
});

test('a transaction list keeps only money going out', () => {
  const r = readReceipt(lines(`Lịch sử giao dịch
25/12/2026
HIGHLANDS COFFEE -59.000 VND
GRAB -32.000 VND
LUONG THANG 12 +15.000.000 VND`), TODAY);
  assert.equal(r.kind, 'list');
  assert.deepEqual(r.items, [{ name: 'HIGHLANDS COFFEE', amount: 59000 }, { name: 'GRAB', amount: 32000 }]);
});

test('unreadable text gives no amount and says so', () => {
  const r = readReceipt(lines('~~ ??'), TODAY);
  assert.equal(r.total, null);
  assert.deepEqual(r.doubts, ['date', 'total']);
});

test('limits, supplies and dates', () => {
  assert.deepEqual([[0, 0], [79, 100], [80, 100], [100, 100], [101, 100], [5, null]].map(([s, l]) => limitState(s, l)), ['ok', 'ok', 'near', 'near', 'over', 'none']);
  const status = (last) => supplyStatus({ last_bought: last, every_days: 7 }, TODAY).text;
  assert.deepEqual([status('2026-12-18'), status('2026-12-19'), status('2026-12-20'), status('2026-12-26')], ['1 day overdue', 'Due today', 'Due tomorrow', 'Due in 7 days']);
  assert.equal(weekStart('2026-12-27'), '2026-12-21');
  assert.equal(addMonths('2026-12-26', 1), '2027-01-01');
});

test('the weekly report compares fairly and gives tips', () => {
  const labels = [{ id: 'f', name: 'Food', monthly_limit: 500000 }];
  const row = (spent_on, amount, note = '') => ({ spent_on, amount, note, shop: '', label_id: 'f' });
  const rows = [row('2026-12-15', 100000), row('2026-12-20', 900000), row('2026-12-21', 60000, 'Coffee'), row('2026-12-22', 60000, 'coffee'), row('2026-12-23', 60000, 'Coffee')];
  const r = weeklyReport({ rows, monthRows: rows, labels, settings: { weekly_goal: 300000 }, week: TODAY, today: TODAY });
  assert.deepEqual([r.total, r.before], [180000, 100000]); // Sunday the 20th is not counted yet
  assert.match(r.tips[0], /120\.000đ left.*120\.000đ a day for the next 1 day/);
  assert.match(r.tips.join('\n'), /up 80\.000đ on the same days last week/);
  assert.match(r.tips.join('\n'), /already over its monthly limit by 680\.000đ/);
  assert.match(r.tips.join('\n'), /“Coffee” 3 times, 180\.000đ/);
});

test('several readings: the complete one wins, and disagreement is flagged', () => {
  const lost = lines(receipt.replace('TÔÑG CỘNG 399.000', '~~'));
  assert.deepEqual([bestReading([lost, lines(receipt, 60)], TODAY)].map((r) => [r.total, r.doubts]), [[399000, []]]);
  const paid = (amount) => lines(`Giao dịch thành công\n${amount} VND\n25/12/2026\nNgười nhận\nMAU`);
  assert.deepEqual(bestReading([paid('446.500'), paid('446.500')], TODAY).doubts, []);
  assert.deepEqual(bestReading([paid('448.500'), paid('446.500')], TODAY).doubts, ['blurry']);
});

test('limit and supply alerts fire once, when something changes', () => {
  const labels = [{ id: 'f', name: 'Food', monthly_limit: 100000 }];
  const rows = (...amounts) => amounts.map((amount) => ({ amount, label_id: 'f' }));
  assert.deepEqual(crossedLimits(labels, rows(50000), rows(50000, 30000)), ['Food is at 80% of its limit.']);
  assert.deepEqual(crossedLimits(labels, rows(80000), rows(80000, 5000)), []);
  assert.deepEqual(crossedLimits(labels, rows(80000), rows(80000, 30000)), ['Food is 10.000đ over its limit.']);
  const supplies = [{ name: 'Gạo', last_bought: '2026-12-01' }];
  const row = (note) => [{ shop: '', note, spent_on: TODAY }];
  assert.equal(boughtSupplies(supplies, row('gạo ST25'))[0].day, TODAY);
  assert.deepEqual(boughtSupplies(supplies, row('gaodep')), []);
});

test('the evening message follows the settings and stays quiet otherwise', () => {
  const settings = { alert_evening: true, alert_limits: true, alert_supplies: true, alert_weekly: true, weekly_goal: 100000 };
  const row = { amount: 90000, label_id: 'f', spent_on: TODAY, shop: '', note: 'rice', added: true };
  const all = { rows: [row], loggedToday: (r) => r.added, labels: [{ id: 'f', name: 'Food', monthly_limit: 100000 }], settings, supplies: [{ name: 'Soap', every_days: 10, last_bought: '2026-12-16' }], today: TODAY };
  assert.equal(eveningMessage(all), '⚠️ Food is at 90% of its limit.\n\n🧺 Time to restock:\n• Soap (due today)');
  assert.match(eveningMessage({ ...all, rows: [], supplies: [] }), /^📝 Nothing logged today/);
  assert.equal(eveningMessage({ ...all, settings: {} }), '');
  assert.match(eveningMessage({ ...all, today: '2026-12-27', supplies: [] }), /📊 This week: 90\.000đ\n10\.000đ left of your 100\.000đ goal/);
});
