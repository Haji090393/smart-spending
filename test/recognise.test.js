import test from 'node:test';
import assert from 'node:assert/strict';
import { moneyList, readPayment, toCheck } from '../public/js/shared/payments.js';
import { looksMonthly, monthlyFor, nextDue, notArrived, priceChange } from '../public/js/shared/recurring.js';
import { paidInCash, readCash, unloggedCash } from '../public/js/shared/cash.js';

const tcb = (note) =>
  readPayment({
    app: 'Techcombank',
    title: '- VND 99,000',
    text: `Tài khoản: 19000000001234\nSố dư: VND 900,000\n${note}`,
  });

test('a bank text names the shop, the service or the kind of payment', () => {
  const NOTES = {
    'THANH TOAN QUA MOCA': 'Grab',
    'SHOPEE 2612ABC': 'Shopee',
    'TT DON HANG TIKTOK SHOP': 'TikTok Shop',
    'XANH SM 998877': 'Green SM',
    'GreenSM trip': 'Green SM',
    'SHOPEEFOOD DON 123456': 'ShopeeFood',
    'OPENAI *CHATGPT SUBSCR SAN FRANCISCO': 'ChatGPT',
    'ANTHROPIC* CLAUDE SUB': 'Claude',
    'GOOGLE *Claude by Anth': 'Claude',
    'GOOGLE *Google Storage': 'Google One',
    'GOOGLE *Something': 'Google',
    'APPLE.COM/BILL': 'Apple',
    'TIEN NUOC KH PB1234567': 'TIEN NUOC KH',
    'P - massage. Ma tham chieu: FT123456789': 'P - massage',
    'an trua be 3': 'an trua be 3',
  };
  for (const [text, note] of Object.entries(NOTES)) assert.equal(tcb(text).note, note, text);
  assert.deepEqual(
    [
      tcb('SHOPEE 1').names,
      tcb('NAP TIEN VAO VI SHOPEEPAY').topUp,
      tcb('RUT TIEN ATM').cash,
      tcb('an trua').cash,
    ],
    [['shopee'], true, true, false],
  );
  assert.equal(
    readPayment({ app: 'Be', title: 'beFood', text: 'Thanh toán thành công 52.000đ' }).note,
    'beFood',
  );
  assert.equal(
    readPayment({ app: 'Green SM', title: 'Chuyến đi hoàn tất', text: 'Đã thanh toán 52.000đ' }).note,
    'Green SM ride',
  );
});

const RULE = { name: 'iCloud', match: 'apple', amount: 79000, day: 31, last_on: '2026-01-31', active: true };
test('monthly payments are found again, and a store needs the same amount', () => {
  const now = { note: 'Apple', amount: 80000, day: '2026-02-28' };
  assert.equal(monthlyFor([RULE], now), RULE);
  assert.equal(monthlyFor([RULE], { ...now, amount: 499000 }), null);
  assert.equal(monthlyFor([RULE], { ...now, day: '2026-02-05' }), null); // too soon
  assert.equal(monthlyFor([{ ...RULE, active: false }], now), null);
  assert.equal(nextDue(RULE), '2026-02-28');
  assert.deepEqual(
    ['2026-03-02', '2026-03-03', '2026-03-04'].map((day) => notArrived([RULE], day).length),
    [0, 1, 0],
  );
  assert.equal(priceChange(RULE, 80000), '');
  assert.equal(priceChange(RULE, 99000), 'iCloud went up from 79.000đ to 99.000đ.');
});

test('a payment looks monthly only when nothing came in between', () => {
  const water = (spent_on, amount = 200000) => ({ note: 'TIEN NUOC KH', amount, spent_on });
  const now = { note: 'TIEN NUOC KH', amount: 220000, day: '2026-03-10' };
  assert.equal(looksMonthly([water('2026-02-09')], now), true);
  assert.equal(looksMonthly([water('2026-02-09'), water('2026-02-25')], now), false);
  assert.equal(looksMonthly([water('2026-02-09', 900000)], now), false);
  assert.equal(looksMonthly([water('2026-01-01')], now), false);
  assert.equal(looksMonthly([{ ...water('2026-02-09'), note: 'Apple' }], { ...now, note: 'Apple' }), false);
});

test('the cash check finds what was not logged', () => {
  assert.deepEqual(['cash 200k', 'Tiền mặt: 1tr2', 'cash 0', '45k lunch', 'cash cow'].map(readCash), [
    200000,
    1200000,
    0,
    null,
    null,
  ]);
  assert.equal(unloggedCash({ amount: 580000, counted: true }, 400000), 180000);
  assert.equal(unloggedCash({ amount: 580000, counted: true }, 900000), 0);
  assert.equal(unloggedCash({ amount: 580000, counted: false }, 400000), 0);
  assert.equal(unloggedCash(null, 400000), 0);
  assert.deepEqual(
    ['banh mi', 'grab, thanh toán bằng momo', 'quẹt thẻ', 'chuyển khoản tiền nhà', 'thẻ cào'].map(paidInCash),
    [true, false, false, false, true],
  );
});

