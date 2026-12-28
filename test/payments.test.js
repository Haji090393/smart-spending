import test from 'node:test';
import assert from 'node:assert/strict';
import { moneyList, readPayment, showNotification } from '../public/js/shared/payments.js';
import { TODAY } from './fixtures.js';

test('payment notifications: spending, money in, holds and offers', () => {
  const read = (app, title, text) => {
    const r = readPayment({ app, title, text });
    return [r.kind, r.amount, r.note, r.names.join()];
  };
  const bank = (title, note) =>
    read('Techcombank', title, `Tài khoản: 19000000000001\nSố dư: VND 2,350,000\n${note}`);
  assert.deepEqual(
    bank('- VND 45,000', 'THANH TOAN QUA MOCA SO THE 400000...1111 NGAY 26/12/2026 APPCODE 123456'),
    ['out', 45000, 'Grab', 'grab'],
  );
  assert.deepEqual(bank('- VND 1,250,000', 'NGUYEN VAN A tien com FT26360123456789'), [
    'out',
    1250000,
    'NGUYEN VAN A tien com',
    '',
  ]);
  assert.deepEqual(bank('+ VND 500,000', 'NGUYEN VAN A TRANSFER-261226- 07:56:37').slice(0, 2), [
    'in',
    500000,
  ]);
  assert.deepEqual(
    read(
      'Grab',
      'Your GrabFood order has been confirmed',
      'VND 45.000 has been charged to your card 1111. We’ve sent your order to the restaurant.',
    ),
    ['out', 45000, 'GrabFood', ''],
  );
  assert.deepEqual(
    read(
      'Grab',
      'VND 58.000 was charged to your card',
      "You'll be refunded if your booking is unsuccessful. Hang tight as we get you a ride!",
    ),
    ['out', 58000, 'Grab ride', ''],
  );
  assert.deepEqual(
    read('com.grabtaxi.iphone', 'Grab', 'Your MoMo has been charged VND 73.000 for booking A-ABC123.'),
    ['out', 73000, 'Grab', 'momo'],
  );
  const kind = (...args) => read(...args)[0];
  assert.equal(
    kind(
      'Grab',
      '₫70000.00 is currently on hold',
      "You'll only be charged the final amount once the service is complete.",
    ),
    'ignore',
  );
  assert.equal(kind('Grab', 'You earned 100 GrabCoins from your ride', 'Check out the catalogue'), 'ignore');
  assert.equal(kind('Grab', 'Giảm ngay 50.000đ', 'Đặt GrabFood hôm nay'), 'ignore');
  assert.equal(kind('Techcombank', 'Mã OTP 123456', 'Giao dịch - VND 45,000'), 'ignore');
  assert.equal(kind('Techcombank', '- VND 45,000', 'Giao dịch không thành công'), 'ignore');
  assert.deepEqual(
    read('MSB', 'MSB', 'TK 0123xxx789 -45,000VND luc 12:05. So du 2,350,000VND. ND: tra tien an').slice(0, 3),
    ['out', 45000, 'tra tien an'],
  );
  assert.equal(kind('Be', 'Chuyến đi hoàn tất', 'Tổng cộng 52.000đ'), 'unsure');
  assert.equal(
    readPayment({
      app: 'Techcombank',
      title: '- VND 300,000',
      text: 'Số dư: VND 1,000\nNAP TIEN VAO VI MOMO',
    }).topUp,
    true,
  );
});

test('a shown notification hides login codes and full account numbers', () => {
  const text = 'Tài khoản: 19000000001234\nSố dư: VND 2,350,000\nTHANH TOAN 400000...1111 NGAY 26/12/2026';
  assert.equal(
    showNotification({ title: '+ VND 388', text }),
    '+ VND 388\nTài khoản: …1234\nSố dư: VND 2,350,000\nTHANH TOAN 400000...1111 NGAY 26/12/2026',
  );
  assert.doesNotMatch(showNotification({ title: 'Techcombank', text: 'Mã OTP của bạn là 123456' }), /\d/);
});

test('a bank notification gives its balance and account', () => {
  const read = (app, title, text) => {
    const r = readPayment({ app, title, text });
    return [r.balance, r.account, r.note];
  };
  assert.deepEqual(
    read(
      'Techcombank',
      '+ VND 7,000',
      'Tài khoản: 19000000001234\nSố dư: VND 1,500,000\nNGUYEN VAN A chuyen tien',
    ),
    [1500000, '1234', 'NGUYEN VAN A chuyen tien'],
  );
  assert.deepEqual(
    read('MSB', 'MSB', 'TK 0123xxx789 -45,000VND luc 12:05. So du 2,350,000VND. ND: an trua'),
    [2350000, '3789', 'an trua'],
  );
});

test('money in and out: one line for each movement, and what does not match', () => {
  const at = (minute) => `2026-12-26T09:${minute}:00Z`;
  const move = (id, minute, state, amount, rest) => ({
    id,
    app: 'techcombank',
    created_at: at(minute),
    placed_at: at(minute),
    state,
    amount,
    note: '',
    gap: 0,
    gap_spending: null,
    twin: null,
    spending: null,
    ...rest,
  });
  const spend = (id, amount, note) => ({ id, amount, note, shop: '', spent_on: TODAY, created_at: at('30') });
  const list = moneyList(
    [
      move('a', '01', 'saved', 45000, { spending: spend('a', 45000, 'GrabFood') }),
      move('b', '02', 'same', 45000, { app: 'grab', twin: 'a', spending: spend('a', 45000, 'GrabFood') }),
      move('c', '03', 'in', 5000, { incoming: true, gap: -32000 }),
      move('d', '04', 'saved', 9000, { note: 'tea' }),
    ],
    [spend('a', 45000, 'GrabFood'), spend('h', 20000, 'cash')],
    (t) => t.slice(0, 10),
  );
  assert.deepEqual([list.in, list.out], [5000, 65000]);
  assert.deepEqual(
    list.rows.map((r) => [r.id, r.status, r.check]),
    [
      ['h', '', false],
      ['d', 'Removed from your spending', false],
      ['c', '', false],
      ['gap-c', 'No notification arrived', true],
      ['a', '', false],
    ],
  );
  assert.deepEqual(list.rows.at(-1).apps, ['Techcombank', 'Grab']);
});
