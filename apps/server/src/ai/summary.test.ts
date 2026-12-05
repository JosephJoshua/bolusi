import { expect, test } from 'vitest';

import { MIN_OPEN_DAYS, standsOut, usualRange } from './summary.js';

const days = (values: readonly number[]): number[] =>
  Array.from({ length: 20 }, (_, i) => values[i % values.length]!);

test('a new store has no usual day yet', () => {
  expect(
    usualRange(
      Array.from({ length: MIN_OPEN_DAYS - 1 }, () => 5),
      'count',
    ),
  ).toBeNull();
  expect(standsOut('money.refunds', 9_000_000, null, true)).toBeNull();
});

test('the range sits three robust spreads around the middle, never narrower than its floor', () => {
  // Ten servisan a day, give or take: the floor (a quarter of the middle) sets the spread.
  expect(usualRange(days([9, 10, 11]), 'count')).toStrictEqual({
    median: 10,
    low: 2,
    high: 18,
  });
  // Refunds are mostly none: one of Rp 300.000 is usual, more stands out.
  const refunds = usualRange(days([0]), 'rupiah');
  expect(refunds).toStrictEqual({ median: 0, low: 0, high: 300_000 });
  expect(standsOut('money.refunds', 300_000, refunds, true)).toBeNull();
  expect(standsOut('money.refunds', 450_000, refunds, true)).toBe('high');
});

test('each figure stands out only the way it is watched', () => {
  const usual = usualRange(days([9, 10, 11]), 'count');
  expect(standsOut('repair.received', 1, usual, true)).toBe('low');
  // A day the store did not work is not a slow day.
  expect(standsOut('repair.received', 0, usual, false)).toBeNull();
  expect(standsOut('repair.received', 40, usual, true)).toBeNull();
  expect(standsOut('repair.cancelled', 19, usual, true)).toBe('high');
  expect(standsOut('repair.cancelled', 0, usual, true)).toBeNull();
  // Phones handed back are shown, never flagged.
  expect(standsOut('repair.returned', 40, usual, true)).toBeNull();
});
