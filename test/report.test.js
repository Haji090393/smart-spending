import test from 'node:test';
import assert from 'node:assert/strict';
import { boughtSupplies, crossedLimits, eveningMessage, weekMessage } from '../public/js/shared/alerts.js';
import { addMonths, weekStart } from '../public/js/shared/dates.js';
import { limitState, supplyStatus, weeklyReport } from '../public/js/shared/report.js';
import { PLAN, TODAY, limit, spend } from './fixtures.js';

test('the Telegram week keeps objectives, fixed costs and savings apart', () => {
  const rows = [spend('rent', 5000000), spend('food', 500000), spend('fund', 2000000), spend('ads', 300000)];
  const text = weekMessage({ rows, monthRows: rows, data: PLAN, today: '2026-12-27' });
  assert.match(
    text,
    /This week, Personal: 500\.000đ\n1\.500\.000đ left of your 2\.000\.000đ goal\.\nFixed costs, not in the goal: 5\.000\.000đ\nSet aside: 2\.000\.000đ/,
  );
  assert.match(text, /This week, Business: 300\.000đ/);
  assert.doesNotMatch(
    weekMessage({ rows: rows.slice(0, 3), monthRows: [], data: PLAN, today: '2026-12-27' }),
    /Business/,
  );
});

test('limits, supplies and dates', () => {
  assert.deepEqual(
    [
      [0, 0],
      [79, 100],
      [80, 100],
      [100, 100],
      [101, 100],
      [5, null],
    ].map(([s, l]) => limitState(s, l)),
    ['ok', 'ok', 'near', 'near', 'over', 'none'],
  );
  const status = (last) => supplyStatus({ last_bought: last, every_days: 7 }, TODAY).text;
  assert.deepEqual(
    [status('2026-12-18'), status('2026-12-19'), status('2026-12-20'), status('2026-12-26')],
    ['1 day overdue', 'Due today', 'Due tomorrow', 'Due in 7 days'],
  );
  assert.equal(weekStart('2026-12-27'), '2026-12-21');
  assert.equal(addMonths('2026-12-26', 1), '2027-01-01');
});

test('the weekly report compares fairly and gives tips', () => {
  const labels = [{ id: 'f', name: 'Food', monthly_limit: 500000 }];
  const row = (spent_on, amount, note = '') => ({ spent_on, amount, note, shop: '', label_id: 'f' });
  const rows = [
    row('2026-12-15', 100000),
    row('2026-12-20', 900000),
    row('2026-12-21', 60000, 'Coffee'),
    row('2026-12-22', 60000, 'coffee'),
    row('2026-12-23', 60000, 'Coffee'),
  ];
  const r = weeklyReport({
    rows,
    monthRows: rows,
    labels,
    limits: [limit('f', 'Food', 500000)],
    goal: 300000,
    week: TODAY,
    today: TODAY,
  });
  assert.deepEqual([r.total, r.before], [180000, 100000]); // Sunday the 20th is not counted yet
  assert.match(r.tips[0], /120\.000đ left.*120\.000đ a day for the next 1 day/);
  assert.match(r.tips.join('\n'), /up 80\.000đ on the same days last week/);
  assert.match(r.tips.join('\n'), /already over its monthly limit by 680\.000đ/);
  assert.match(r.tips.join('\n'), /“Coffee” 3 times, 180\.000đ/);
});

test('limit and supply alerts fire once, when something changes', () => {
  const labels = [limit('f', 'Food', 100000)];
  const rows = (...amounts) => amounts.map((amount) => ({ amount, label_id: 'f' }));
  assert.deepEqual(crossedLimits(labels, rows(50000), rows(50000, 30000)), ['Food is at 80% of its limit.']);
  assert.deepEqual(crossedLimits(labels, rows(80000), rows(80000, 5000)), []);
  assert.deepEqual(crossedLimits(labels, rows(80000), rows(80000, 30000)), [
    'Food is 10.000đ over its limit.',
  ]);
  const supplies = [{ name: 'Gạo', last_bought: '2026-12-01' }];
  const row = (note) => [{ shop: '', note, spent_on: TODAY }];
  assert.equal(boughtSupplies(supplies, row('gạo ST25'))[0].day, TODAY);
  assert.deepEqual(boughtSupplies(supplies, row('gaodep')), []);
});

test('the evening message follows the settings and stays quiet otherwise', () => {
  const settings = { alert_evening: true, alert_limits: true, alert_supplies: true, alert_weekly: true };
  const row = { amount: 90000, label_id: 'f', spent_on: TODAY, shop: '', note: 'rice', added: true };
  const all = {
    rows: [row],
    loggedToday: (r) => r.added,
    data: {
      objectives: [{ id: 'P', kind: 'personal', position: 0, monthly_amount: null, weekly_goal: 100000 }],
      wallets: [],
      labels: [{ id: 'f', name: 'Food', monthly_limit: 100000, position: 0, wallet_id: null }],
    },
    settings,
    supplies: [{ name: 'Soap', every_days: 10, last_bought: '2026-12-16' }],
    today: TODAY,
  };
  assert.equal(
    eveningMessage(all),
    '⚠️ Food is at 90% of its limit.\n\n🧺 Time to restock:\n• Soap (due today)',
  );
  assert.match(eveningMessage({ ...all, rows: [], supplies: [] }), /^📝 Nothing logged today/);
  assert.equal(eveningMessage({ ...all, settings: {} }), '');
  assert.match(
    eveningMessage({ ...all, today: '2026-12-27', supplies: [] }),
    /📊 This week: 90\.000đ\n10\.000đ left of your 100\.000đ goal/,
  );
});
