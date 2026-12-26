import test from 'node:test';
import assert from 'node:assert/strict';
import { formatMoney, parseAmount, parseQuick } from '../public/js/money.js';
import { suggestLabel } from '../public/js/labels.js';
import { TEMPLATES, combine, limitsOf, monthOf, scopeOf, takeObjective, targetPlan, weeklyGoal } from '../public/js/plan.js';
import { bestReading, readReceipt } from '../public/js/receipt.js';
import { boughtSupplies, crossedLimits, eveningMessage, weekMessage } from '../public/js/alerts.js';
import { limitState, supplyStatus, weeklyReport } from '../public/js/report.js';
import { addMonths, weekStart } from '../public/js/dates.js';

const lines = (text, confidence = 95) => text.trim().split('\n').map((t) => ({ text: t, confidence }));
const TODAY = '2026-12-26';
const limit = (id, name, amount, rest) => ({ name, limit: amount, ids: new Set([id]), fixed: new Set(), ...rest });

// One main objective with a spending and a savings wallet, and a second one.
const PLAN = {
  objectives: [{ id: 'P', kind: 'personal', position: 0, monthly_amount: 20000000, weekly_goal: 2000000 }, { id: 'B', kind: 'business', position: 1, monthly_amount: null, weekly_goal: null }],
  wallets: [{ id: 'e', objective_id: 'P', name: 'Essentials', kind: 'spend', monthly_amount: 10000000, position: 0 }, { id: 's', objective_id: 'P', name: 'Safety', kind: 'save', monthly_amount: 4000000, position: 1 }, { id: 'm', objective_id: 'B', name: 'Marketing', kind: 'spend', monthly_amount: 1000000, position: 0 }],
  labels: [['rent', 'e', true], ['food', 'e'], ['fund', 's'], ['ads', 'm'], ['pets', null]].map(([id, wallet_id, fixed = false], position) => ({ id, name: id, wallet_id, fixed, position, monthly_limit: null })),
};
const spend = (label_id, amount, spent_on = '2026-12-23', rest) => ({ label_id, amount, spent_on, shop: '', note: '', ...rest });

test('money set aside is not spending, and each objective has its own rows', () => {
  const rows = [spend('rent', 5000000), spend('food', 1000000), spend('fund', 2000000), spend('ads', 300000), spend('pets', 100000), spend(null, 50000), spend(null, 70000, '2026-12-23', { objective_id: 'B' })];
  const personal = scopeOf(PLAN, 'P');
  // 20tr less 4tr set aside leaves 16tr to spend.
  assert.deepEqual(monthOf(personal, rows), { planned: 16000000, spent: 6150000, left: 9850000, unassigned: 6000000, saved: 2000000 });
  assert.equal(monthOf(scopeOf(PLAN, 'B'), rows).spent, 370000);
  assert.deepEqual(personal.loose.map((l) => l.id), ['pets']);
  assert.deepEqual(scopeOf(PLAN, 'B').loose, []);
  assert.equal(scopeOf({ objectives: [], wallets: [], labels: [] }).main, true);
});

test('wallet limits warn, savings and paid rent do not', () => {
  const limits = limitsOf(scopeOf({ ...PLAN, labels: PLAN.labels.map((l) => (['rent', 'fund'].includes(l.id) ? { ...l, monthly_limit: 5000000 } : l)) }, 'P'));
  const rent = spend('rent', 5000000);
  assert.deepEqual(crossedLimits(limits, [], [rent, spend('fund', 9000000)]), []);
  assert.deepEqual(crossedLimits(limits, [rent], [rent, spend('food', 3000000)]), ['Essentials wallet is at 80% of its limit.']);
  assert.deepEqual(crossedLimits(limits, [], [spend('rent', 5100000)]), ['rent is 100.000đ over its limit.']);
});

