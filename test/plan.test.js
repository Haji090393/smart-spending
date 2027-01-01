import test from 'node:test';
import assert from 'node:assert/strict';
import { budgetMessage, crossedLimits, leftLine } from '../public/js/shared/alerts.js';
import {} from '../public/js/shared/dates.js';
import { givenFor, saysGiven } from '../public/js/shared/placing.js';
import {
  budgetAt,
  budgetDue,
  budgetLines,
  budgetRow,
  combine,
  inWallet,
  limitsOf,
  monthOf,
  scopeOf,
  spentOf,
  targetPlan,
  walletAmount,
  weeklyGoal,
} from '../public/js/shared/plan.js';
import { monthShares } from '../public/js/shared/shares.js';
import { suggestSplit } from '../public/js/shared/suggest.js';
import { TEMPLATES } from '../public/js/shared/templates.js';
import { PLAN, TODAY, spend } from './fixtures.js';

test('money set aside is not spending, and each objective has its own rows', () => {
  const rows = [
    spend('rent', 5000000),
    spend('food', 1000000),
    spend('fund', 2000000),
    spend('ads', 300000),
    spend('pets', 100000),
    spend(null, 50000),
    spend(null, 70000, '2026-12-23', { objective_id: 'B' }),
  ];
  const personal = scopeOf(PLAN, 'P');
  // 20tr less 4tr set aside leaves 16tr to spend.
  assert.deepEqual(monthOf(personal, rows), {
    planned: 16000000,
    spent: 6150000,
    left: 9850000,
    unassigned: 6000000,
    saved: 2000000,
  });
  assert.equal(monthOf(scopeOf(PLAN, 'B'), rows).spent, 370000);
  assert.deepEqual(
    personal.loose.map((l) => l.id),
    ['pets'],
  );
  assert.deepEqual(scopeOf(PLAN, 'B').loose, []);
  assert.equal(scopeOf({ objectives: [], wallets: [], labels: [] }).main, true);
});

test('wallet limits warn, savings and paid rent do not', () => {
  const limits = limitsOf(
    scopeOf(
      {
        ...PLAN,
        labels: PLAN.labels.map((l) =>
          ['rent', 'fund'].includes(l.id) ? { ...l, monthly_limit: 5000000 } : l,
        ),
      },
      'P',
    ),
  );
  const rent = spend('rent', 5000000);
  assert.deepEqual(crossedLimits(limits, [], [rent, spend('fund', 9000000)]), []);
  assert.deepEqual(crossedLimits(limits, [rent], [rent, spend('food', 3000000)]), [
    'Essentials wallet is at 80% of its limit.',
  ]);
  assert.deepEqual(crossedLimits(limits, [], [spend('rent', 5100000)]), ['rent is 100.000đ over its limit.']);
});

test('the suggested split, weekly goal and target dates add up', () => {
  for (const kind of ['personal', 'family'])
    assert.equal(
      TEMPLATES[kind].reduce((s, w) => s + w.share, 0),
      100,
    );
  assert.equal(weeklyGoal(20000000, 4000000, 6000000), 2300000);
  assert.equal(weeklyGoal(1000000, 900000, 200000), null);
  assert.deepEqual(targetPlan({ target: 30000000, saved: 0, rate: 2000000, today: TODAY }), {
    left: 30000000,
    months: 15,
    by: '2028-03-01',
    blocks: 15,
  });
  assert.equal(
    targetPlan({ target: 30000000, saved: 8000000, rate: 2000000, today: TODAY }).by,
    '2027-11-01',
  );
  assert.equal(targetPlan({ target: 10, saved: 20, rate: 0, today: TODAY }).left, 0);
  assert.equal(targetPlan({ target: 10, saved: 0, rate: 0, today: TODAY }).by, null);
});

