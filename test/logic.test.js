import test from 'node:test';
import assert from 'node:assert/strict';
import { formatMoney, parseAmount, parseQuick } from '../public/js/money.js';
import { learnedLabel, suggestLabel } from '../public/js/labels.js';
import { TEMPLATES, limitsOf, monthOf, placeFor, scopeOf, takeObjective, targetPlan, weeklyGoal } from '../public/js/plan.js';
import { bestReading, readReceipt } from '../public/js/receipt.js';
import { boughtSupplies, crossedLimits, eveningMessage, weekMessage } from '../public/js/alerts.js';
import { changes, cutProgress, forecast, ideas, logged, safeLine, safeToSpend, whyText } from '../public/js/insight.js';
import { limitState, supplyStatus, weeklyReport } from '../public/js/report.js';
import { addMonths, weekStart } from '../public/js/dates.js';

const lines = (text, confidence = 95) => text.trim().split('\n').map((t) => ({ text: t, confidence }));
const TODAY = '2026-12-26';
const DAY5 = '2026-12-05';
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
  assert.deepEqual(crossedLimits(limits, [], [rent, spend('fund', 9000000)], DAY5), []);
  assert.deepEqual(crossedLimits(limits, [rent], [rent, spend('food', 3000000)], DAY5), ['Essentials wallet is going fast: 80% used, 26 days to go.']);
  // Late in the month, the same spending is on course.
  assert.deepEqual(crossedLimits(limits, [rent], [rent, spend('food', 4000000)], TODAY), []);
  assert.deepEqual(crossedLimits(limits, [], [spend('rent', 5100000)], DAY5), ['rent is 100.000đ over its limit.']);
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
  assert.equal(pick('lunch'), 'personal/Essentials/Food & drink');
  assert.equal(pick('facebook ads'), 'business/Marketing/Ads'); // only Business has it
  assert.equal(pick('xyz for business'), 'business');
  assert.equal(pick('xyz'), 'personal');
  const chose = (note, label_id) => ({ shop: '', note, label_id });
  // A correction moves the same words, also inside a longer note.
  const moved = [chose('client coffee', 'business/Operations/Meals'), chose('client coffee', 'personal/Essentials/Food & drink')];
  assert.equal(pick('client coffee', moved), 'business/Operations/Meals');
  assert.equal(pick('client coffee with An', moved), 'business/Operations/Meals');
  assert.equal(pick('coffee', moved), 'personal/Essentials/Food & drink');
  // Naming the objective teaches nothing about the words alone.
  assert.equal(pick('lunch', [chose('lunch for business', 'business/Operations/Meals')]), 'personal/Essentials/Food & drink');
  // A longer keyword beats a shorter earlier choice.
  assert.equal(learnedLabel('nước giặt', labels, [chose('nước', 'personal/Essentials/Bills')]), null);
});

test('the Telegram week keeps objectives, fixed costs and savings apart', () => {
  const rows = [spend('rent', 5000000), spend('food', 500000), spend('fund', 2000000), spend('ads', 300000)];
  const text = weekMessage({ rows, monthRows: rows, data: PLAN, today: '2026-12-27' });
  assert.match(text, /This week, Personal: 500\.000đ\n1\.500\.000đ left of your 2\.000\.000đ goal\.\nFixed costs, not in the goal: 5\.000\.000đ\nSafe to spend today: 2\.100\.000đ\nSet aside: 2\.000\.000đ/);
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
  assert.deepEqual(crossedLimits(labels, rows(40000), rows(40000, 30000), DAY5), ['Food is going fast: 70% used, 26 days to go.']);
  assert.deepEqual(crossedLimits(labels, rows(80000), rows(80000, 5000), DAY5), []);
  assert.deepEqual(crossedLimits(labels, rows(80000), rows(80000, 30000), DAY5), ['Food is 10.000đ over its limit.']);
  const supplies = [{ name: 'Gạo', last_bought: '2026-12-01' }];
  const row = (note) => [{ shop: '', note, spent_on: TODAY }];
  assert.equal(boughtSupplies(supplies, row('gạo ST25'))[0].day, TODAY);
  assert.deepEqual(boughtSupplies(supplies, row('gaodep')), []);
});

test('the evening message follows the settings and stays quiet otherwise', () => {
  const settings = { alert_evening: true, alert_limits: true, alert_supplies: true, alert_weekly: true };
  const row = { amount: 110000, label_id: 'f', spent_on: TODAY, shop: '', note: 'rice', added: true };
  const all = { rows: [row], loggedToday: (r) => r.added, data: { objectives: [{ id: 'P', kind: 'personal', position: 0, monthly_amount: null, weekly_goal: 120000 }], wallets: [], labels: [{ id: 'f', name: 'Food', monthly_limit: 100000, position: 0, wallet_id: null }] }, settings, supplies: [{ name: 'Soap', every_days: 10, last_bought: '2026-12-16' }], today: TODAY };
  assert.equal(eveningMessage(all), '⚠️ Food is 10.000đ over its limit.\n\n🧺 Time to restock:\n• Soap (due today)');
  assert.match(eveningMessage({ ...all, rows: [], supplies: [] }), /^📝 Nothing logged today/);
  assert.equal(eveningMessage({ ...all, rows: [], supplies: [], quiet: [TODAY] }), '');
  assert.equal(eveningMessage({ ...all, settings: {} }), '');
  assert.match(eveningMessage({ ...all, today: '2026-12-27', supplies: [] }), /📊 This week: 110\.000đ\n10\.000đ left of your 120\.000đ goal/);
});

