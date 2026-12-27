import test from 'node:test';
import assert from 'node:assert/strict';
import { formatMoney, parseAmount, parseQuick } from '../public/js/money.js';
import { learnedLabel, suggestLabel } from '../public/js/labels.js';
import { TEMPLATES, budgetAt, budgetDue, budgetRow, combine, givenFor, inWallet, limitsOf, monthOf, placeFor, saysGiven, scopeOf, spentOf, takeObjective, targetPlan, weeklyGoal } from '../public/js/plan.js';
import { moneyList, readPayment, showNotification } from '../public/js/payments.js';
import { bestReading, readReceipt } from '../public/js/receipt.js';
import { boughtSupplies, budgetMessage, crossedLimits, eveningMessage, weekMessage } from '../public/js/alerts.js';
import { limitState, supplyStatus, weeklyReport } from '../public/js/report.js';
import { addMonths, weekStart } from '../public/js/dates.js';

const lines = (text, confidence = 95) => text.trim().split('\n').map((t) => ({ text: t, confidence }));
const TODAY = '2026-12-26';
const limit = (id, name, amount, rest) => ({ name, limit: amount, has: (r) => r.label_id === id, fixed: new Set(), ...rest });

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
  assert.equal(weeklyGoal(20000000, 4000000, 6000000), 2300000);
  assert.equal(weeklyGoal(1000000, 900000, 200000), null);
  assert.deepEqual(targetPlan({ target: 30000000, saved: 0, rate: 2000000, today: TODAY }), { left: 30000000, months: 15, by: '2028-03-01', blocks: 15 });
  assert.equal(targetPlan({ target: 30000000, saved: 8000000, rate: 2000000, today: TODAY }).by, '2027-11-01');
  assert.equal(targetPlan({ target: 10, saved: 20, rate: 0, today: TODAY }).left, 0);
  assert.equal(targetPlan({ target: 10, saved: 0, rate: 0, today: TODAY }).by, null);
});

test('a message can name its objective anywhere, in English or Vietnamese', () => {
  const pick = (text) => takeObjective(text, PLAN.objectives)?.id ?? null;
  for (const text of ['business 200k ads', 'Kinh doanh 200k quảng cáo', '2tr lunch for business', 'lunch for my business 2tr', '200k business lunch', '#business 50k', '300k ăn trưa cho công ty', 'personal laptop for business 2tr']) assert.equal(pick(text), 'B', text);
  for (const text of ['family 200k dinner', '200k lunch', '3tr business class', '500k tiền điện công ty', '45k businesslike']) assert.equal(pick(text), null, text);
  const both = [...PLAN.objectives, { id: 'F', kind: 'family', position: 2 }];
  assert.equal(takeObjective('35k family mart', both), null);
  assert.equal(takeObjective('500k ăn tối cho gia đình', both).id, 'F');
});