test('a treat counts in Giving and leaves the wallet of its label', () => {
  for (const note of ['mời bạn ăn phở', 'lẩu cho bạn', 'dinner for friends', 'quà cho mẹ', 'treat An'])
    assert.equal(saysGiven(note), true, note);
  for (const note of [
    'áo mới',
    'đi chợ',
    'ăn tối với bạn',
    'ưu đãi',
    'bán bạn',
    'lunch for business',
    'áo dài',
  ])
    assert.equal(saysGiven(note), false, note);
  const data = {
    ...PLAN,
    wallets: [
      ...PLAN.wallets,
      {
        id: 'g',
        objective_id: 'P',
        name: 'Giving',
        kind: 'spend',
        giving: true,
        monthly_amount: 1000000,
        position: 2,
      },
    ],
    labels: [
      ...PLAN.labels.map((l) => (l.id === 'food' ? { ...l, monthly_limit: 500000 } : l)),
      { id: 'gifts', name: 'gifts', wallet_id: 'g', position: 9, monthly_limit: null },
    ],
  };
  const s = scopeOf(data, 'P');
  const rows = [
    spend('food', 480000, '2026-12-23', { given: true }),
    spend('food', 100000),
    spend('fund', 50000, '2026-12-23', { given: true }),
    spend('ads', 70000, '2026-12-23', { given: true }),
  ];
  const amounts = (scope, id) =>
    inWallet(
      scope,
      scope.wallets.find((w) => w.id === id),
      rows,
    ).map((r) => r.amount);
  assert.deepEqual([amounts(s, 'g'), amounts(s, 'e'), amounts(s, 's')], [[480000], [100000], [50000]]);
  assert.equal(monthOf(s, rows).spent, 580000); // still counted once
  assert.deepEqual(
    limitsOf(s).map((l) => [l.name, spentOf(l, rows)]),
    [
      ['Essentials wallet', 100000],
      ['Giving wallet', 480000],
      ['food', 100000],
    ],
  );
  // An objective without such a wallet ignores it.
  assert.deepEqual(amounts(scopeOf(data, 'B'), 'm'), [70000]);
  assert.deepEqual(
    [
      givenFor('lẩu cho bạn', s, 'food'),
      givenFor('quà cho mẹ', s, 'gifts'),
      givenFor('ads for my friend', scopeOf(data, 'B'), 'ads'),
    ],
    [true, false, false],
  );
});

test('each month keeps its budget, and is asked for until it has one', () => {
  const december = budgetRow(PLAN, 'P', '2026-12-01');
  assert.deepEqual(december.wallets, { e: 10000000, s: 4000000 });
  const january = budgetRow(PLAN, 'P', '2027-01-01', { monthly_amount: 15000000, wallets: { e: 8000000 } });
  const at = (month) => {
    const d = budgetAt(PLAN, [january, december], month);
    return [d.objectives[0].monthly_amount, ...d.wallets.map((w) => w.monthly_amount)];
  };
  assert.deepEqual(at('2026-12-01'), [20000000, 10000000, 4000000, 1000000]);
  assert.deepEqual(at('2027-03-01'), [15000000, 8000000, 4000000, 1000000]);
  const due = (today, budgets = [december]) => {
    const d = budgetDue(PLAN, budgets, today);
    return d && [d.month, d.day, d.objectives.map((o) => o.id).join()];
  };
  assert.equal(due('2026-12-30'), null);
  assert.deepEqual(due('2026-12-31'), ['2027-01-01', 0, 'P']); // Business has no budget to renew
  assert.deepEqual(due('2027-01-02'), ['2027-01-01', 2, 'P']);
  assert.equal(due('2026-12-31', [december, january]), null);
  assert.deepEqual(due('2027-02-28', [december, january]), ['2027-03-01', 0, 'P']);
  const rows = [spend('rent', 9000000), spend('food', 3000000), spend('food', 1, '2027-01-01')];
  const text = budgetMessage({ rows, data: PLAN, budgets: [december], today: '2026-12-31' });
  assert.match(
    text,
    /January starts tomorrow\. What is your budget\?\n\nPersonal: 12\.000\.000đ spent in December of 16\.000\.000đ\. Essentials went over by 2\.000\.000đ\./,
  );
  assert.match(
    budgetMessage({ rows, data: PLAN, budgets: [december], today: '2027-01-03' }),
    /January has started/,
  );
  assert.equal(budgetMessage({ rows, data: PLAN, budgets: [december], today: '2027-01-04' }), '');
});

