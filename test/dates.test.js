import test from 'node:test';
import assert from 'node:assert/strict';
import { joinRanges } from '../public/js/shared/dates.js';

test('days are asked for once, however the ranges overlap', () => {
  assert.deepEqual(
    joinRanges([
      ['2026-12-01', '2026-12-31'],
      ['2026-12-21', '2027-01-03'],
      ['2026-09-01', '2026-11-30'], // touches December
      ['2026-12-05', '2026-12-06'], // inside
      ['2026-05-01', '2026-05-31'], // apart
    ]),
    [
      ['2026-05-01', '2026-05-31'],
      ['2026-09-01', '2027-01-03'],
    ],
  );
  assert.deepEqual(joinRanges([]), []);
});