test('spending goes to the right objective and label, and corrections are remembered', () => {
  const objectives = ['personal', 'family', 'business'].map((kind, position) => ({ id: kind, kind, position }));
  const wallets = objectives.flatMap((o) => TEMPLATES[o.kind].map((w, position) => ({ id: `${o.id}/${w.name}`, objective_id: o.id, name: w.name, kind: w.kind, position })));
  const labels = objectives.flatMap((o) => TEMPLATES[o.kind].flatMap((w) => w.labels.map((l, position) => ({ id: `${o.id}/${w.name}/${l.name}`, name: l.name, wallet_id: `${o.id}/${w.name}`, position }))));
  const pick = (note, history) => { const p = placeFor(note, { objectives, wallets, labels }, history); return p.label_id ?? p.scope.objective.id; };
  assert.equal(pick('lunch for business'), 'business/Operations/Meals');
  assert.equal(pick('grab for business'), 'business/Operations/Transport');
  assert.equal(pick('lunch'), 'personal/Food/Eating out');
  assert.equal(pick('facebook ads'), 'business/Marketing/Ads'); // only Business has it
  assert.equal(pick('xyz for business'), 'business');
  assert.equal(pick('xyz'), 'personal');
  const chose = (note, label_id) => ({ shop: '', note, label_id });
  // A correction moves the same words, also inside a longer note.
  const moved = [chose('client coffee', 'business/Operations/Meals'), chose('client coffee', 'personal/Food/Cafés & bars')];
  assert.equal(pick('client coffee', moved), 'business/Operations/Meals');
  assert.equal(pick('client coffee with An', moved), 'business/Operations/Meals');
  assert.equal(pick('coffee', moved), 'personal/Food/Cafés & bars');
  // Naming the objective teaches nothing about the words alone.
  assert.equal(pick('lunch', [chose('lunch for business', 'business/Operations/Meals')]), 'personal/Food/Eating out');
  // A longer keyword beats a shorter earlier choice.
  assert.equal(learnedLabel('nước giặt', labels, [chose('nước', 'personal/Essentials/Home bills')]), null);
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
  assert.equal(suggestLabel('Nước giặt túi 3,6L', labels), 'Home supplies');
  assert.equal(suggestLabel('Cà phê sữa', labels), 'Cafés & bars');
  assert.equal(suggestLabel('Cà phê sữa', labels, [{ shop: '', note: 'cà phê sữa', label_id: 'Fun' }]), 'Fun');
  assert.equal(suggestLabel('Pets food', [{ id: 'p', name: 'Pets' }]), 'p');
  assert.equal(suggestLabel('xyz', labels), null);
  // Labels from version 1, and other objectives, get the nearest one they have.
  assert.equal(suggestLabel('thuốc cảm', labels), 'Medical');
  assert.equal(suggestLabel('thuốc cảm', [{ id: 'h', name: 'Health' }]), 'h');
  assert.equal(suggestLabel('tiền nhà', [{ id: 'b', name: 'Bills' }]), 'b');
  assert.equal(suggestLabel('bún chả', TEMPLATES.family.flatMap((w) => w.labels).map((l) => ({ ...l, id: l.name }))), 'Eating out');
  assert.equal(suggestLabel('facebook ads', TEMPLATES.business.flatMap((w) => w.labels).map((l) => ({ ...l, id: l.name }))), 'Ads');
});

test('shops, bills and treatments get their own type, and “cho” is not a market', () => {
  const labels = TEMPLATES.personal.flatMap((w) => w.labels).map((l) => ({ ...l, id: l.name }));
  const cases = {
    'Self-care': ['gội đầu', 'massage', 'spa', 'cắt tóc', 'massage cho mẹ'], Groceries: ['siêu thị', 'đi chợ', 'di cho', 'Co.opmart'], 'Eating out': ['nhà hàng', 'lẩu cho bạn', 'GrabFood'],
    'Cafés & bars': ['cà phê', 'wine bar', 'trà sữa'], Subscriptions: ['iCloud', 'GG photos', 'ChatGPT', 'ClaudeAI'], Phone: ['viettel', 'nạp điện thoại'], 'Home bills': ['tiền nước', 'tiền điện'],
    Transport: ['Green SM', 'grab', 'xăng'], Shopping: ['shopee', 'tiktok shop', 'áo mới'], Gifts: ['quà cho mẹ'], 'Home supplies': ['dầu gội', 'nước giặt'],
  };
  for (const [name, notes] of Object.entries(cases)) for (const note of notes) assert.equal(suggestLabel(note, labels), name, note);
});

test('a treat counts in Giving and leaves the wallet of its label', () => {
  for (const note of ['mời bạn ăn phở', 'lẩu cho bạn', 'dinner for friends', 'quà cho mẹ', 'treat An']) assert.equal(saysGiven(note), true, note);
  for (const note of ['áo mới', 'đi chợ', 'ăn tối với bạn', 'ưu đãi', 'bán bạn', 'lunch for business', 'áo dài']) assert.equal(saysGiven(note), false, note);
  const data = { ...PLAN, wallets: [...PLAN.wallets, { id: 'g', objective_id: 'P', name: 'Giving', kind: 'spend', giving: true, monthly_amount: 1000000, position: 2 }], labels: [...PLAN.labels.map((l) => (l.id === 'food' ? { ...l, monthly_limit: 500000 } : l)), { id: 'gifts', name: 'gifts', wallet_id: 'g', position: 9, monthly_limit: null }] };
  const s = scopeOf(data, 'P');
  const rows = [spend('food', 480000, '2026-12-23', { given: true }), spend('food', 100000), spend('fund', 50000, '2026-12-23', { given: true }), spend('ads', 70000, '2026-12-23', { given: true })];
  const amounts = (scope, id) => inWallet(scope, scope.wallets.find((w) => w.id === id), rows).map((r) => r.amount);
  assert.deepEqual([amounts(s, 'g'), amounts(s, 'e'), amounts(s, 's')], [[480000], [100000], [50000]]);
  assert.equal(monthOf(s, rows).spent, 580000); // still counted once
  assert.deepEqual(limitsOf(s).map((l) => [l.name, spentOf(l, rows)]), [['Essentials wallet', 100000], ['Giving wallet', 480000], ['food', 100000]]);
  // An objective without such a wallet ignores it.
  assert.deepEqual(amounts(scopeOf(data, 'B'), 'm'), [70000]);
  assert.deepEqual([givenFor('lẩu cho bạn', s, 'food'), givenFor('quà cho mẹ', s, 'gifts'), givenFor('ads for my friend', scopeOf(data, 'B'), 'ads')], [true, false, false]);
});