test('a suggested split saves first, keeps what was typed and uses the whole month', () => {
  const planOf = (kind) => ({
    objectives: [{ id: 'O', kind, position: 0, monthly_amount: 20000000, weekly_goal: null }],
    wallets: TEMPLATES[kind].map((w, position) => ({ ...w, id: w.name, objective_id: 'O', position })),
    labels: TEMPLATES[kind].flatMap((w) =>
      w.labels.map((l, position) => ({ ...l, id: l.name, wallet_id: w.name, position, monthly_limit: null })),
    ),
  });
  for (const kind of ['personal', 'family'])
    for (const w of TEMPLATES[kind])
      assert.equal(
        w.labels.reduce((n, l) => n + l.share, 0),
        w.share,
        w.name,
      );
  const split = (kind, options) =>
    suggestSplit({ scope: scopeOf(planOf(kind), 'O'), total: 20000000, ...options }).amounts;
  const all = (amounts) => Object.values(amounts).reduce((n, x) => n + (x ?? 0), 0);

  const family = split('family');
  assert.equal(family['Emergency fund'], 4000000); // all of the 20% for savings
  assert.equal(family.Investment, null);
  assert.equal(split('personal', { typed: { Investment: 1000000 } })['Emergency fund'], 3000000);
  assert.equal(family.Rent, null);
  assert.equal(family['Home bills'], 1600000);
  assert.ok(family.Groceries > family['Eating out']);
  assert.equal(all(family), 20000000);
  // Odd totals and small ones are used up too.
  for (const total of [1230000, 7777000, 33333333]) assert.equal(all(split('family', { total })), total);

  // Rent and a cleared label stay, savings don't shrink, and the rest is fitted around them.
  const typed = split('family', { typed: { Rent: 5000000, Childcare: null } });
  assert.deepEqual(
    [typed.Rent, typed.Childcare, typed['Emergency fund'], all(typed)],
    [5000000, null, 4000000, 20000000],
  );
  // A bill costs what it cost last month.
  const billed = split('family', { rows: [spend('Home bills', 1234000), spend('Rent', 6000000)] });
  assert.deepEqual([billed['Home bills'], billed.Rent, all(billed)], [1240000, 6000000, 20000000]);

  // Almost at the target: only what is missing, and the other savings get the rest.
  const data = planOf('personal');
  data.labels.find((l) => l.id === 'Emergency fund').target_amount = 30000000;
  const near = suggestSplit({ scope: scopeOf(data, 'O'), total: 20000000, saved: () => 29500000 }).amounts;
  assert.deepEqual([near['Emergency fund'], near.Saving, near.Investment], [500000, 1750000, 1750000]);
  // More typed than there is: nothing goes below zero.
  const much = split('personal', { typed: { Rent: 30000000 } });
  assert.ok(Object.values(much).every((n) => n === null || n > 0));
  // Business has no usual split: the reserve, and what was used.
  const business = split('business', { rows: [spend('Ads', 300000)] });
  assert.deepEqual([business['Reserve fund'], business.Ads, all(business)], [2000000, 300000, 2300000]);
});