test('the suggested split, weekly goal and target dates add up', () => {
  for (const kind of ['personal', 'family']) assert.equal(TEMPLATES[kind].reduce((s, w) => s + w.share, 0), 100);
  for (const list of Object.values(TEMPLATES)) assert.equal(list.length, 7);
  assert.equal(weeklyGoal(20000000, 4000000, 6000000), 2300000);
  assert.equal(weeklyGoal(1000000, 900000, 200000), null);
  assert.deepEqual(targetPlan({ target: 30000000, saved: 0, rate: 2000000, today: TODAY }), { left: 30000000, months: 15, by: '2028-03-01', blocks: 15 });
  assert.equal(targetPlan({ target: 30000000, saved: 8000000, rate: 2000000, today: TODAY }).by, '2027-11-01');
  assert.equal(targetPlan({ target: 10, saved: 20, rate: 0, today: TODAY }).left, 0);
  assert.equal(targetPlan({ target: 10, saved: 0, rate: 0, today: TODAY }).by, null);
});

test('a message can name its objective, in English or Vietnamese', () => {
  const pick = (text) => { const r = takeObjective(text, PLAN.objectives); return [r.objective?.id ?? null, r.text]; };
  assert.deepEqual(pick('business 200k ads'), ['B', '200k ads']);
  assert.deepEqual(pick('Kinh doanh 200k quảng cáo'), ['B', '200k quảng cáo']);
  assert.deepEqual(pick('family 200k dinner'), [null, 'family 200k dinner']); // not set up
  assert.deepEqual(pick('200k business lunch'), [null, '200k business lunch']);
  assert.deepEqual(pick('business'), [null, 'business']);
});

test('the Telegram week keeps objectives, fixed costs and savings apart', () => {
  const rows = [spend('rent', 5000000), spend('food', 500000), spend('fund', 2000000), spend('ads', 300000)];
  const text = weekMessage({ rows, monthRows: rows, data: PLAN, today: '2026-12-27' });
  assert.match(text, /This week, Personal: 500\.000đ\n1\.500\.000đ left of your 2\.000\.000đ goal\.\nFixed costs, not in the goal: 5\.000\.000đ\nSet aside: 2\.000\.000đ/);
  assert.match(text, /This week, Business: 300\.000đ/);
  assert.doesNotMatch(weekMessage({ rows: rows.slice(0, 3), monthRows: [], data: PLAN, today: '2026-12-27' }), /Business/);
});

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
  const labels = TEMPLATES.personal.flatMap((w) => w.labels).map((l) => ({ ...l, id: l.name }));
  assert.equal(suggestLabel('Nước giặt túi 3,6L', labels), 'Laundry & home');
  assert.equal(suggestLabel('Cà phê sữa', labels), 'Food & drink');
  assert.equal(suggestLabel('Cà phê sữa', labels, [{ shop: '', note: 'cà phê sữa', label_id: 'Fun' }]), 'Fun');
  assert.equal(suggestLabel('Pets food', [{ id: 'p', name: 'Pets' }]), 'p');
  assert.equal(suggestLabel('xyz', labels), null);
  // Labels from version 1, and other objectives, get the nearest one they have.
  assert.equal(suggestLabel('thuốc cảm', labels), 'Medicine');
  assert.equal(suggestLabel('thuốc cảm', [{ id: 'h', name: 'Health' }]), 'h');
  assert.equal(suggestLabel('tiền nhà', [{ id: 'b', name: 'Bills' }]), 'b');
  assert.equal(suggestLabel('bún chả', TEMPLATES.family.flatMap((w) => w.labels).map((l) => ({ ...l, id: l.name }))), 'Eating out');
  assert.equal(suggestLabel('facebook ads', TEMPLATES.business.flatMap((w) => w.labels).map((l) => ({ ...l, id: l.name }))), 'Ads');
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

test('a heading and its value on one line need no colon', () => {
  const r = readReceipt(lines(`Chuyển khoản thành công
350,000 VND
08:15 - 24/12/2026
Người chuyển NGUYEN THI MAU
Tên người thụ hưởng TRAN VAN MAU
Nội dung Tien dien`), TODAY);
  assert.deepEqual([r.shop, r.note, r.date, r.total], ['TRAN VAN MAU', 'Tien dien', '2026-12-24', 350000]);
  // On a shipping form these are only headings.
  const slip = readReceipt(lines('CTY VẬN CHUYỂN MẪU CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM\nNội dung hàng:\nNgười nhận hàng'), TODAY);
  assert.deepEqual([slip.shop, slip.note, slip.total], ['CTY VẬN CHUYỂN MẪU', '', null]);
});

