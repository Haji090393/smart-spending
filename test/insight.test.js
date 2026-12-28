import test from 'node:test';
import assert from 'node:assert/strict';
import {
  categoryChanges,
  dailyLimit,
  monthInsight,
  shortMoney,
  together,
  whyChanged,
} from '../public/js/shared/insight.js';
import { scopeOf } from '../public/js/shared/plan.js';
import { PLAN, spend } from './fixtures.js';

// 16tr to spend after savings, with rent as the only fixed cost.
const personal = scopeOf(PLAN, 'P');
const business = scopeOf(PLAN, 'B');
const daily = (label_id, amount, month, from, to) =>
  Array.from({ length: to - from + 1 }, (_, i) =>
    spend(label_id, amount, `${month}-${String(from + i).padStart(2, '0')}`),
  );
const rent = (month, amount = 6000000) => spend('rent', amount, `${month}-02`);
const DECEMBER = '2026-12-01';

test('what is left over takes off bills to pay and the days to come', () => {
  const rows = [rent('2026-11'), ...daily('food', 200000, '2026-12', 1, 10)];
  const x = monthInsight(personal, rows, DECEMBER, '2026-12-10');
  // Rent has no amount, so last month's 6tr is expected: 16 − 2 − 6 = 8tr, less 21 days at 200k.
  assert.deepEqual(
    [x.speed, x.bills, x.toSpend, x.ahead, x.left],
    [200000, 6000000, 8000000, 4200000, 3800000],
  );
  assert.equal(Math.round(x.planSpeed), Math.round(10000000 / 31));
  assert.equal(dailyLimit(x), 380000);
  // Paying the rent changes nothing but the bills still to pay.
  const paid = monthInsight(personal, [...rows, rent('2026-12')], DECEMBER, '2026-12-10');
  assert.deepEqual([paid.bills, paid.left], [0, 3800000]);
});

test('a large purchase counts once, and money set aside never', () => {
  const rows = [
    ...daily('food', 200000, '2026-12', 1, 10),
    spend('food', 3000000, '2026-12-05'),
    spend('fund', 4000000, '2026-12-05'),
  ];
  const x = monthInsight(personal, rows, DECEMBER, '2026-12-10');
  assert.deepEqual([x.speed, x.large, x.spent, x.left], [200000, 3000000, 5000000, 6800000]);
  // Going faster than planned and ending over the plan are the same thing.
  const fast = monthInsight(personal, daily('food', 900000, '2026-12', 1, 10), DECEMBER, '2026-12-10');
  assert.equal(fast.speed > fast.planSpeed, fast.left < 0);
});

test('a finished month has no forecast, and the last day no days to come', () => {
  const rows = [rent('2026-11'), ...daily('food', 100001, '2026-11', 1, 30)];
  const x = monthInsight(personal, rows, '2026-11-01', '2026-12-10');
  assert.deepEqual(
    [x.running, x.daysLeft, x.bills, x.ahead, x.left],
    [false, 0, 0, 0, 16000000 - 6000000 - 3000030],
  );
  assert.equal(dailyLimit(monthInsight(personal, [], DECEMBER, '2026-12-31')), null);
});

test('objectives add up, and one without an amount only counts in the speed', () => {
  const rows = [...daily('food', 200000, '2026-12', 1, 10), ...daily('ads', 50000, '2026-12', 1, 10)];
  const list = [personal, business].map((s) => monthInsight(s, rows, DECEMBER, '2026-12-10'));
  assert.equal(list[1].left, null);
  const all = together(list);
  assert.deepEqual(
    [all.speed, all.forecastSpeed, all.planSpeed, all.left],
    [250000, 200000, null, list[0].left],
  );
  assert.equal(all.planned - all.planSpent - all.bills - all.ahead, all.left);
  assert.equal(together([list[1]]).left, null);
});

test('categories compare the same days of full months', () => {
  const rows = [
    ...daily('food', 50000, '2026-11', 1, 30),
    ...daily('food', 50000, '2026-12', 1, 10),
    ...daily('food', 50000, '2026-12', 1, 10),
    spend('pets', 10000, '2026-12-03'),
    rent('2026-11'),
  ];
  const c = categoryChanges(personal, rows, DECEMBER, '2026-12-10');
  // Rent not paid yet is no change.
  assert.deepEqual(
    [c.known, c.moved.map((x) => [x.id, x.change]), c.same.map((x) => x.id)],
    [true, [['food', 500000]], ['pets']],
  );
  assert.equal(whyChanged(c.moved[0]), '20 times, usually 10');
  // A finished month does show its fixed costs.
  const done = categoryChanges(
    personal,
    [rent('2026-10', 5000000), ...daily('food', 50000, '2026-10', 1, 31), ...rows],
    '2026-11-01',
    '2026-12-10',
  );
  assert.deepEqual(
    done.moved.map((x) => [x.id, x.change]),
    [['rent', 1000000]],
  );
});

test('without a full month before, amounts are shown and nothing is compared', () => {
  const c = categoryChanges(
    personal,
    [
      ...daily('food', 50000, '2026-11', 20, 30),
      spend('food', 90000, '2026-12-01'),
      spend('pets', 95000, '2026-12-01'),
    ],
    DECEMBER,
    '2026-12-10',
  );
  assert.deepEqual([c.known, c.moved.map((x) => x.id)], [false, ['pets', 'food']]);
});

test('the reason is how often or how much', () => {
  const why = (a, n, b, m) =>
    whyChanged({ now: { amount: a, times: n }, usual: { amount: b, times: m }, change: a - b });
  assert.equal(why(1060000, 11, 1200000, 11), '96k each, usually 109k');
  assert.equal(why(100000, 1, 400000, 4), 'Once, usually 4');
  assert.equal(why(300000, 3, 0, 0), '3 times, new this month');
  assert.equal(why(0, 0, 300000, 3), 'None, usually 300.000đ');
  assert.equal(why(600000, 2, 100000, 1 / 3), '2 times, usually less than once');
  assert.deepEqual([shortMoney(-140000), shortMoney(1250000), shortMoney(2000000)], ['140k', '1,3tr', '2tr']);
});