test('the next month learns from the actual shares and from what was left', () => {
  const data = {
    objectives: [{ id: 'O', kind: 'family', position: 0, monthly_amount: 20000000, weekly_goal: null }],
    wallets: [
      { id: 'h', name: 'Home', kind: 'spend', position: 0 },
      { id: 'f', name: 'Food', kind: 'spend', position: 1 },
      { id: 's', name: 'Safety', kind: 'save', position: 2 },
    ].map((w) => ({ ...w, objective_id: 'O', monthly_amount: null })),
    labels: [
      ['Home bills', 'h', 2000000, true],
      ['Groceries', 'f', 8000000],
      ['Eating out', 'f', 6000000],
      ['Cafés & bars', 'f', null],
      ['Emergency fund', 's', 4000000],
    ].map(([id, wallet_id, monthly_limit, fixed = false], position) => ({
      id,
      name: id,
      wallet_id,
      monthly_limit,
      fixed,
      position,
    })),
  };
  const scope = scopeOf(data, 'O');
  const days = (label, each, n = 10) =>
    Array.from({ length: n }, (_, i) => spend(label, each, `2027-01-${String(i + 1).padStart(2, '0')}`));
  const next = (rows, more) => suggestSplit({ scope, total: 20000000, rows, ...more });
  const all = (x) => Object.values(x.amounts).reduce((n, v) => n + (v ?? 0), 0);

  // Spent less: halfway down, and what is free goes to the emergency fund.
  const calm = [
    ...days('Groceries', 600000),
    ...days('Eating out', 400000),
    spend('Home bills', 1800000, '2027-01-05'),
    spend('Emergency fund', 4000000, '2027-01-02'),
  ];
  const less = next(calm);
  assert.equal(less.learned, true);
  assert.deepEqual(less.amounts, {
    'Home bills': 1800000,
    Groceries: 7000000,
    'Eating out': 5000000,
    'Cafés & bars': null,
    'Emergency fund': 6200000,
  });
  assert.equal(all(less), 20000000);
  // The same shares hold for another total.
  assert.equal(next(calm, { total: 10000000 }).amounts.Groceries, 3500000);

  // Spent more: the savings stay, and everyday labels shrink to fit.
  const wild = [
    ...days('Groceries', 900000),
    ...days('Eating out', 1000000),
    spend('Home bills', 2000000, '2027-01-05'),
    spend('Cafés & bars', 1000000, '2027-01-06'),
  ];
  const more = next(wild);
  assert.equal(more.amounts['Emergency fund'], 4000000);
  assert.ok(
    more.amounts['Cafés & bars'] > 0 &&
      more.amounts['Eating out'] > 6000000 - 50000 &&
      more.amounts.Groceries < 8000000,
  );
  assert.equal(all(more), 20000000);
  // A reached target takes nothing, so the rest is shown as left to give out.
  data.labels[4].target_amount = 1000000;
  assert.equal(
    next(calm, { scope: scopeOf(data, 'O'), before: scopeOf(data, 'O'), saved: () => 1000000 }).amounts[
      'Emergency fund'
    ],
    null,
  );

  // Too few days, or a month without label amounts: the fixed shares.
  assert.equal(next(calm.slice(0, 5)).learned, false);
  const bare = scopeOf({ ...data, labels: data.labels.map((l) => ({ ...l, monthly_limit: null })) }, 'O');
  assert.equal(next(calm, { scope: bare, before: bare }).learned, false);
  assert.equal(monthShares(bare, calm), null);

  const shares = monthShares(scope, wild);
  assert.deepEqual(
    shares.off.map((l) => [l.name, l.plan, l.actual]),
    [
      ['Eating out', 30, 50],
      ['Emergency fund', 20, 0],
      ['Groceries', 40, 45],
      ['Cafés & bars', 0, 5],
    ],
  );
  assert.deepEqual(
    [shares.same.map((l) => l.name), shares.rest, shares.restShare],
    [['Home bills'], -2000000, -10],
  );
  assert.match(
    budgetMessage({ rows: wild, data, budgets: [], today: '2027-01-31' }),
    /Furthest from plan: Eating out 50% instead of 30%, Emergency fund 0% instead of 20%\./,
  );
});