const bill = `QUÁN MẪU
PHIẾU TẠM TÍNH
Giờ vào: 24/12/2026 20:13
Tên món Đ.Giá SL Thành tiền
Khoai tây
chiên (Phần) 70,000 x 1 70,000
Nước suối 35,000 x 2 70,000
(1L)
Tổng tiền: 140,000
Chiết khấu: 0
Phí dịch vụ: 7,000
VAT 10%: 14,700
Tổng cộng: 161,700`;

test('fees and tax sit between the items and the total, and names can wrap', () => {
  const r = readReceipt(lines(bill), TODAY);
  assert.deepEqual([r.shop, r.date, r.total, r.doubts], ['QUÁN MẪU', '2026-12-24', 161700, []]);
  assert.deepEqual(r.items, [{ name: 'Khoai tây chiên (Phần)', amount: 70000 }, { name: 'Nước suối (1L)', amount: 70000 }]);
  // The total still has to be near the items.
  assert.deepEqual(readReceipt(lines(bill.replace('161,700', '961,700')), TODAY).doubts, ['sum']);
});

test('each detail is the one most readings agree on', () => {
  const r = bestReading([lines(bill.replace('24/12/2026', '24/12/2025')), lines(bill.replace('QUÁN MẪU', 'QUÁN NẪU')), lines(bill.replace('161,700', '~~'))], TODAY);
  assert.deepEqual([r.shop, r.date, r.total, r.doubts], ['QUÁN MẪU', '2026-12-24', 161700, []]);
});

test('a dotted zero read as 9 is repaired only when the items then add up', () => {
  const shop = (a, b, total) => [lines(`QUÁN MẪU\n24/12/2026\nGạo ${a}\nTrứng ${b}\nTổng cộng ${total}`)];
  const r = bestReading(shop('125,990', '25,999', '150,000'), TODAY);
  assert.deepEqual([r.items.map((i) => i.amount), r.total, r.doubts], [[125000, 25000], 150000, []]);
  assert.deepEqual(bestReading(shop('125,990', '25,999', '170,000'), TODAY).items.map((i) => i.amount), [125990, 25999]);
});

test('all objectives together count every spending once', () => {
  const rows = [spend('rent', 5000000), spend('food', 500000), spend('fund', 2000000), spend('ads', 300000), spend(null, 70000, '2026-12-23', { objective_id: 'B' })];
  const both = (data) => combine(['P', 'B'].map((id) => scopeOf(data, id)));
  const all = both(PLAN);
  assert.equal(all.spent(rows).reduce((s, r) => s + r.amount, 0), 5870000);
  assert.equal(all.setAside(rows).length, 1);
  assert.deepEqual([all.goal, all.fixed.has('rent'), all.limits.map((l) => l.name)], [null, true, ['Personal: Essentials wallet', 'Business: Marketing wallet']]);
  assert.equal(both({ ...PLAN, objectives: PLAN.objectives.map((o) => ({ ...o, weekly_goal: 100 })) }).goal, 200);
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
  const r = weeklyReport({ rows, monthRows: rows, labels, limits: [limit('f', 'Food', 500000)], goal: 300000, week: TODAY, today: TODAY });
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
  const labels = [limit('f', 'Food', 100000)];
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
  const settings = { alert_evening: true, alert_limits: true, alert_supplies: true, alert_weekly: true };
  const row = { amount: 90000, label_id: 'f', spent_on: TODAY, shop: '', note: 'rice', added: true };
  const all = { rows: [row], loggedToday: (r) => r.added, data: { objectives: [{ id: 'P', kind: 'personal', position: 0, monthly_amount: null, weekly_goal: 100000 }], wallets: [], labels: [{ id: 'f', name: 'Food', monthly_limit: 100000, position: 0, wallet_id: null }] }, settings, supplies: [{ name: 'Soap', every_days: 10, last_bought: '2026-12-16' }], today: TODAY };
  assert.equal(eveningMessage(all), '⚠️ Food is at 90% of its limit.\n\n🧺 Time to restock:\n• Soap (due today)');
  assert.match(eveningMessage({ ...all, rows: [], supplies: [] }), /^📝 Nothing logged today/);
  assert.equal(eveningMessage({ ...all, settings: {} }), '');
  assert.match(eveningMessage({ ...all, today: '2026-12-27', supplies: [] }), /📊 This week: 90\.000đ\n10\.000đ left of your 100\.000đ goal/);
});
