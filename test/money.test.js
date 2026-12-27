import test from 'node:test';
import assert from 'node:assert/strict';
import { formatMoney, parseAmount, parseQuick } from '../public/js/shared/money.js';

test('amounts are read as people type them', () => {
  const cases = {
    '45k': 45000,
    '45K': 45000,
    '1tr2': 1200000,
    '1tr250': 1250000,
    '1.5tr': 1500000,
    '2,5k': 2500,
    '1.250k': 1250000,
    '35.500': 35500,
    '125,000đ': 125000,
    '125000 VND': 125000,
    45: 45,
  };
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