test('each month keeps its budget, and is asked for until it has one', () => {
  const december = budgetRow(PLAN, 'P', '2026-12-01');
  assert.deepEqual(december.wallets, { e: 10000000, s: 4000000 });
  const january = budgetRow(PLAN, 'P', '2027-01-01', { monthly_amount: 15000000, wallets: { e: 8000000 } });
  const at = (month) => { const d = budgetAt(PLAN, [january, december], month); return [d.objectives[0].monthly_amount, ...d.wallets.map((w) => w.monthly_amount)]; };
  assert.deepEqual(at('2026-12-01'), [20000000, 10000000, 4000000, 1000000]);
  assert.deepEqual(at('2027-03-01'), [15000000, 8000000, 4000000, 1000000]);
  const due = (today, budgets = [december]) => { const d = budgetDue(PLAN, budgets, today); return d && [d.month, d.day, d.objectives.map((o) => o.id).join()]; };
  assert.equal(due('2026-12-30'), null);
  assert.deepEqual(due('2026-12-31'), ['2027-01-01', 0, 'P']); // Business has no budget to renew
  assert.deepEqual(due('2027-01-02'), ['2027-01-01', 2, 'P']);
  assert.equal(due('2026-12-31', [december, january]), null);
  assert.deepEqual(due('2027-02-28', [december, january]), ['2027-03-01', 0, 'P']);
  const rows = [spend('rent', 9000000), spend('food', 3000000), spend('food', 1, '2027-01-01')];
  const text = budgetMessage({ rows, data: PLAN, budgets: [december], today: '2026-12-31' });
  assert.match(text, /January starts tomorrow\. What is your budget\?\n\nPersonal: 12\.000\.000đ spent in December of 16\.000\.000đ\. Essentials went over by 2\.000\.000đ\./);
  assert.match(budgetMessage({ rows, data: PLAN, budgets: [december], today: '2027-01-03' }), /January has started/);
  assert.equal(budgetMessage({ rows, data: PLAN, budgets: [december], today: '2027-01-04' }), '');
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

test('payment notifications: spending, money in, holds and offers', () => {
  const read = (app, title, text) => { const r = readPayment({ app, title, text }); return [r.kind, r.amount, r.note, r.names.join()]; };
  const bank = (title, note) => read('Techcombank', title, `Tài khoản: 19000000000001\nSố dư: VND 2,350,000\n${note}`);
  assert.deepEqual(bank('- VND 45,000', 'THANH TOAN QUA MOCA SO THE 400000...1111 NGAY 26/12/2026 APPCODE 123456'), ['out', 45000, 'Grab', 'grab']);
  assert.deepEqual(bank('- VND 1,250,000', 'NGUYEN VAN A tien com FT26360123456789'), ['out', 1250000, 'NGUYEN VAN A tien com', '']);
  assert.deepEqual(bank('+ VND 500,000', 'NGUYEN VAN A TRANSFER-261226- 07:56:37').slice(0, 2), ['in', 500000]);
  assert.deepEqual(read('Grab', 'Your GrabFood order has been confirmed', 'VND 45.000 has been charged to your card 1111. We’ve sent your order to the restaurant.'), ['out', 45000, 'GrabFood', '']);
  assert.deepEqual(read('Grab', 'VND 58.000 was charged to your card', "You'll be refunded if your booking is unsuccessful. Hang tight as we get you a ride!"), ['out', 58000, 'Grab ride', '']);
  assert.deepEqual(read('com.grabtaxi.iphone', 'Grab', 'Your MoMo has been charged VND 73.000 for booking A-ABC123.'), ['out', 73000, 'Grab', 'momo']);
  const kind = (...args) => read(...args)[0];
  assert.equal(kind('Grab', '₫70000.00 is currently on hold', "You'll only be charged the final amount once the service is complete."), 'ignore');
  assert.equal(kind('Grab', 'You earned 100 GrabCoins from your ride', 'Check out the catalogue'), 'ignore');
  assert.equal(kind('Grab', 'Giảm ngay 50.000đ', 'Đặt GrabFood hôm nay'), 'ignore');
  assert.equal(kind('Techcombank', 'Mã OTP 123456', 'Giao dịch - VND 45,000'), 'ignore');
  assert.equal(kind('Techcombank', '- VND 45,000', 'Giao dịch không thành công'), 'ignore');
  assert.deepEqual(read('MSB', 'MSB', 'TK 0123xxx789 -45,000VND luc 12:05. So du 2,350,000VND. ND: tra tien an').slice(0, 3), ['out', 45000, 'tra tien an']);
  assert.equal(kind('Be', 'Chuyến đi hoàn tất', 'Tổng cộng 52.000đ'), 'unsure');
  assert.equal(readPayment({ app: 'Techcombank', title: '- VND 300,000', text: 'Số dư: VND 1,000\nNAP TIEN VAO VI MOMO' }).topUp, true);
});

test('a shown notification hides login codes and full account numbers', () => {
  const text = 'Tài khoản: 19000000001234\nSố dư: VND 2,350,000\nTHANH TOAN 400000...1111 NGAY 26/12/2026';
  assert.equal(showNotification({ title: '+ VND 388', text }), '+ VND 388\nTài khoản: …1234\nSố dư: VND 2,350,000\nTHANH TOAN 400000...1111 NGAY 26/12/2026');
  assert.doesNotMatch(showNotification({ title: 'Techcombank', text: 'Mã OTP của bạn là 123456' }), /\d/);
});

test('a bank notification gives its balance and account', () => {
  const read = (app, title, text) => { const r = readPayment({ app, title, text }); return [r.balance, r.account, r.note]; };
  assert.deepEqual(read('Techcombank', '+ VND 7,000', 'Tài khoản: 19000000001234\nSố dư: VND 1,500,000\nNGUYEN VAN A chuyen tien'), [1500000, '1234', 'NGUYEN VAN A chuyen tien']);
  assert.deepEqual(read('MSB', 'MSB', 'TK 0123xxx789 -45,000VND luc 12:05. So du 2,350,000VND. ND: an trua'), [2350000, '3789', 'an trua']);
});

test('money in and out: one line for each movement, and what does not match', () => {
  const at = (minute) => `2026-12-26T09:${minute}:00Z`;
  const move = (id, minute, state, amount, rest) => ({ id, app: 'techcombank', created_at: at(minute), placed_at: at(minute), state, amount, note: '', gap: 0, gap_spending: null, twin: null, spending: null, ...rest });
  const spend = (id, amount, note) => ({ id, amount, note, shop: '', spent_on: TODAY, created_at: at('30') });
  const list = moneyList([
    move('a', '01', 'saved', 45000, { spending: spend('a', 45000, 'GrabFood') }),
    move('b', '02', 'same', 45000, { app: 'grab', twin: 'a', spending: spend('a', 45000, 'GrabFood') }),
    move('c', '03', 'in', 5000, { incoming: true, gap: -32000 }),
    move('d', '04', 'saved', 9000, { note: 'tea' }),
  ], [spend('a', 45000, 'GrabFood'), spend('h', 20000, 'cash')], (t) => t.slice(0, 10));
  assert.deepEqual([list.in, list.out], [5000, 65000]);
  assert.deepEqual(list.rows.map((r) => [r.id, r.status, r.check]), [
    ['h', '', false], ['d', 'Removed from your spending', false], ['c', '', false], ['gap-c', 'No notification arrived', true], ['a', '', false],
  ]);
  assert.deepEqual(list.rows.at(-1).apps, ['Techcombank', 'Grab']);
});