// 16tr to spend after savings, with rent as the only fixed cost.
const daily = (label_id, amount, month, from, to, rest) => Array.from({ length: to - from + 1 }, (_, i) => spend(label_id, amount, `${month}-${String(from + i).padStart(2, '0')}`, rest));

test('safe to spend holds back unpaid fixed costs and follows today', () => {
  const s = scopeOf(PLAN, 'P');
  const last = [spend('rent', 6000000, '2026-11-02')];
  // Rent has no amount, so last month's 6tr is held back: 10tr over 31 days.
  const start = safeToSpend(s, last, '2026-12-01');
  assert.deepEqual([start.held, start.heldFor, start.perDay, start.today], [6000000, ['rent'], 322000, 322000]);
  // Paying it changes nothing, and today's spending comes off today.
  const paid = safeToSpend(s, [...last, spend('rent', 6000000, '2026-12-01'), spend('food', 100000, '2026-12-01')], '2026-12-01');
  assert.deepEqual([paid.held, paid.perDay, paid.today], [0, 322000, 222000]);
  assert.deepEqual(safeToSpend(s, [], '2026-12-01').unknown, ['rent']);
  const over = [...last, spend('food', 11000000, '2026-12-01')];
  assert.equal(safeLine(s, over, '2026-12-02'), 'This month is 1.000.000đ over its plan, counting fixed costs still to pay.');
  assert.equal(safeToSpend(scopeOf(PLAN, 'B'), [], TODAY), null);
  // The weekly goal doesn't promise more than the month can pay for.
  const rows = [spend('rent', 6000000, '2026-12-01'), ...daily('food', 500000, '2026-12', 1, 13)];
  const r = weeklyReport({ rows, monthRows: rows, labels: PLAN.labels, fixed: s.fixed, goal: 2300000, week: '2026-12-14', today: '2026-12-14', safe: safeToSpend(s, rows, '2026-12-14') });
  assert.equal(r.tips[0], 'Your weekly goal has 2.300.000đ left, but the month only allows about 194.000đ a day.');
});

test('the forecast counts fixed costs and large purchases once', () => {
  const s = scopeOf(PLAN, 'P');
  const rows = [spend('rent', 6000000, '2026-11-02'), ...daily('food', 200000, '2026-12', 1, 10), spend('food', 2000000, '2026-12-05')];
  assert.equal(forecast(s, rows, '2026-12-06'), null);
  // 4tr spent, 6tr of rent to come, and 200k a day for 21 days.
  assert.deepEqual(forecast(s, rows, '2026-12-10'), { total: 14200000, planned: 16000000, left: 1800000 });
});

test('changes compare the same days of full months, and say why', () => {
  const s = scopeOf(PLAN, 'P');
  const rows = [...daily('food', 50000, '2026-11', 1, 30), ...daily('food', 50000, '2026-12', 1, 10), ...daily('food', 50000, '2026-12', 1, 10)];
  const { months, list } = changes(s, rows, '2026-12-01', '2026-12-10');
  assert.deepEqual([months, list.length, list[0].change, whyText(list[0])], [1, 1, 500000, 'More often: 20 times, usually 10']);
  const dear = changes(s, [...daily('food', 50000, '2026-11', 1, 30), ...daily('food', 80000, '2026-12', 1, 10)], '2026-12-01', '2026-12-10').list[0];
  assert.equal(whyText(dear), 'More each time: 80.000đ, usually 50.000đ');
  // A month that was only logged from the 20th says nothing about usual.
  assert.equal(changes(s, daily('food', 50000, '2026-11', 20, 30), '2026-12-01', '2026-12-10'), null);
});

test('one habit to cut, and how it goes', () => {
  const s = scopeOf(PLAN, 'P');
  const rows = daily('food', 50000, '2026-11', 1, 28, { note: 'Cà phê' });
  const [idea] = ideas(s, rows, '2026-11-28');
  assert.deepEqual([idea.name, idea.key, idea.weekly_before, idea.weekly_times, idea.saves], ['Cà phê', 'ca phe', 7, 5, 430000]);
  assert.deepEqual(ideas(s, rows.slice(0, 5), '2026-11-05'), []); // too early to tell
  const cut = { ...idea, started_on: '2026-12-01' };
  const after = daily('food', 50000, '2026-12', 1, 10, { note: 'ca phe' });
  assert.deepEqual(cutProgress(cut, s, after, '2026-12-14'), { days: 14, done: false, week: 3, times: 10, allowed: 20, saved: 200000 });
  assert.equal(cutProgress(cut, s, after, '2026-12-29').done, true);
});

test('days logged count quiet days and leave out the future', () => {
  const r = logged([spend('food', 1, '2026-12-21')], ['2026-12-22', '2026-12-25'], '2026-12-21', '2026-12-27', '2026-12-24');
  assert.deepEqual([r.done, r.of], [2, 4]);
});
