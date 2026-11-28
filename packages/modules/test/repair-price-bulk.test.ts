// Many prices changed at once: one amount for all, or each raised or lowered by rupiah or by a
// percentage landing on whole thousands, never to nothing or past what a price may be.
import { expect, test } from 'vitest';

import { MAX_LINE_AMOUNT } from '../src/repair/constants.js';
import { adjustAmount, adjustPrices, adjustReady } from '../src/repair/price-bulk.js';

test('sets, raises and lowers by rupiah', () => {
  expect(adjustAmount(350_000, { mode: 'set', unit: 'percent', value: 400_000 })).toBe(400_000);
  expect(adjustAmount(350_000, { mode: 'raise', unit: 'rupiah', value: 25_000 })).toBe(375_000);
  expect(adjustAmount(350_000, { mode: 'lower', unit: 'rupiah', value: 50_000 })).toBe(300_000);
});

test('a percentage lands on whole thousands', () => {
  expect(adjustAmount(350_000, { mode: 'raise', unit: 'percent', value: 10 })).toBe(385_000);
  // 133.000 + 7% = 142.310: said as 142.000.
  expect(adjustAmount(133_000, { mode: 'raise', unit: 'percent', value: 7 })).toBe(142_000);
  expect(adjustAmount(125_000, { mode: 'lower', unit: 'percent', value: 15 })).toBe(106_000);
});

test('a price never falls to nothing or past the limit', () => {
  expect(adjustAmount(20_000, { mode: 'lower', unit: 'rupiah', value: 20_000 })).toBeNull();
  expect(adjustAmount(400, { mode: 'lower', unit: 'percent', value: 50 })).toBeNull();
  expect(adjustAmount(MAX_LINE_AMOUNT, { mode: 'raise', unit: 'rupiah', value: 1 })).toBeNull();
});

test('only rows that change are counted, and a refused one is said apart', () => {
  const outcome = adjustPrices(
    [
      ['a', 100_000],
      ['b', 30_000],
      ['c', 50_000],
      ['empty', 0],
    ],
    { mode: 'lower', unit: 'rupiah', value: 50_000 },
  );
  expect([...outcome.changed]).toEqual([['a', 50_000]]);
  expect(outcome.outOfRange).toBe(2);
  expect(
    adjustPrices([['a', 80_000]], { mode: 'set', unit: 'rupiah', value: 80_000 }).changed.size,
  ).toBe(0);
});

test('a change needs a value, and a percentage stays within reason', () => {
  expect(adjustReady({ mode: 'raise', unit: 'rupiah', value: 0 })).toBe(false);
  expect(adjustReady({ mode: 'raise', unit: 'percent', value: 101 })).toBe(false);
  expect(adjustReady({ mode: 'set', unit: 'percent', value: 150_000 })).toBe(true);
  expect(adjustReady({ mode: 'lower', unit: 'percent', value: 20 })).toBe(true);
});