test('money that came back is read as a refund or as cashback', () => {
  const back = (note) => {
    const r = readPayment({
      app: 'Techcombank',
      title: '+ VND 11,000',
      text: `Tài khoản: 19000000001234\nSố dư: VND 900,000\n${note}`,
    });
    return [r.kind, r.returned, r.cash];
  };
  assert.deepEqual(back('HOAN TRA GD THANH TOAN QUA MOCA SO THE 1'), ['in', 'refund', false]);
  assert.deepEqual(back('HOAN TIEN DON HANG DA HUY'), ['in', 'refund', false]);
  assert.deepEqual(back('SHOPBACK VIETNAM hoan tien theo yeu cau'), ['in', 'cashback', false]);
  assert.deepEqual(back('NGUYEN VAN A chuyen tien'), ['in', null, false]);
  assert.deepEqual(back('NOP TIEN MAT TAI CDM'), ['in', null, true]);
  const app = (name, text) => {
    const r = readPayment({ app: name, title: '', text });
    return [r.kind, r.amount, r.returned];
  };
  assert.deepEqual(app('Grab', 'Hoàn tiền 11.000đ thành công'), ['in', 11000, 'refund']);
  assert.deepEqual(app('Shopee', 'Đơn đã hủy. Shopee đã hoàn 50.000đ vào ví'), ['in', 50000, 'refund']);
  assert.deepEqual(app('TikTok', 'Refund issued: 50.000đ'), ['in', 50000, 'refund']);
  assert.equal(app('Shopee', 'Hoàn tiền đến 50.000đ khi mua hôm nay, ưu đãi có hạn')[0], 'ignore');
});

test('a refund comes off its spending, and is never income', () => {
  const at = '2026-12-27T05:00:00Z';
  const base = { app: 'techcombank', created_at: at, placed_at: at, gap: 0, twin: null, spending: null };
  const ride = {
    id: 'r',
    amount: 6000,
    owed: 0,
    refunded: 5000,
    spent_on: '2026-12-27',
    note: 'Grab',
    shop: '',
    label_id: 't',
    created_at: at,
  };
  const back = { ...base, state: 'in', incoming: true, returned: 'refund', settled: true };
  const list = moneyList(
    [
      { ...base, id: 'r', state: 'saved', amount: 11000, spending: ride },
      { ...back, id: 'a', amount: 5000, refunded: 5000, refund_for: 'Grab' },
      { ...back, id: 'b', app: 'grab', state: 'same', twin: 'a', amount: 5000 },
      { ...back, id: 'c', amount: 31000, settled: false },
      { ...back, id: 'd', amount: 90000, returned: 'cashback' },
    ],
    [ride],
    () => '2026-12-27',
  );
  assert.deepEqual([list.in, list.out, list.rows.length], [0, 6000, 4]);
  const row = (id) => list.rows.find((r) => r.id === id);
  assert.deepEqual([row('r').status, row('r').check], ['5.000đ of 11.000đ refunded', false]);
  assert.deepEqual([row('a').status, row('a').apps], ['Refund for Grab', ['Techcombank', 'Grab']]);
  assert.equal(row('d').status, 'Cashback, not counted');
  assert.deepEqual(
    toCheck(list.rows).map((r) => r.id),
    ['c'],
  );
});

test('only the own share counts, and what friends pay back is not income', () => {
  const at = '2026-12-27T05:00:00Z';
  const base = { app: 'techcombank', created_at: at, placed_at: at, gap: 0, twin: null };
  const dinner = {
    id: 'd',
    amount: 200000,
    owed: 400000,
    spent_on: '2026-12-27',
    note: 'dinner',
    shop: '',
    label_id: 'food',
    created_at: at,
  };
  const list = moneyList(
    [
      { ...base, id: 'd', state: 'saved', amount: 600000, spending: dinner },
      {
        ...base,
        id: 'i',
        state: 'in',
        incoming: true,
        amount: 450000,
        paid_back: 400000,
        paid_for: 'dinner',
        spending: null,
      },
      { ...base, id: 'c', state: 'transfer', cash: true, twin: 'c', amount: 500000, spending: null },
    ],
    [
      dinner,
      { ...dinner, id: 'x', owed: 0, note: 'x', label_id: null, created_at: '2026-12-27T09:00:00Z' },
      { ...dinner, id: 'y', owed: 0, note: 'y', guessed: true, created_at: '2026-12-27T09:00:00Z' },
    ],
    () => '2026-12-27',
  );
  assert.deepEqual([list.in, list.out], [50000, 600000]);
  const row = (id) => list.rows.find((r) => r.id === id);
  assert.deepEqual([row('d').status, row('d').check, row('d').todo], ['Your share of 600.000đ', false, '']);
  assert.equal(row('i').status, '400.000đ paid back for dinner');
  assert.deepEqual([row('c').type, row('c').counted], ['transfer', false]);
  assert.deepEqual([row('x').todo, row('y').todo], ['Needs a label', 'Is this label right?']);
});