test('a label has its own amount in each month', () => {
  const plan = {
    ...PLAN,
    labels: PLAN.labels.map((l) => (l.id === 'food' ? { ...l, monthly_limit: 500000 } : l)),
  };
  const december = budgetRow(plan, 'P', '2026-12-01');
  // Labels in no wallet are planned with the main objective, and others with their own.
  assert.deepEqual(december.labels, { rent: null, food: 500000, fund: null, pets: null });
  const january = budgetRow(plan, 'P', '2027-01-01', { labels: { food: 800000, rent: 5000000 } });
  const at = (month, rows = [december, january]) =>
    budgetAt(plan, rows, month).labels.map((l) => l.monthly_limit);
  assert.deepEqual(at('2026-12-01'), [null, 500000, null, null, null]);
  assert.deepEqual(at('2027-02-01'), [5000000, 800000, null, null, null]);
  // A row from before labels had months, and one of another objective, change nothing.
  assert.deepEqual(at('2027-01-01', [{ ...january, labels: undefined }]), [null, 500000, null, null, null]);
  assert.deepEqual(at('2027-01-01', [{ ...january, objective_id: 'B' }]), [null, 500000, null, null, null]);
  assert.equal(walletAmount(null, [null, null]), null);
  assert.equal(walletAmount(null, [300000, null]), 300000);
  assert.equal(walletAmount(1000000, [300000, 200000]), 1000000);
  assert.equal(walletAmount(400000, [300000, 200000]), 500000);
});

test('the lines of a budget add up to all spending', () => {
  const wallets = [
    ...PLAN.wallets,
    {
      id: 'g',
      objective_id: 'P',
      name: 'Giving',
      kind: 'spend',
      giving: true,
      monthly_amount: null,
      position: 2,
    },
  ];
  const plan = {
    ...PLAN,
    wallets,
    labels: PLAN.labels.map((l) => (l.id === 'food' ? { ...l, monthly_limit: 3000000 } : l)),
  };
  const rows = [
    spend('rent', 5000000),
    spend('food', 1000000),
    spend('food', 400000, '2026-12-23', { given: true }),
    spend('fund', 2000000),
    spend('pets', 100000),
    spend(null, 50000),
    spend('ads', 300000),
  ];
  const s = scopeOf(plan, 'P');
  const lines = budgetLines(s, rows);
  assert.deepEqual(
    lines.map((l) => [l.name, l.used, l.limit]),
    [
      ['food', 1000000, 3000000],
      ['Other in Essentials', 5000000, 7000000],
      ['Safety', 2000000, 4000000],
      ['Paid for other people', 400000, null],
      ['pets', 100000, null],
      ['No label', 50000, null],
    ],
  );
  const spent = lines.filter((l) => !l.saving).reduce((n, l) => n + l.used, 0);
  assert.equal(spent, monthOf(s, rows).spent);
  assert.equal(leftLine(s, rows[1], rows), 'food: 2.000.000đ left of 3.000.000đ.');
  assert.equal(leftLine(s, rows[2], rows), '');
  assert.equal(leftLine(s, rows[3], rows), '');
  assert.equal(leftLine(s, rows[1], [...rows, spend('food', 2100000)]), '');
});

test('all objectives together count every spending once', () => {
  const rows = [
    spend('rent', 5000000),
    spend('food', 500000),
    spend('fund', 2000000),
    spend('ads', 300000),
    spend(null, 70000, '2026-12-23', { objective_id: 'B' }),
  ];
  const both = (data) => combine(['P', 'B'].map((id) => scopeOf(data, id)));
  const all = both(PLAN);
  assert.equal(
    all.spent(rows).reduce((s, r) => s + r.amount, 0),
    5870000,
  );
  assert.equal(all.setAside(rows).length, 1);
  assert.deepEqual(
    [all.goal, all.fixed.has('rent'), all.limits.map((l) => l.name)],
    [null, true, ['Personal: Essentials wallet', 'Business: Marketing wallet']],
  );
  assert.equal(
    both({ ...PLAN, objectives: PLAN.objectives.map((o) => ({ ...o, weekly_goal: 100 })) }).goal,
    200,
  );
});
